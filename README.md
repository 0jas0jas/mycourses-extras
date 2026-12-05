# mycourses-extras

A companion MCP server to [brightspace-mcp-server](https://github.com/RohanMuppa/brightspace-mcp-server) for McGill **myCourses2**. It adds the things that server leaves out, because it is read-only:

| Tool | What it does |
|---|---|
| `submit_assignment` | Uploads a file to an assignment dropbox. **Preview first, then `confirm: true`** |
| `post_reply` | Posts a discussion reply or a new thread. **Preview first, then `confirm: true`** |
| `sync_course_to_project` | Turns one course into a Claude project folder (see below) |
| `sync_all_courses` | Does the same for every current course |

All reading is done by brightspace-mcp-server: grades, due dates, announcements, content, downloads, reading files, assignment details, discussions, and so on. Run both servers side by side; this one never duplicates its tools.

## On Canvas instead?

The same idea for Canvas LMS (set up for UMich, works for any Canvas school) is [canvas-extras](https://github.com/0jas0jas/canvas-extras). It pairs with canvas-lms-mcp and adds the course-to-Claude-project sync.

## Setup

Everything runs on Bun; there's no npm or npx anywhere. brightspace-mcp-server is a pinned dependency of this project, so both servers always use the same version.

1. Install, including brightspace-mcp-server 5.13.1:
   ```bash
   git clone https://github.com/0jas0jas/mycourses-extras.git
   cd mycourses-extras && bun install
   ```
2. Sign in to myCourses2. A browser window opens; type your McGill login and do MFA there yourself (`D2L_HEADLESS=false`, so nothing is stored but the session):
   ```bash
   bun run auth
   ```
3. Add both servers to Claude Code. Run these from the `mycourses-extras` folder; `$PWD` fills in its path:
   ```bash
   claude mcp add --scope user brightspace -e D2L_BASE_URL=https://mycourses2.mcgill.ca -e D2L_NO_UPDATE_CHECK=1 -- bun "$PWD"/node_modules/brightspace-mcp-server/build/index.js
   ```
   ```bash
   claude mcp add --scope user mycourses-extras -- bun "$PWD"/src/index.ts
   ```
   For Claude Desktop, add this to `claude_desktop_config.json`, with `/path/to/mycourses-extras` replaced by your folder:
   ```json
   "brightspace": {
     "command": "bun",
     "args": ["/path/to/mycourses-extras/node_modules/brightspace-mcp-server/build/index.js"],
     "env": { "D2L_BASE_URL": "https://mycourses2.mcgill.ca", "D2L_NO_UPDATE_CHECK": "1" }
   },
   "mycourses-extras": { "command": "bun", "args": ["/path/to/mycourses-extras/src/index.ts"] }
   ```
4. Check that it can see your session:
   ```bash
   bun run status
   ```

Notes:
- Don't use brightspace-mcp-server's own `setup` command. It registers itself in Claude as `npx -y brightspace-mcp-server@latest`. Steps 2 and 3 replace it.
- `D2L_BASE_URL` points it at McGill instead of using a config file. `D2L_NO_UPDATE_CHECK=1` stops its auth CLI from re-launching itself through `npx …@latest`.
- To update it, bump `brightspace-mcp-server` in `package.json` and run `bun install`.

## Sign-in

There is one login, and it belongs to brightspace-mcp-server. It keeps an encrypted session in `~/.d2l-session/` with the key in your OS keychain. This server only reads that session, using `SessionStore.peek()` from the pinned `brightspace-mcp-server@5.13.1` package. It never writes or refreshes it. API calls use the session's Bearer token first, then fall back to its cookies and XSRF token.

When the session expires, the tools say so: run `bun run auth` in this folder again. brightspace-mcp-server can only sign you in again by itself if you saved your McGill password in its keychain store (`bun x brightspace-setup --mcgill --sign-in`), which this setup skips on purpose.

The session reader imports an internal file from that package, so the version is pinned exactly. If brightspace-mcp-server changes its session format in a later release and this server stops seeing your session, bump the pin in `package.json` and re-run `bun install`.

## Courses as Claude projects

`sync_course_to_project` / `sync_all_courses` writes this for each course:

```
~/McGill/COMP-307/
  CLAUDE.md          # project instructions, upcoming deadlines, index of every file
  materials/<module>/<files>   # every content file, same structure as myCourses2
  announcements.md
  assignments.md     # all instructions + due dates
  grades.md
```

Re-running only downloads files that changed.

- **Claude Code:** `cd ~/McGill/COMP-307 && claude`. Claude Code picks up `CLAUDE.md` automatically.
- **claude.ai Projects:** create a project, paste `CLAUDE.md` into the project instructions, and upload the files. claude.ai has no API for creating projects, so this step is manual.

## Safety

`submit_assignment` and `post_reply` do nothing on their first call: they return a preview (course, assignment or topic, file or text, due date). Claude has to show you the preview, and they act only when called again with `confirm: true`. Both are also marked `destructiveHint`, so Claude apps ask for your permission before running them.

Course and assignment, forum and post ids are Brightspace's own ids, so you can use the ones brightspace-mcp-server returns. You can also name a course by its code (`COMP 307`).

## Commands

```bash
bun src/cli.ts        # check the shared session and list your current courses
bun run typecheck
bun run inspect       # MCP Inspector, for testing tools by hand
```

Environment override: `MYCOURSES_DIR` (default `~/McGill`).
