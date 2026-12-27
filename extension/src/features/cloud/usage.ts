import { BUILT_IN_ADDRESS, checkCloudAddress, cloudAddressFrom, type AddressProblem } from "./address";
import { cloudCall, pollDeviceLogin, startDeviceLogin, type CloudSession, type DeviceLogin } from "./client";
import { cloudPlan, switchCloudPlan, type PlanAnswer } from "./plan";
import { UsageQueue, emptyUsageState, type UsageState, type UsageStore } from "./usage-queue";

/**
 * The extension's side of Filler Cloud: signing in, and reporting what was marked as applied. Panels only write to the
 * queue; the service worker alone sends it (`background/cloud.ts`). Extension-only: FillerAgent has `src/cloud/`.
 */

/** The address set in Settings; not there: the built-in one. */
const SERVER_KEY = "cloudServer";
const SESSION_KEY = "cloudSession";
/** `{ url, userId }` of the last account signed in: what is applied to while signed out is still theirs. */
const ACCOUNT_KEY = "cloudAccount";
const LOGIN_KEY = "cloudLogin";
const USAGE_KEY = "cloudUsage";
/** A change to any of these can mean there is something to do. */
export const CLOUD_KEYS = [SERVER_KEY, SESSION_KEY, LOGIN_KEY, USAGE_KEY];

async function get<T>(key: string): Promise<T | null> {
  return ((await chrome.storage.local.get(key))[key] as T | undefined) ?? null;
}

/** Null: there is no server, and nothing is stored or sent. */
export const cloudUrl = async (): Promise<string | null> => cloudAddressFrom(await get<string>(SERVER_KEY));

export const cloudServer = async (): Promise<{ set: string; builtIn: string }> => ({ set: (await get<string>(SERVER_KEY)) ?? "", builtIn: BUILT_IN_ADDRESS });

/** Null: saved. A sign-in belongs to its server, so another one asks for a new one; going back finds the old one again. */
export async function setCloudServer(typed: string): Promise<AddressProblem | null> {
  const checked = await checkCloudAddress(typed);
  if ("problem" in checked) return checked.problem;
  if (checked.url) await chrome.storage.local.set({ [SERVER_KEY]: checked.url });
  else await chrome.storage.local.remove(SERVER_KEY);
  return null;
}

/** Of this server only: a token must not go to another one. */
async function ofThisServer<T extends { url: string }>(key: string): Promise<T | null> {
  const value = await get<T>(key);
  return value && value.url === (await cloudUrl()) ? value : null;
}

export const cloudSession = (): Promise<CloudSession | null> => ofThisServer<CloudSession>(SESSION_KEY);
export const cloudLogin = (): Promise<DeviceLogin | null> => ofThisServer<DeviceLogin>(LOGIN_KEY);

let chain: Promise<unknown> = Promise.resolve();

/** One at a time over all panels and the service worker. */
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request("filler-cloud-usage", work) as Promise<T>;
  const run = chain.then(work, work);
  chain = run.catch(() => undefined);
  return run;
}

const store: UsageStore = {
  read: async () => (await get<UsageState>(USAGE_KEY)) ?? emptyUsageState(),
  update: (change) =>
    exclusive(async () => {
      const before = await get<UsageState>(USAGE_KEY);
      const state = structuredClone(before) ?? emptyUsageState();
      const result = change(state);
      // Every write wakes the service worker: only when something changed, or it would keep waking itself.
      if (JSON.stringify(state) !== JSON.stringify(before)) await chrome.storage.local.set({ [USAGE_KEY]: state });
      return result;
    }),
};

async function forget(session: CloudSession): Promise<void> {
  // Only the one that ended: the person may have signed in again meanwhile.
  if ((await cloudSession())?.token === session.token) await chrome.storage.local.remove(SESSION_KEY);
}

export const usageQueue = new UsageQueue({
  address: cloudUrl,
  session: cloudSession,
  account: async () => (await ofThisServer<{ url: string; userId: string }>(ACCOUNT_KEY))?.userId ?? null,
  sessionEnded: forget,
  store,
  log: (level, message) => (level === "warn" ? console.warn(message) : console.info(message)),
});

/**
 * The person marked a posting as applied: the only sign the extension has that an application went out. Written before
 * the record goes to Drive, so neither a dead network nor a closed panel loses it. `firstApplied`: when the record was
 * first marked, if it was before (here or by the agent).
 */
export async function reportApplied(application: { url: string; position: string; company: string }, firstApplied?: string): Promise<void> {
  if (!application.url) return;
  // The queue does nothing without a server.
  await usageQueue
    .begin()
    .then(() => usageQueue.record({ url: application.url, at: firstApplied ?? new Date().toISOString(), label: [application.position, application.company].filter(Boolean).join(", ") }))
    // Reporting must never stand between the person and their list.
    .catch((error: unknown) => console.warn("Filler Cloud: the application wasn't queued", error));
}

/** The mark was taken back. */
export async function reportNotApplied(url: string): Promise<void> {
  if (url) await usageQueue.withdraw(url).catch((error: unknown) => console.warn("Filler Cloud:", error));
}

async function askPlan(ask: (session: CloudSession) => Promise<PlanAnswer>): Promise<PlanAnswer> {
  const session = await cloudSession();
  if (!session) return { problem: "signed-out" };
  const answer = await ask(session);
  if ("problem" in answer && answer.problem === "signed-out") await forget(session);
  return answer;
}

export const currentPlan = (): Promise<PlanAnswer> => askPlan(cloudPlan);

/** To one's own key and Drive, or back. */
export const switchPlan = (own: boolean): Promise<PlanAnswer> => askPlan((session) => switchCloudPlan(usageQueue, session, own));

/** Opens the page where the person allows this browser. The service worker waits for the answer. */
export async function signInToCloud(): Promise<void> {
  const base = await cloudUrl();
  if (!base) return;
  const login = await startDeviceLogin(base, "extension", `Chrome, ${navigator.platform}`);
  await chrome.storage.local.set({ [LOGIN_KEY]: login });
  await chrome.tabs.create({ url: login.verifyUrl });
}

/** Asks once whether the person has allowed it. True while the answer is still open. */
export async function checkCloudLogin(): Promise<boolean> {
  const login = await cloudLogin();
  if (!login) return false;
  const answer = await pollDeviceLogin(login);
  if (answer.state === "waiting") return true;
  if (answer.state === "ok") {
    const { url, userId } = answer.session;
    await chrome.storage.local.set({ [SESSION_KEY]: answer.session, [ACCOUNT_KEY]: { url, userId } });
    await usageQueue.retryNow();
  }
  if ((await cloudLogin())?.deviceCode === login.deviceCode) await chrome.storage.local.remove(LOGIN_KEY);
  return false;
}

export async function signOutOfCloud(): Promise<void> {
  const session = await cloudSession();
  if (!session) return;
  await forget(session);
  await cloudCall(session.url, "POST", "/v1/auth/logout", { session });
}
