import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeCloud } from "./fake-cloud";

/** The extension's own part: where the queue is kept, what marks an application, who sends it. */

let cloud: FakeCloud;
let stored: Record<string, unknown>;
let writes: number;
const listeners: ((changes: Record<string, unknown>, area: string) => void)[] = [];

beforeEach(() => {
  vi.resetModules();
  cloud = new FakeCloud();
  stored = {};
  writes = 0;
  listeners.length = 0;
  vi.stubGlobal("fetch", cloud.fetch);
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async (key: string) => (key in stored ? { [key]: structuredClone(stored[key]) } : {}),
        set: async (values: Record<string, unknown>) => {
          writes += 1;
          Object.assign(stored, structuredClone(values));
          listeners.forEach((l) => l(values, "local"));
        },
        remove: async (key: string) => {
          delete stored[key];
          listeners.forEach((l) => l({ [key]: {} }, "local"));
        },
      },
      onChanged: { addListener: (l: (typeof listeners)[0]) => listeners.push(l) },
    },
    alarms: { create: vi.fn(async () => undefined), clear: vi.fn(async () => true), onAlarm: { addListener: vi.fn() } },
    runtime: { onInstalled: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() } },
    tabs: { create: vi.fn(async () => undefined) },
  });
  stored.cloudServer = cloud.url;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const JOB = { url: "https://jobs.example.test/acme/1", position: "Developer", company: "Acme" };
const signedIn = (userId: string) => {
  const session = cloud.signIn(userId);
  stored.cloudSession = session;
  stored.cloudAccount = { url: session.url, userId };
};

describe("the extension and Filler Cloud", () => {
  it("without an address: stores nothing and asks nothing", async () => {
    delete stored.cloudServer;
    const { reportApplied } = await import("@/features/cloud/usage");
    const { registerCloud } = await import("@/background/cloud");
    registerCloud();
    await reportApplied(JOB);
    listeners.forEach((l) => l({ cloudUsage: {} }, "local"));
    await new Promise((r) => setTimeout(r, 20));
    expect(stored).toEqual({});
    expect(chrome.alarms.create).not.toHaveBeenCalled();
    expect(cloud.calls).toEqual([]);
  });

  it("marking as applied is stored by the panel and sent by the service worker", async () => {
    signedIn("ann");
    const { reportApplied } = await import("@/features/cloud/usage");
    await reportApplied(JOB);
    expect(JSON.stringify(stored.cloudUsage)).toContain("Developer, Acme");
    expect(cloud.calls).toEqual([]);
    const { registerCloud } = await import("@/background/cloud");
    registerCloud();
    listeners.forEach((l) => l({ cloudUsage: {} }, "local"));
    await vi.waitFor(() => expect(cloud.of("ann")).toHaveLength(1));
    // Its own writes don't keep it awake.
    await new Promise((r) => setTimeout(r, 50));
    const settled = writes;
    await new Promise((r) => setTimeout(r, 50));
    expect(writes).toBe(settled);
  });

  it("marked, taken back and marked again counts once; taken back in time, not at all", async () => {
    signedIn("ann");
    const { reportApplied, reportNotApplied, usageQueue } = await import("@/features/cloud/usage");
    await reportApplied(JOB);
    await reportNotApplied(JOB.url);
    await usageQueue.flush();
    expect(cloud.counted).toEqual([]);
    await reportApplied(JOB);
    await usageQueue.flush();
    expect(cloud.of("ann")).toHaveLength(1);
  });

  it("marked in January, sent after an outage in February: reported as January's", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-31T23:58:00Z") });
    try {
      signedIn("ann");
      const { reportApplied, usageQueue } = await import("@/features/cloud/usage");
      cloud.before = () => Promise.reject(new TypeError("offline"));
      await reportApplied(JOB);
      await usageQueue.flush();
      cloud.before = () => undefined;
      vi.setSystemTime(new Date("2027-02-01T08:00:00Z"));
      vi.resetModules(); // Chrome was closed in between
      await (await import("@/features/cloud/usage")).usageQueue.flush();
      expect([...cloud.sentAt.values()]).toEqual(["2027-01-31T23:58:00.000Z"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("one from before the feature is not reported when it is marked again", async () => {
    signedIn("ann");
    const { reportApplied, usageQueue } = await import("@/features/cloud/usage");
    await reportApplied(JOB, "2026-01-01T00:00:00Z");
    expect((await usageQueue.status()).waiting).toBe(0);
  });

  it("signs in through the browser; signing out keeps the queue and whose it is", async () => {
    cloud.before = (call) => {
      if (call === "POST /v1/auth/device/start") return Response.json({ device_code: "d", user_code: "WXYZ-2345", verification_url_complete: `${cloud.url}/connect?code=WXYZ-2345`, interval: 3, expires_in: 600 });
      if (call === "POST /v1/auth/device/token") return Response.json({ status: "ok", token: cloud.signIn("ann").token, user: { id: "ann", email: "ann@example.test" } });
      return undefined;
    };
    const { signInToCloud, checkCloudLogin, cloudSession, signOutOfCloud, reportApplied, usageQueue } = await import("@/features/cloud/usage");
    await signInToCloud();
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: `${cloud.url}/connect?code=WXYZ-2345` });
    expect(await checkCloudLogin()).toBe(false);
    expect((await cloudSession())?.userId).toBe("ann");
    await signOutOfCloud();
    expect(await cloudSession()).toBeNull();
    await reportApplied(JOB);
    signedIn("ben");
    await usageQueue.flush();
    expect(cloud.counted).toEqual([]);
  });

  it("a session made on another server is not used", async () => {
    signedIn("ann");
    stored.cloudServer = "https://other.test";
    const { cloudSession } = await import("@/features/cloud/usage");
    expect(await cloudSession()).toBeNull();
  });

  it("the server set in Settings: only one that answers as Filler Cloud, and without a restart", async () => {
    delete stored.cloudServer;
    const { setCloudServer, cloudUrl, reportApplied, usageQueue } = await import("@/features/cloud/usage");
    const { registerCloud } = await import("@/background/cloud");
    registerCloud();
    cloud.before = (call) => (call === "GET /health" ? Response.json({ hello: "a hotel" }) : undefined);
    expect(await setCloudServer("http://cloud.example.test")).toBe("invalid");
    expect(await setCloudServer(cloud.url)).toBe("silent");
    expect(await cloudUrl()).toBeNull();
    cloud.before = (call) => (call === "GET /health" ? Response.json({ ok: true }) : undefined);
    // As people type it.
    expect(await setCloudServer(` ${cloud.url.replace("https://", "")}/ `)).toBeNull();
    expect(await cloudUrl()).toBe(cloud.url);
    signedIn("ann");
    await reportApplied(JOB);
    await vi.waitFor(() => expect(cloud.of("ann")).toHaveLength(1));
    expect(await setCloudServer("")).toBeNull();
    expect(await cloudUrl()).toBeNull();
    expect((await usageQueue.status()).waiting).toBe(0);
  });

  it("the built-in address needs nothing set, and a set one wins over it", async () => {
    const { cloudAddressFrom } = await import("@/features/cloud/address");
    expect(cloudAddressFrom(null, "https://built.in/")).toBe("https://built.in");
    expect(cloudAddressFrom("https://my.own", "https://built.in")).toBe("https://my.own");
    expect(cloudAddressFrom("", "")).toBeNull();
  });
});
