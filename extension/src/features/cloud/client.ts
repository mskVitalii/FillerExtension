/**
 * Filler Cloud over HTTP (FillerCloud `docs/contract.md`), for the extension and for FillerAgent. Nothing here throws:
 * every call ends in one of three answers, so a caller can't mistake a dead server for a refusal.
 */

/** A signed-in account. Bound to the server it was made on: its token must never go to another address. */
export interface CloudSession {
  url: string;
  token: string;
  userId: string;
  email: string;
}

export type CloudAnswer =
  | { kind: "ok"; status: number; body: Record<string, unknown> }
  /** The server's own "no", in its own error shape. */
  | { kind: "refused"; status: number; code: string; message: string }
  /** It will pass: no network, too slow, 5xx, 429, or something else answering in the server's place (a hotel's sign-in page). */
  | { kind: "unreachable"; reason: string; retryAfterMs?: number };

/** The server's address without a trailing slash, or null when none is set or it isn't safe to send a token to. */
export function cloudAddress(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw.trim());
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** `Retry-After`: seconds or a date. */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

const PASSING = new Set([408, 425, 429]);

export async function cloudCall(
  base: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options: { body?: unknown; session?: CloudSession; timeoutMs?: number } = {},
): Promise<CloudAnswer> {
  const { body, session, timeoutMs = 10_000 } = options;
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        // `X-Filler-User`: the server refuses (421) before counting anything if the token is somebody else's.
        ...(session ? { Authorization: `Bearer ${session.token}`, "X-Filler-User": session.userId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (PASSING.has(res.status) || res.status >= 500) {
      return { kind: "unreachable", reason: `HTTP ${res.status}`, retryAfterMs: retryAfterMs(res.headers.get("Retry-After")) };
    }
    if (res.status === 204) return { kind: "ok", status: 204, body: {} };
    const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return { kind: "unreachable", reason: `HTTP ${res.status}, not an answer of Filler Cloud` };
    if (res.ok) return { kind: "ok", status: res.status, body: parsed };
    if (typeof parsed.code !== "string") return { kind: "unreachable", reason: `HTTP ${res.status}, not an answer of Filler Cloud` };
    return { kind: "refused", status: res.status, code: parsed.code, message: typeof parsed.error === "string" ? parsed.error : "" };
  } catch (err) {
    return { kind: "unreachable", reason: err instanceof Error ? err.message : String(err) };
  }
}

/** A sign-in the person still has to allow in the browser. `deviceCode` is a secret of the app. */
export interface DeviceLogin {
  url: string;
  deviceCode: string;
  userCode: string;
  verifyUrl: string;
  intervalMs: number;
  expiresAt: number;
}

export async function startDeviceLogin(base: string, client: "extension" | "desktop", deviceName: string): Promise<DeviceLogin> {
  const r = await cloudCall(base, "POST", "/v1/auth/device/start", { body: { client, device_name: deviceName } });
  if (r.kind !== "ok") throw new Error(r.kind === "refused" ? r.message : r.reason);
  const verifyUrl = String(r.body.verification_url_complete ?? "");
  // Opened in the person's browser: only a web page may be.
  if (!/^https?:\/\//.test(verifyUrl) || typeof r.body.device_code !== "string") throw new Error("Filler Cloud gave no sign-in page.");
  return {
    url: base,
    deviceCode: r.body.device_code,
    userCode: String(r.body.user_code ?? ""),
    verifyUrl,
    intervalMs: Math.max(1, Number(r.body.interval) || 3) * 1000,
    expiresAt: Date.now() + (Number(r.body.expires_in) || 600) * 1000,
  };
}

/** `waiting`: ask again later. The token comes once: whoever gets it must keep it. */
export async function pollDeviceLogin(login: DeviceLogin): Promise<{ state: "waiting" | "denied" | "expired" } | { state: "ok"; session: CloudSession }> {
  const r = await cloudCall(login.url, "POST", "/v1/auth/device/token", { body: { device_code: login.deviceCode } });
  if (r.kind === "ok" && r.body.status === "ok") {
    const user = r.body.user as { id?: unknown; email?: unknown } | undefined;
    if (typeof r.body.token === "string" && typeof user?.id === "string") {
      return { state: "ok", session: { url: login.url, token: r.body.token, userId: user.id, email: typeof user.email === "string" ? user.email : "" } };
    }
  }
  if (r.kind === "refused") return { state: r.status === 403 ? "denied" : "expired" };
  return { state: Date.now() >= login.expiresAt ? "expired" : "waiting" };
}
