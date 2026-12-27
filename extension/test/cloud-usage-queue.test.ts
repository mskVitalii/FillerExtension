import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudAddress, retryAfterMs, type CloudSession } from "@/features/cloud/client";
import { cloudPlan, switchCloudPlan } from "@/features/cloud/plan";
import * as policy from "@/features/cloud/limit-policy";
import { usageIdForUrl } from "@/features/cloud/usage-id";
import { UsageQueue, emptyUsageState, pauseMs, type UsageState } from "@/features/cloud/usage-queue";
import { FakeCloud } from "./fake-cloud";

const JOB = "https://jobs.example.test/acme/1";
const JOB2 = "https://jobs.example.test/acme/2";
const JOB3 = "https://jobs.example.test/acme/3";

let cloud: FakeCloud;
let address: string | null;
let session: CloudSession | null;
let account: string | null;
/** What is on disk: outlives a "restart" (a new queue). */
let disk: string | null;
let log: string[];

function start(): UsageQueue {
  const read = () => (disk ? (JSON.parse(disk) as UsageState) : emptyUsageState());
  return new UsageQueue({
    address: () => address,
    session: async () => session,
    account: async () => session?.userId ?? account,
    sessionEnded: async (s) => {
      if (session?.token === s.token) session = null;
    },
    store: {
      read: async () => read(),
      update: async (change) => {
        const state = read();
        const result = change(state);
        disk = JSON.stringify(state);
        return result;
      },
    },
    log: (_level, message) => void log.push(message),
  });
}

const signIn = (userId: string) => {
  session = cloud.signIn(userId);
  account = userId;
};
const state = () => JSON.parse(disk!) as UsageState;
const applied = (q: UsageQueue, url: string, hold?: Parameters<UsageQueue["record"]>[0]["hold"]) => {
  vi.setSystemTime(Date.now() + 1000);
  return q.record({ url, at: new Date().toISOString(), label: url, ...(hold ? { hold } : {}) });
};
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const HOUR = 60 * 60_000;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T10:00:00Z") });
  cloud = new FakeCloud();
  vi.stubGlobal("fetch", cloud.fetch);
  address = cloud.url;
  disk = null;
  log = [];
  session = account = null;
  signIn("ann");
  await start().begin();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the id of an application", () => {
  it("is the same for one posting however it was opened, and a UUID", async () => {
    const id = await usageIdForUrl(JOB);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await usageIdForUrl(`${JOB}?utm_source=linkedin#apply`)).toBe(id);
    expect(await usageIdForUrl(JOB2)).not.toBe(id);
  });
});

describe("without a server", () => {
  it("is silent: nothing stored, nothing sent, nothing held back", async () => {
    address = null;
    disk = null;
    const q = start();
    await q.begin();
    await applied(q, JOB);
    await q.flush();
    expect(await q.hold(JOB)).toEqual({});
    expect(await q.nextAttempt()).toBeNull();
    expect(disk).toBeNull();
    expect(cloud.calls).toEqual([]);
  });

  it("takes only an address a token may go to", () => {
    expect(cloudAddress("https://api.example.test/")).toBe("https://api.example.test");
    expect(cloudAddress("http://127.0.0.1:47640")).toBe("http://127.0.0.1:47640");
    for (const bad of [undefined, "", "  ", "http://api.example.test", "ftp://x", "nonsense"]) expect(cloudAddress(bad)).toBeNull();
  });
});

describe("reporting", () => {
  it("writes the application down before any request, and counts it once however often it is reported", async () => {
    const q = start();
    await applied(q, JOB);
    expect(Object.values(state().entries)).toHaveLength(1);
    expect(cloud.calls).toEqual([]);
    await q.flush();
    await applied(q, JOB);
    await q.flush();
    expect(cloud.of("ann")).toEqual([await usageIdForUrl(JOB)]);
    expect(state().entries).toEqual({});
  });

  it("leaves out what was applied to before reporting began", async () => {
    const q = start();
    await q.record({ url: JOB, at: "2026-12-01T00:00:00Z", label: "old" });
    expect(state().entries).toEqual({});
  });

  it("counts one application once when both apps report it", async () => {
    const extension = start();
    await applied(extension, `${JOB}?utm_source=x`);
    await extension.flush();
    disk = null; // the other app has a list of its own
    const agent = start();
    await agent.begin();
    await applied(agent, JOB);
    await agent.flush();
    expect(cloud.counted).toHaveLength(1);
  });

  it("survives a restart", async () => {
    cloud.before = () => Promise.reject(new TypeError("offline"));
    const q = start();
    await applied(q, JOB);
    await q.flush();
    cloud.before = () => undefined;
    later(HOUR);
    await start().flush();
    expect(cloud.of("ann")).toHaveLength(1);
  });

  it("does not report what turned out not to be sent, but reports it when it is sent later", async () => {
    const q = start();
    await applied(q, JOB);
    expect(await q.withdraw(JOB)).toBe(true);
    await q.flush();
    expect(cloud.counted).toEqual([]);
    await applied(q, JOB);
    await q.flush();
    expect(cloud.counted).toHaveLength(1);
    expect(await q.withdraw(JOB)).toBe(false);
    expect(log.join()).toMatch(/stays counted/);
  });
});

