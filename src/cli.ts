#!/usr/bin/env bun
import { whoami } from "./api.ts";
import { loadSession } from "./session.ts";
import { isCurrent, myCourses } from "./util.ts";

// Sign-in is handled by brightspace-mcp-server (`bun run auth`); this only checks the shared session.
try {
  const s = await loadSession();
  const me = await whoami();
  const courses = (await myCourses()).filter((c) => isCurrent(c));
  console.log(`Using brightspace-mcp-server's session for ${me.FirstName} ${me.LastName} on ${s.tenantOrigin} (expires ${new Date(s.expiresAt).toLocaleString()}).`);
  console.log(`${courses.length} current courses:`);
  for (const c of courses) console.log(`  ${c.id}\t${c.name}`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
