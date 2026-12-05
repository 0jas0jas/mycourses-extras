import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Auth is borrowed from brightspace-mcp-server (pinned 5.13.1): it signs you in and keeps an
 * encrypted session at ~/.d2l-session/session.json, key in the OS keychain. We only read it
 * (SessionStore.peek() never writes), so there is exactly one login for both servers.
 */
export const COURSES_ROOT = process.env.MYCOURSES_DIR ?? join(homedir(), "McGill");
const FALLBACK_ORIGIN = "https://mycourses2.mcgill.ca";
const STORE_MODULE = "brightspace-mcp-server/build/auth/session-store.js";

export interface D2LSession {
  accessToken: string;
  expiresAt: number;
  cookieHeader?: string;
  csrfToken?: string;
  tenantOrigin: string;
  uniqueName?: string;
}

export class SessionExpiredError extends Error {
  constructor() {
    super("No valid myCourses2 session. Run `bun run auth` in the mycourses-mcp folder (a browser opens for McGill sign-in), then retry.");
  }
}

let cached: D2LSession | undefined;

function normalize(t: any): D2LSession | null {
  if (!t || typeof t.accessToken !== "string") return null;
  return {
    accessToken: t.accessToken,
    expiresAt: t.expiresAt,
    cookieHeader: t.cookieHeader,
    csrfToken: t.csrfToken,
    tenantOrigin: t.tenantOrigin ?? FALLBACK_ORIGIN,
    uniqueName: t.uniqueName,
  };
}

async function peekInProcess(): Promise<any> {
  const { SessionStore } = await import(STORE_MODULE);
  return new SessionStore().peek();
}

/** Their keychain backend is a Node native addon; if it misbehaves under Bun, read via Node instead. */
async function peekViaNode(): Promise<any> {
  const script = `import(${JSON.stringify(STORE_MODULE)}).then(m => new m.SessionStore().peek()).then(t => process.stdout.write(JSON.stringify(t ?? null)), e => { process.stderr.write(String(e?.message ?? e)); process.exit(1); })`;
  const proc = Bun.spawn(["node", "--input-type=module", "-e", script], { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`Could not read the brightspace-mcp-server session: ${err.trim()}`);
  return JSON.parse(out);
}

export async function loadSession(force = false): Promise<D2LSession> {
  if (cached && !force && cached.expiresAt > Date.now() + 30_000) return cached;
  let raw: any;
  try {
    raw = await peekInProcess();
  } catch {
    raw = await peekViaNode();
  }
  const s = normalize(raw);
  if (!s || !(s.expiresAt > Date.now())) {
    cached = undefined;
    throw new SessionExpiredError();
  }
  cached = s;
  return s;
}

export function forgetSession() {
  cached = undefined;
}
