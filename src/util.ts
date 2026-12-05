import { join } from "node:path";
import { get } from "./api.ts";
import { COURSES_ROOT } from "./session.ts";

export interface Course {
  id: number;
  name: string;
  code: string;
  isActive: boolean;
  startDate: string | null;
  endDate: string | null;
  lastAccessed: string | null;
}

let courseCache: Course[] | undefined;

export async function myCourses(refresh = false): Promise<Course[]> {
  if (courseCache && !refresh) return courseCache;
  const out: Course[] = [];
  let bookmark: string | undefined;
  do {
    const q = `orgUnitTypeId=3&pageSize=100${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ""}`;
    const page = await get<any>(`/d2l/api/lp/{lp}/enrollments/myenrollments/?${q}`);
    for (const item of page.Items) {
      const ou = item.OrgUnit;
      out.push({
        id: ou.Id,
        name: ou.Name,
        code: ou.Code,
        isActive: item.Access?.IsActive ?? true,
        startDate: item.Access?.StartDate ?? null,
        endDate: item.Access?.EndDate ?? null,
        lastAccessed: item.Access?.LastAccessed ?? null,
      });
    }
    bookmark = page.PagingInfo?.HasMoreItems ? page.PagingInfo.Bookmark : undefined;
  } while (bookmark);
  courseCache = out;
  return out;
}

/** McGill course names start with the term, e.g. "Winter 2027 - COMP-360-001 - …". Returns [start, end] or null. */
export function termRange(c: Course): [Date, Date] | null {
  const m = /\b(Winter|Summer|Fall)\s+(\d{4})\b/i.exec(c.name);
  if (!m) {
    // Academic-year shells like "SciLearn 2024-2025": Sep 1 of the first year → Aug 31 of the second.
    const ay = /\b(\d{4})\s*[-–]\s*(\d{4})\b/.exec(c.name);
    return ay ? [new Date(Number(ay[1]), 8, 1), new Date(Number(ay[2]), 7, 31)] : null;
  }
  const y = Number(m[2]);
  switch (m[1]!.toLowerCase()) {
    case "winter": return [new Date(y, 0, 1), new Date(y, 4, 15)]; // Jan → mid-May (exams)
    case "summer": return [new Date(y, 4, 1), new Date(y, 8, 1)];
    default: return [new Date(y, 8, 1), new Date(y, 11, 31)]; // Fall: Sep → Dec
  }
}

export function isCurrent(c: Course, now = new Date()): boolean {
  if (!c.isActive) return false;
  const term = termRange(c);
  if (term) {
    const [start, end] = term;
    // Current if the term hasn't ended (3-week grace for grades) and starts within 60 days.
    return end.getTime() + 21 * 86400_000 >= now.getTime() && start.getTime() - 60 * 86400_000 <= now.getTime();
  }
  if (c.endDate && new Date(c.endDate) < now) return false;
  if (c.startDate && new Date(c.startDate).getTime() - now.getTime() > 60 * 86400_000) return false;
  return true;
}

/** Resolve a course by numeric id, code ("COMP 307"), or a fragment of its name. */
export async function resolveCourse(ref: string | number): Promise<Course> {
  const courses = await myCourses();
  const s = String(ref).trim();
  if (/^\d+$/.test(s)) {
    const byId = courses.find((c) => c.id === Number(s));
    if (byId) return byId;
  }
  const norm = (x: string) => x.toLowerCase().replace(/[\s_-]+/g, "");
  const needle = norm(s);
  const matches = courses.filter((c) => norm(c.code).includes(needle) || norm(c.name).includes(needle));
  const current = matches.filter((c) => isCurrent(c));
  const pool = current.length ? current : matches;
  if (pool.length === 1) return pool[0]!;
  if (!pool.length) throw new Error(`No course matches "${s}". Use list_courses to see your courses.`);
  throw new Error(`"${s}" matches several courses: ${pool.map((c) => `${c.name} (id ${c.id})`).join("; ")}. Pass the numeric id.`);
}

/** "COMP-307-001-F2026" style codes → "COMP-307"; falls back to the course name. */
export function shortCode(c: Course): string {
  const m = /([A-Z]{3,4})[\s_-]?(\d{3}[A-Z]?\d?)/.exec(c.code) ?? /([A-Z]{3,4})[\s_-]?(\d{3}[A-Z]?\d?)/.exec(c.name);
  return m ? `${m[1]}-${m[2]}` : safeName(c.name);
}

export function courseDir(c: Course): string {
  return join(COURSES_ROOT, shortCode(c));
}

export function safeName(s: string): string {
  return s.replace(/[\/\\:*?"<>|\x00-\x1f]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 120) || "untitled";
}

export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** D2L rich text fields come as { Text, Html }. */
export function richText(rt: { Text?: string; Html?: string } | null | undefined): string {
  if (!rt) return "";
  return rt.Html ? htmlToText(rt.Html) : (rt.Text ?? "").trim();
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" });
}

export function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

export function jsonResult(data: unknown) {
  return textResult(JSON.stringify(data, null, 2));
}

/** Wrap a tool handler so errors come back to Claude as readable tool errors. */
export function safe<A>(fn: (args: A) => Promise<{ content: { type: "text"; text: string }[] }>) {
  return async (args: A) => {
    try {
      return await fn(args);
    } catch (e) {
      return { content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }], isError: true };
    }
  };
}
