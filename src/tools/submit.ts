import { z } from "zod";
import { basename, resolve } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { get, send } from "../api.ts";
import { mySubmissions } from "../d2l.ts";
import { fmtDate, resolveCourse, safe, textResult } from "../util.ts";

export function registerSubmitTool(server: McpServer) {
  server.registerTool(
    "submit_assignment",
    {
      title: "Submit an assignment",
      description:
        "Upload a local file to a myCourses2 assignment dropbox, as the student. Find the course and assignment (dropbox folder) ids with brightspace-mcp-server's assignment tools. " +
        "ALWAYS call first with confirm=false to get a preview, show that preview to the user, and only call with confirm=true after they explicitly approve this exact submission.",
      inputSchema: {
        course: z.string().describe("Course id (orgUnitId), code like 'COMP 307', or part of the name"),
        assignmentId: z.number().int().describe("Dropbox folder id of the assignment"),
        filePath: z.string().describe("Absolute path of the local file to submit"),
        comment: z.string().default("").describe("Optional submission comment"),
        confirm: z.boolean().default(false).describe("false = preview only; true = really submit (only after the user approves)"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    safe(async ({ course, assignmentId, filePath, comment, confirm }) => {
      const c = await resolveCourse(course);
      const f = await get<any>(`/d2l/api/le/{le}/${c.id}/dropbox/folders/${assignmentId}`);
      const full = resolve(filePath.replace(/^~(?=\/)/, process.env.HOME ?? "~"));
      const file = Bun.file(full);
      if (!(await file.exists())) throw new Error(`No such file: ${full}`);
      const name = basename(full);
      const previous = await mySubmissions(c, assignmentId);

      if (!confirm) {
        return textResult(
          [
            "PREVIEW — nothing has been submitted yet.",
            `Course:      ${c.name}`,
            `Assignment:  ${f.Name} (id ${f.Id})`,
            `Due:         ${fmtDate(f.DueDate)}${f.DueDate && new Date(f.DueDate) < new Date() ? "  ⚠ past due" : ""}`,
            `File:        ${full} (${(file.size / 1024).toFixed(1)} KB)`,
            `Comment:     ${comment || "(none)"}`,
            `Earlier submissions: ${previous.length}`,
            "",
            "Show this to the user. Only call again with confirm=true if they explicitly approve.",
          ].join("\n"),
        );
      }

      // multipart/mixed: part 1 = JSON RichText comment, part 2 = the file.
      const boundary = `----mycourses${crypto.randomUUID().replaceAll("-", "")}`;
      const enc = new TextEncoder();
      const head = enc.encode(
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ Text: comment, Html: null })}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name=""; filename="${name.replace(/"/g, "")}"\r\nContent-Type: ${file.type || "application/octet-stream"}\r\n\r\n`,
      );
      const tail = enc.encode(`\r\n--${boundary}--\r\n`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const body = new Uint8Array(head.length + bytes.length + tail.length);
      body.set(head, 0);
      body.set(bytes, head.length);
      body.set(tail, head.length + bytes.length);

      await send("POST", `/d2l/api/le/{le}/${c.id}/dropbox/folders/${assignmentId}/submissions/mysubmissions/`, body, `multipart/mixed; boundary=${boundary}`);
      const after = await mySubmissions(c, assignmentId);
      return textResult(`Submitted ${name} to "${f.Name}" in ${c.name}. You now have ${after.length} submission(s); latest: ${after.at(-1)?.submitted ?? "unknown"}.`);
    }),
  );
}
