// Internal read helpers used by sync and submit. The user-facing read tools live in
// brightspace-mcp-server; these exist only so this server can build project folders.
import { join, extname } from "node:path";
import { mkdir } from "node:fs/promises";
import { download, get } from "./api.ts";
import { fmtDate, richText, safeName, shortCode, type Course } from "./util.ts";

export async function announcements(c: Course) {
  const news = await get<any[]>(`/d2l/api/le/{le}/${c.id}/news/`);
  return news
    .sort((a, b) => +new Date(b.StartDate) - +new Date(a.StartDate))
    .map((n) => ({
      course: shortCode(c),
      id: n.Id,
      title: n.Title as string,
      date: n.StartDate as string,
      body: richText(n.Body),
      attachments: (n.Attachments ?? []).map((a: any) => a.FileName as string),
    }));
}

export async function myGrades(c: Course) {
  const values = await get<any[]>(`/d2l/api/le/{le}/${c.id}/grades/values/myGradeValues/`);
  const final = await get<any>(`/d2l/api/le/{le}/${c.id}/grades/final/values/myGradeValue`).catch(() => null);
  return {
    final: final ? { grade: final.DisplayedGrade } : null,
    items: values.map((g) => ({
      item: g.GradeObjectName as string,
      grade: g.DisplayedGrade as string | undefined,
      points: g.PointsDenominator ? `${g.PointsNumerator}/${g.PointsDenominator}` : undefined,
    })),
  };
}

export async function assignments(c: Course): Promise<any[]> {
  const folders = await get<any[]>(`/d2l/api/le/{le}/${c.id}/dropbox/folders/`);
  return folders.filter((f) => !f.IsHidden);
}

export async function mySubmissions(c: Course, folderId: number) {
  const subs = await get<any[]>(`/d2l/api/le/{le}/${c.id}/dropbox/folders/${folderId}/submissions/mysubmissions/`).catch(() => []);
  return subs.flatMap((e: any) =>
    (e.Submissions ?? []).map((s: any) => ({ submitted: fmtDate(s.SubmissionDate), files: (s.Files ?? []).map((f: any) => f.FileName) })),
  );
}

export interface TopicInfo {
  topicId: number;
  title: string;
  type: string; // "File", "Link", ...
  url: string | null;
  lastModified: string | null;
  path: string[]; // module titles from the root
}

/** Flatten the course table of contents into topics with their module path. */
export async function contentTopics(c: Course): Promise<TopicInfo[]> {
  const toc = await get<any>(`/d2l/api/le/{le}/${c.id}/content/toc`);
  const out: TopicInfo[] = [];
  const walk = (mods: any[], path: string[]) => {
    for (const m of mods ?? []) {
      const p = [...path, m.Title];
      for (const t of m.Topics ?? []) {
        if (t.IsHidden) continue;
        out.push({ topicId: t.TopicId, title: t.Title, type: t.TypeIdentifier, url: t.Url ?? null, lastModified: t.LastModifiedDate ?? null, path: p });
      }
      walk(m.Modules, p);
    }
  };
  walk(toc.Modules, []);
  return out;
}

export async function downloadTopic(c: Course, t: TopicInfo, destDir: string): Promise<string> {
  const { data, filename } = await download(`/d2l/api/le/{le}/${c.id}/content/topics/${t.topicId}/file`);
  let name = safeName(filename ?? t.title);
  if (!extname(name) && t.url && extname(t.url)) name += extname(decodeURIComponent(t.url)).split("?")[0];
  await mkdir(destDir, { recursive: true });
  const file = join(destDir, name);
  await Bun.write(file, data);
  return file;
}
