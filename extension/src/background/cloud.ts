import { CLOUD_KEYS, checkCloudLogin, cloudLogin, cloudUrl, usageQueue } from "@/features/cloud/usage";

/**
 * Service-worker side of Filler Cloud: sends the queue and waits for a sign-in to be allowed. Chrome may unload the
 * worker between any two steps, so what is due is read from storage each time and an alarm brings the worker back.
 */

const ALARM = "filler-cloud";
/** Chrome's shortest alarm. */
const SOON_MS = 30_000;

export function registerCloud(): void {
  chrome.runtime.onInstalled.addListener(tick);
  chrome.runtime.onStartup.addListener(tick);
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) tick();
  });
  // An application queued by a panel, a sign-in started or finished.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && CLOUD_KEYS.some((key) => key in changes)) tick();
  });
}

let running = false;
let again = false;

function tick(): void {
  if (running) {
    again = true;
    return;
  }
  running = true;
  void work()
    .catch((error: unknown) => console.warn("Filler Cloud:", error))
    .finally(() => {
      running = false;
      if (again) {
        again = false;
        tick();
      }
    });
}

async function work(): Promise<void> {
  // None yet, or taken out: a change of it in Settings comes back here.
  if (!(await cloudUrl())) return;
  // Set before anything slow: if Chrome stops the worker in the middle, this resumes it.
  await wakeIn(SOON_MS);
  while (await checkCloudLogin()) {
    const login = await cloudLogin();
    if (!login) break;
    await new Promise((resolve) => setTimeout(resolve, login.intervalMs));
  }
  await usageQueue.begin();
  await usageQueue.flush();
  const next = await usageQueue.nextAttempt();
  if (next === null) await chrome.alarms.clear(ALARM);
  else await wakeIn(Math.max(SOON_MS, next - Date.now()));
}

async function wakeIn(ms: number): Promise<void> {
  await chrome.alarms.create(ALARM, { when: Date.now() + ms });
}