describe("a server that can't be reached", () => {
  const passing: [string, () => Response | Promise<Response>][] = [
    ["no network", () => Promise.reject(new TypeError("fetch failed"))],
    ["too slow", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
    ["500", () => new Response("oops", { status: 500 })],
    ["503", () => FakeCloud.no(503, "unavailable")],
    ["429", () => FakeCloud.no(429, "rate_limited")],
    ["a hotel's sign-in page", () => new Response("<html>Wi-Fi</html>", { status: 200 })],
    ["a proxy's 403", () => new Response("<html>Blocked</html>", { status: 403 })],
  ];
  it.each(passing)("%s: keeps it, waits, and sends it when the server is back", async (_name, answer) => {
    cloud.before = answer;
    const q = start();
    await applied(q, JOB);
    await applied(q, JOB2);
    await q.flush();
    // One attempt, not one per application.
    expect(cloud.calls).toHaveLength(1);
    expect(await q.status()).toMatchObject({ waiting: 2, refused: [] });
    await q.flush();
    expect(cloud.calls).toHaveLength(1);
    expect(await q.nextAttempt()).toBeGreaterThan(Date.now());
    cloud.before = () => undefined;
    later(HOUR);
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(2);
    expect(await q.nextAttempt()).toBeNull();
  });

  it("passes a time limit to every request", async () => {
    const signals: unknown[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      signals.push(init.signal);
      return cloud.fetch(url, init);
    });
    const q = start();
    await q.hold(JOB);
    await applied(q, JOB2);
    await q.flush();
    expect(signals).toHaveLength(2);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it("waits longer each time, with some chance in it, up to an hour", () => {
    expect([1, 2, 3].map((n) => pauseMs(n, 0, 1))).toEqual([30_000, 60_000, 120_000]);
    expect(pauseMs(1, 0, 0)).toBe(15_000);
    expect(pauseMs(500, 0, 1)).toBe(HOUR);
  });

  it("respects Retry-After, in seconds or as a date", async () => {
    expect(retryAfterMs("120")).toBe(120_000);
    expect(retryAfterMs(new Date(Date.now() + 5000).toUTCString())).toBe(5000);
    expect(retryAfterMs("soon")).toBeUndefined();
    cloud.before = () => FakeCloud.no(429, "rate_limited", { "Retry-After": "7200" });
    const q = start();
    await applied(q, JOB);
    await q.flush();
    expect((await q.nextAttempt())! - Date.now()).toBeGreaterThanOrEqual(2 * HOUR);
  });

  it("counts once when the server counted and its answer got lost", async () => {
    cloud.loseAnswer = true;
    const q = start();
    await applied(q, JOB);
    await q.flush();
    expect(cloud.counted).toHaveLength(1);
    expect((await q.status()).waiting).toBe(1);
    cloud.loseAnswer = false;
    later(HOUR);
    await q.flush();
    expect(cloud.counted).toHaveLength(1);
    expect((await q.status()).waiting).toBe(0);
  });

  it("does not let an application the server chokes on hold up the others", async () => {
    const bad = await usageIdForUrl(JOB);
    cloud.before = (_call, body) => (body?.id === bad ? new Response("", { status: 500 }) : undefined);
    const q = start();
    for (const url of [JOB, JOB2, JOB3]) await applied(q, url);
    await q.flush();
    later(HOUR);
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(2);
    expect((await q.status()).waiting).toBe(1);
  });
});

describe("when it was sent", () => {
  it("goes with the report: sent in January, counted in February, still January's", async () => {
    vi.setSystemTime(new Date("2027-01-31T22:50:00Z"));
    const q = start();
    const { hold } = await q.hold(JOB);
    cloud.before = () => new Response("", { status: 503 });
    await applied(q, JOB, hold);
    await applied(q, JOB2);
    await q.flush();
    cloud.before = () => undefined;
    vi.setSystemTime(new Date("2027-02-02T09:00:00Z"));
    await start().flush(); // restarted meanwhile
    expect(cloud.sentAt.get(`ann/${await usageIdForUrl(JOB)}`)).toBe("2027-01-31T22:50:01.000Z");
    expect(cloud.sentAt.get(`ann/${await usageIdForUrl(JOB2)}`)).toBe("2027-01-31T22:50:02.000Z");
  });

  it("a time that can't be read is left out rather than losing the application", async () => {
    const q = start();
    await q.record({ url: JOB, at: "yesterday", label: "x" });
    await q.flush();
    expect([...cloud.sentAt.values()]).toEqual([undefined]);
  });

  it("a server too old for it: nothing is dropped, and it is counted once the server is updated", async () => {
    // What it answers: axum's own 422, in plain text.
    cloud.before = (_call, body) => (body && "sent_at" in body ? new Response("Failed to deserialize the JSON body: unknown field `sent_at`", { status: 422 }) : undefined);
    const q = start();
    await applied(q, JOB);
    await q.flush();
    expect(await q.status()).toMatchObject({ waiting: 1, refused: [] });
    cloud.before = () => undefined;
    later(HOUR);
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
  });
});

describe("a refusal that won't pass", () => {
  it.each([
    [400, "invalid"],
    [403, "forbidden"],
    [409, "conflict"],
  ])("%i: kept and shown, tried a few times over weeks, and the rest goes on", async (status, code) => {
    const bad = await usageIdForUrl(JOB);
    cloud.before = (_call, body) => (body?.id === bad ? FakeCloud.no(status, code) : undefined);
    const q = start();
    await applied(q, JOB);
    await applied(q, JOB2);
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
    expect((await q.status()).refused).toMatchObject([{ label: JOB, refused: { status, code } }]);
    expect(log.join()).toContain(String(status));
    const calls = cloud.calls.length;
    later(23 * HOUR);
    await q.flush();
    await q.retryNow();
    await q.flush();
    expect(cloud.calls).toHaveLength(calls);
    for (let day = 0; day < 60; day++) {
      later(24 * HOUR);
      await q.flush();
    }
    expect(cloud.calls).toHaveLength(calls + 4);
    expect(await q.nextAttempt()).toBeNull();
    expect((await q.status()).refused).toHaveLength(1);
  });

  it("is counted after all once the side that was at fault is updated", async () => {
    cloud.before = () => FakeCloud.no(400, "bad_request");
    const q = start();
    await applied(q, JOB);
    await q.flush();
    cloud.before = () => undefined;
    later(25 * HOUR);
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
    expect(await q.status()).toEqual({ waiting: 0, refused: [] });
  });
});

describe("no applications left", () => {
  it("one sent without a place and one with it: both counted at once, only the first past what is left", async () => {
    cloud.limit = 1;
    const q = start();
    const { hold } = await q.hold(JOB);
    await applied(q, JOB2); // sent while the server wasn't asked
    await applied(q, JOB, hold);
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(2);
    expect([...cloud.beyond]).toEqual([`ann/${await usageIdForUrl(JOB2)}`]);
    expect(await q.status()).toEqual({ waiting: 0, refused: [] });
  });

  it("doesn't stop anything: sent all the same, and reported at once", async () => {
    cloud.limit = 0;
    const q = start();
    expect(await q.hold(JOB)).toEqual({});
    await applied(q, JOB);
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
    expect(await q.status()).toEqual({ waiting: 0, refused: [] });
  });
});

describe("own key and Drive", () => {
  const ann = () => session!;

  it("switching says what is left, before and after", async () => {
    cloud.limit = 10;
    cloud.bought = 48;
    const q = start();
    expect(await cloudPlan(ann())).toEqual({ plan: { own: false, remaining: 58, bought: 48, canSwitch: true } });
    expect(await switchCloudPlan(q, ann(), true)).toEqual({ plan: { own: true, remaining: null, bought: 48, canSwitch: true } });
    expect(await switchCloudPlan(q, ann(), false)).toEqual({ plan: { own: false, remaining: 58, bought: 48, canSwitch: true } });
  });

  it("what waited is reported before the switch: sent on the own key, it takes no bought one", async () => {
    cloud.own.add("ann");
    const q = start();
    cloud.before = () => new Response("", { status: 503 });
    await applied(q, JOB);
    await q.flush();
    cloud.before = () => undefined;
    await switchCloudPlan(q, ann(), false);
    expect([...cloud.unlimited]).toEqual([`ann/${await usageIdForUrl(JOB)}`]);
  });

  it("a server that is away, one that says no, and a sign-in that ended", async () => {
    const q = start();
    cloud.before = () => new Response("", { status: 503 });
    expect(await switchCloudPlan(q, ann(), true)).toEqual({ problem: "silent" });
    cloud.before = () => FakeCloud.no(409, "conflict");
    expect(await switchCloudPlan(q, ann(), true)).toEqual({ problem: "refused", message: "conflict." });
    cloud.before = () => FakeCloud.no(401, "unauthorized");
    expect(await cloudPlan(ann())).toEqual({ problem: "signed-out" });
  });

  it("a plan that was given can't be left", async () => {
    cloud.before = () => Response.json({ plan: "gift", byo: false, meters: { applications: { remaining: 5 } } });
    expect(await cloudPlan(ann())).toEqual({ plan: { own: false, remaining: 5, bought: 0, canSwitch: false } });
  });
});

describe("the place kept before sending", () => {
  it("becomes the count, once", async () => {
    const q = start();
    const { hold } = await q.hold(JOB);
    expect(hold).toEqual({ id: await usageIdForUrl(JOB), owner: "ann" });
    await applied(q, JOB, hold);
    await q.flush();
    expect(cloud.of("ann")).toEqual([hold!.id]);
  });

  it("released: free again, and a later attempt still counts once", async () => {
    cloud.limit = 1;
    const q = start();
    const first = await q.hold(JOB);
    await q.release(first.hold!);
    const second = await q.hold(JOB);
    expect(second.hold!.id).not.toBe(first.hold!.id); // the server takes an id only once
    await applied(q, JOB, second.hold);
    await q.flush();
    expect(cloud.of("ann")).toEqual([await usageIdForUrl(JOB)]);
  });

  it("expired while the server was away: counted all the same, even with the plan used up meanwhile", async () => {
    cloud.limit = 1;
    const q = start();
    const { hold } = await q.hold(JOB);
    await applied(q, JOB, hold);
    later(5 * HOUR);
    cloud.counted.push("ann/another-device");
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(2);
  });

  it("cleared away by the server: counted without it", async () => {
    const q = start();
    const { hold } = await q.hold(JOB);
    await applied(q, JOB, hold);
    cloud.holds.clear();
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
  });

  it("asked for without an answer: applying goes on, and the place that was kept after all is used", async () => {
    cloud.loseAnswer = true;
    const q = start();
    const { hold, limit } = await q.hold(JOB);
    expect(limit).toBeUndefined();
    // The next one isn't kept waiting for a dead server.
    const calls = cloud.calls.length;
    await q.hold(JOB2);
    expect(cloud.calls).toHaveLength(calls);
    cloud.loseAnswer = false;
    later(10 * 60_000);
    await applied(q, JOB, hold);
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
    expect([...cloud.holds.values()].map((h) => h.status)).toEqual(["committed"]);
  });

  it("whether a limit stops an application is decided in one place", async () => {
    vi.spyOn(policy, "limitHoldsBack").mockReturnValue(true);
    cloud.limit = 0;
    expect(await start().hold(JOB)).toEqual({ limit: true });
    cloud.before = () => new Response("", { status: 503 });
    expect(await start().hold(JOB)).toEqual({ limit: true });
    session = null;
    expect(await start().hold(JOB)).toEqual({ limit: true });
  });
});

describe("accounts", () => {
  it("signed out: applying goes on, and it is reported after signing in again", async () => {
    session = null;
    const q = start();
    expect(await q.hold(JOB)).toEqual({});
    await applied(q, JOB);
    await q.flush();
    expect(cloud.calls).toEqual([]);
    signIn("ann");
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
  });

  it.each([
    [401, "unauthorized"],
    [421, "other_account"],
  ])("%i ends the sign-in and keeps the application", async (status, code) => {
    cloud.before = () => FakeCloud.no(status, code);
    const q = start();
    await applied(q, JOB);
    await q.flush();
    expect(session).toBeNull();
    expect(await q.status()).toMatchObject({ waiting: 1, refused: [] });
    cloud.before = () => undefined;
    signIn("ann");
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
  });

  it("never reports one person's applications under another's account", async () => {
    session = null;
    const q = start();
    await applied(q, JOB);
    signIn("ben");
    await applied(q, JOB2);
    await q.flush();
    expect(cloud.of("ben")).toEqual([await usageIdForUrl(JOB2)]);
    expect(cloud.of("ann")).toEqual([]);
    signIn("ann");
    await q.flush();
    expect(cloud.of("ann")).toEqual([await usageIdForUrl(JOB)]);
  });

  it("an application held by one person stays theirs when somebody else signs in before it is confirmed", async () => {
    const q = start();
    const { hold } = await q.hold(JOB);
    signIn("ben");
    await applied(q, JOB, hold);
    await q.flush();
    expect(cloud.counted).toEqual([]);
    signIn("ann");
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
  });

  it("what was sent before anybody signed in goes to the first who does, and to nobody after them", async () => {
    session = account = null;
    const q = start();
    await applied(q, JOB);
    signIn("ann");
    cloud.before = () => new Response("", { status: 503 });
    await q.flush();
    cloud.before = () => undefined;
    later(HOUR);
    signIn("ben");
    await q.flush();
    expect(cloud.counted).toEqual([]);
    signIn("ann");
    await q.flush();
    expect(cloud.of("ann")).toHaveLength(1);
  });
});
