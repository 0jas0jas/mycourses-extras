#!/usr/bin/env bun
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerSubmitTool } from "./tools/submit.ts";
import { registerPostTool } from "./tools/post.ts";
import { registerSyncTools } from "./tools/sync.ts";

const server = new McpServer(
  { name: "mycourses-extras", version: "0.2.0" },
  {
    instructions:
      "Companion to brightspace-mcp-server for McGill myCourses2. Use brightspace-mcp-server for reading (courses, grades, content, assignments, discussions); " +
      "use this server to submit assignments, post to discussions, and turn courses into Claude project folders. " +
      "submit_assignment and post_reply act under the student's name: always run them with confirm=false first, show the preview, and only confirm after the user explicitly approves.",
  },
);

registerSubmitTool(server);
registerPostTool(server);
registerSyncTools(server);

await server.connect(new StdioServerTransport());
