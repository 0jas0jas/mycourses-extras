import { z } from "zod";
import { join, relative } from "node:path";
import { mkdir } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { get } from "../api.ts";
import { courseDir, fmtDate, isCurrent, jsonResult, myCourses, resolveCourse, richText, safe, safeName, shortCode, type Course } from "../util.ts";
import { announcements, assignments, contentTopics, downloadTopic, myGrades, type TopicInfo } from "../d2l.ts";

type Manifest = Record<string, { lastModified: string | null; file: string }>;

interface SyncReport {
  course: string;
  folder: string;
  downloaded: number;
  unchanged: number;
  failed: string[];
  links: number;
}

async function instructors(c: Course): Promise<string[]> {
  const list = await get<any[]>(`/d2l/api/le/{le}/${c.id}/classlist/`).catch(() => []);
  return list.filter((u) => /instructor|professor|lecturer/i.test(u.ClassListRoleName ?? "")).map((u) => `${u.DisplayName}${u.Email ? ` <${u.Email}>` : ""}`);
}

export async function syncCourse(c: Course, opts: { materials: boolean }): Promise<SyncReport> {
  const dir = courseDir(c);
  const matDir = join(dir, "materials");
  await mkdir(matDir, { recursive: true });
  const manifestFile = Bun.file(join(dir, ".mycourses-sync.json"));
  const manifest: Manifest = (await manifestFile.exists()) ? await manifestFile.json() : {};
  const report: SyncReport = { course: c.name, folder: dir, downloaded: 0, unchanged: 0, failed: [], links: 0 };

  // 1. Materials, mirroring the module structure.
  const topics = await contentTopics(c);
  const fileTopics = topics.filter((t) => t.type === "File");
  const linkTopics = topics.filter((t) => t.type !== "File");
  report.links = linkTopics.length;
  if (opts.materials) {
    for (const t of fileTopics) {
      const key = String(t.topicId);
      const prev = manifest[key];
      if (prev && prev.lastModified === t.lastModified && (await Bun.file(prev.file).exists())) {
        report.unchanged++;
        continue;
      }
      try {
        const file = await downloadTopic(c, t, join(matDir, ...t.path.map(safeName)));
        manifest[key] = { lastModified: t.lastModified, file };
        report.downloaded++;
      } catch (e) {
        report.failed.push(`${t.title}: ${(e as Error).message}`);
      }
    }
    await Bun.write(manifestFile, JSON.stringify(manifest, null, 2));
  }

  // 2. Markdown snapshots.
  const [news, folders, grades, profs] = await Promise.all([
    announcements(c).catch(() => []),
    assignments(c).catch(() => []),
    myGrades(c).catch(() => null),
    instructors(c),
  ]);

  await Bun.write(
    join(dir, "announcements.md"),
    `# ${c.name} — Announcements\n\n_Synced ${fmtDate(new Date().toISOString())}_\n\n` +
      news.map((n) => `## ${n.title}\n_${fmtDate(n.date)}_\n\n${n.body}\n${n.attachments.length ? `\nAttachments: ${n.attachments.join(", ")}\n` : ""}`).join("\n---\n\n"),
  );

  const sorted = [...folders].sort((a, b) => +new Date(a.DueDate ?? 8.64e15) - +new Date(b.DueDate ?? 8.64e15));
  await Bun.write(
    join(dir, "assignments.md"),
    `# ${c.name} — Assignments\n\n| Assignment | Due | Out of |\n|---|---|---|\n` +
      sorted.map((f) => `| ${f.Name} | ${fmtDate(f.DueDate)} | ${f.Assessment?.ScoreDenominator ?? ""} |`).join("\n") +
      "\n\n" +
      sorted.map((f) => `## ${f.Name}\nDue: ${fmtDate(f.DueDate)} · id ${f.Id}\n\n${richText(f.CustomInstructions) || "_No instructions posted._"}\n`).join("\n"),
  );

  if (grades) {
    await Bun.write(
      join(dir, "grades.md"),
      `# ${c.name} — Grades\n\n${grades.final ? `**Final:** ${grades.final.grade}\n\n` : ""}| Item | Grade | Points |\n|---|---|---|\n` +
        grades.items.map((g) => `| ${g.item} | ${g.grade ?? ""} | ${g.points ?? ""} |`).join("\n") +
        "\n",
    );
  }

  // 3. CLAUDE.md — project instructions + index.
  const syllabus = fileTopics.find((t) => /syllabus|course outline|outline/i.test(t.title));
  const fileFor = (t: TopicInfo) => manifest[String(t.topicId)]?.file;
  const index = fileTopics
    .map((t) => {
      const f = fileFor(t);
      return `- ${t.path.join(" / ")} → **${t.title}**${f ? ` — \`${relative(dir, f)}\`` : ""}`;
    })
    .join("\n");
  const links = linkTopics.map((t) => `- ${t.path.join(" / ")} → ${t.title}${t.url ? `: ${t.url}` : ""}`).join("\n");
  const upcoming = sorted.filter((f) => f.DueDate && new Date(f.DueDate) > new Date()).map((f) => `- ${f.Name} — due ${fmtDate(f.DueDate)}`).join("\n");

  await Bun.write(
    join(dir, "CLAUDE.md"),
    `# ${c.name}

This folder is a synced copy of the McGill myCourses2 course **${c.name}** (course id ${c.id}, code ${shortCode(c)}).
Last synced: ${fmtDate(new Date().toISOString())}.

## How to help with this course
- Treat the files in \`materials/\` as the source of truth for course content. Cite the file (and slide/page) you used.
- Course dates, policies and grading weights come from the syllabus${syllabus && fileFor(syllabus) ? ` (\`${relative(dir, fileFor(syllabus)!)}\`)` : ""}; don't guess them.
- \`assignments.md\` has every assignment's instructions and due date; \`announcements.md\` has instructor announcements; \`grades.md\` has my released grades.
- Help me understand and study the material. For graded work, follow the course's academic-integrity rules: explain and guide, don't hand in work for me.
- If the brightspace MCP server is connected, use it to check anything live (announcements, due dates, grades); re-run \`sync_course_to_project\` (mycourses-extras) to refresh this folder.

## Course info
${profs.length ? `Instructor(s): ${profs.join(", ")}\n` : ""}Term: ${fmtDate(c.startDate)} → ${fmtDate(c.endDate)}

## Upcoming deadlines
${upcoming || "_None posted._"}

## Materials index
${index || "_No files posted yet._"}
${links ? `\n## Links and other content\n${links}\n` : ""}`,
  );

  return report;
}

