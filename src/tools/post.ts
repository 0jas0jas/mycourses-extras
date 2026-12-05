import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { get, postJson } from "../api.ts";
import { resolveCourse, safe, textResult } from "../util.ts";

const postsPath = (ou: number, forumId: number, topicId: number) => `/d2l/api/le/{le}/${ou}/discussions/forums/${forumId}/topics/${topicId}/posts/`;

export function registerPostTool(server: McpServer) {
  server.registerTool(
    "post_reply",
    {
      title: "Post to a discussion",
      description:
        "Post in a myCourses2 discussion topic as the student: a reply if replyToPostId is set, otherwise a new thread. Find forum/topic/post ids with brightspace-mcp-server's discussion tools. " +
        "ALWAYS call first with confirm=false, show the preview to the user, and only call with confirm=true after they explicitly approve the exact text.",
      inputSchema: {
        course: z.string().describe("Course id (orgUnitId), code like 'COMP 307', or part of the name"),
        forumId: z.number().int(),
        topicId: z.number().int(),
        replyToPostId: z.number().int().optional().describe("Post to reply to; omit to start a new thread"),
        subject: z.string().default(""),
        message: z.string().describe("Post body (plain text)"),
        confirm: z.boolean().default(false).describe("false = preview only; true = really post (only after the user approves)"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    safe(async ({ course, forumId, topicId, replyToPostId, subject, message, confirm }) => {
      const c = await resolveCourse(course);
      const topic = await get<any>(`/d2l/api/le/{le}/${c.id}/discussions/forums/${forumId}/topics/${topicId}`);
      const parent = replyToPostId ? await get<any>(`${postsPath(c.id, forumId, topicId)}${replyToPostId}`) : undefined;
      const subj = subject || (parent ? `RE: ${parent.Subject}` : "");
      if (!parent && !subj) throw new Error("A new thread needs a subject.");

      if (!confirm) {
        return textResult(
          [
            "PREVIEW — nothing has been posted yet. Classmates and instructors will see this under your name.",
            `Course:  ${c.name}`,
            `Topic:   ${topic.Name}`,
            parent ? `Reply to: "${parent.Subject}" by ${parent.PostingUserDisplayName}` : "New thread",
            `Subject: ${subj}`,
            `Message:\n${message}`,
            "",
            "Show this to the user. Only call again with confirm=true if they explicitly approve.",
          ].join("\n"),
        );
      }
      const created = await postJson<any>(postsPath(c.id, forumId, topicId), {
        ParentPostId: replyToPostId ?? null,
        Subject: subj,
        Message: { Content: message, Type: "Text" },
        IsAnonymous: false,
      });
      return textResult(`Posted in "${topic.Name}" (post id ${created?.PostId ?? "?"}).`);
    }),
  );
}
