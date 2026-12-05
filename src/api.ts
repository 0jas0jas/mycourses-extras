import { SessionExpiredError, forgetSession, loadSession, type D2LSession } from "./session.ts";

type Versions = { lp: string; le: string };
let versions: Versions | undefined;

type Auth = "bearer" | "cookie";

function authHeaders(s: D2LSession, mode: Auth, method: string): Headers {
  const h = new Headers();
  if (mode === "bearer") {
    h.set("Authorization", `Bearer ${s.accessToken}`);
  } else {
    if (!s.cookieHeader) throw new SessionExpiredError();
    h.set("Cookie", s.cookieHeader);
    if (method !== "GET" && method !== "HEAD" && s.csrfToken) h.set("X-Csrf-Token", s.csrfToken);
  }
  return h;
}

/**
 * Fetch a D2L path on the tenant. Tries the Bearer token first; on 401/403 retries with the
 * browser cookies (+ XSRF token for writes), which some endpoints such as dropbox uploads require.
 */
async function rawFetch(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const s = await loadSession();
  const method = (init.method ?? "GET").toUpperCase();
  const url = path.startsWith("http") ? path : s.tenantOrigin + path;
  let last: Response | undefined;
  for (const mode of ["bearer", "cookie"] as Auth[]) {
    if (mode === "cookie" && !s.cookieHeader) break;
    const headers = authHeaders(s, mode, method);
    new Headers(init.headers).forEach((v, k) => headers.set(k, v));
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    const res = await fetch(url, { ...init, headers, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const target = new URL(res.headers.get("location") ?? "/", url);
      if (/login|saml|microsoftonline/i.test(target.href)) { last = res; continue; }
      // Files are sometimes served from a CDN: follow those redirects without credentials.
      if (target.origin !== new URL(s.tenantOrigin).origin) return fetch(target);
      return rawFetch(target.href, init, retried);
    }
    if (res.status !== 401 && res.status !== 403) return res;
    last = res;
  }
  // brightspace-mcp-server may have refreshed the token since we cached it: re-read once.
  if (!retried) {
    forgetSession();
    return rawFetch(path, init, true);
  }
  if (last?.status === 403) return last; // a genuine permission error, reported by check()
  throw new SessionExpiredError();
}

async function check(res: Response, path: string): Promise<Response> {
  if (res.ok) return res;
  const text = await res.text().catch(() => "");
  throw new Error(`myCourses2 API ${res.status} on ${path}: ${text.slice(0, 300)}`);
}

export async function getVersions(): Promise<Versions> {
  if (versions) return versions;
  const res = await check(await rawFetch("/d2l/api/versions/"), "/d2l/api/versions/");
  const list = (await res.json()) as { ProductCode: string; LatestVersion: string }[];
  const pick = (p: string) => list.find((v) => v.ProductCode === p)?.LatestVersion;
  versions = { lp: pick("lp") ?? "1.47", le: pick("le") ?? "1.75" };
  return versions;
}

/** Expand `{lp}` / `{le}` placeholders to the server's latest API versions. */
async function expand(path: string): Promise<string> {
  const v = await getVersions();
  return path.replaceAll("{lp}", v.lp).replaceAll("{le}", v.le);
}

export async function get<T = any>(path: string): Promise<T> {
  const p = await expand(path);
  const res = await check(await rawFetch(p), p);
  const ct = res.headers.get("content-type") ?? "";
  return (ct.includes("json") ? await res.json() : await res.text()) as T;
}

export async function send<T = any>(method: "POST" | "PUT", path: string, body: BodyInit, contentType?: string): Promise<T> {
  const p = await expand(path);
  const headers: Record<string, string> = {};
  if (contentType) headers["Content-Type"] = contentType;
  const res = await check(await rawFetch(p, { method, body, headers }), p);
  const text = await res.text();
  try { return JSON.parse(text) as T; } catch { return text as T; }
}

export async function postJson<T = any>(path: string, body: unknown): Promise<T> {
  return send<T>("POST", path, JSON.stringify(body), "application/json");
}

export async function download(path: string): Promise<{ data: Uint8Array; filename?: string; contentType?: string }> {
  const p = await expand(path);
  const res = await check(await rawFetch(p, { headers: { Accept: "*/*" } }), p);
  const cd = res.headers.get("content-disposition") ?? "";
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) ?? /filename="?([^";]+)"?/i.exec(cd);
  return {
    data: new Uint8Array(await res.arrayBuffer()),
    filename: m ? decodeURIComponent(m[1]!) : undefined,
    contentType: res.headers.get("content-type") ?? undefined,
  };
}

export async function whoami(): Promise<{ FirstName: string; LastName: string; Identifier: string; UniqueName: string }> {
  return get("/d2l/api/lp/{lp}/users/whoami");
}