export function registerSyncTools(server: McpServer) {
  server.registerTool(
    "sync_course_to_project",
    {
      title: "Turn a course into a Claude project folder",
      description:
        "Mirror a course into ~/McGill/<COURSE>/: all content files under materials/ (incremental), announcements.md, assignments.md, grades.md and a CLAUDE.md with project instructions and an index. Open the folder in Claude Code, or upload it to a claude.ai Project and paste CLAUDE.md as the project instructions.",
      inputSchema: {
        course: z.string().describe("Course id, code or name"),
        materials: z.boolean().default(true).describe("Download content files (false = only refresh the markdown files)"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    safe(async ({ course, materials }) => jsonResult(await syncCourse(await resolveCourse(course), { materials }))),
  );

  server.registerTool(
    "sync_all_courses",
    {
      title: "Sync all current courses",
      description: "Run sync_course_to_project for every current-term course.",
      inputSchema: { materials: z.boolean().default(true) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    safe(async ({ materials }) => {
      const courses = (await myCourses(true)).filter((c) => isCurrent(c));
      const reports = [];
      for (const c of courses) {
        try {
          reports.push(await syncCourse(c, { materials }));
        } catch (e) {
          reports.push({ course: c.name, error: (e as Error).message });
        }
      }
      return jsonResult(reports);
    }),
  );
}
