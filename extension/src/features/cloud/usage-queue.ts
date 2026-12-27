import { cloudCall, type CloudAnswer, type CloudSession } from "./client";
import { limitHoldsBack } from "./limit-policy";
import { usageIdForUrl } from "./usage-id";

/**
 * Tells Filler Cloud which applications went out. The app's own record is the truth; this is the list of what the server
 * hasn't confirmed yet. An application is written to it before anything goes over the network and leaves it only once the
 * server says it is counted. Its id comes from the posting (`usage-id.ts`), so sending it twice is harmless.
 *
 * Shared: the extension keeps the state in `chrome.storage.local` (`usage.ts`), FillerAgent in a file (`src/cloud/usage.ts`).
 */

export interface UsageEntry {
  id: string;
  /** The account it belongs to; null = made before anybody ever signed in here, taken over by the first who does. */
  owner: string | null;
  /** When it went out, not when it was queued: the server puts it into that month. */
  at: string;
  /** "Position, Company" for the person's eyes. Never sent. */
  label: string;
  /** The place kept for it on the server before it was sent, if any. */
  hold?: string;
  /** Not before then: the plan is used up, or it was refused. */
  nextAt?: number;
  /** How often sending it ended without an answer; those go last, so one the server chokes on can't block the rest. */
  tries?: number;
  /** The server's "no". Kept to be seen, and tried a few more times: either side may have been at fault and updated since. */
  refused?: { status: number; code: string; message: string; at: string; times: number };
}

export interface UsageState {
  /** Since when applications are reported; older ones never are. */
  since: string;
  entries: Record<string, UsageEntry>;
  /** What the server has confirmed, newest last. */
  counted: string[];
  /** Attempts in a row without an answer, and when the next one is due. */
  failures: number;
  nextAt: number;
}

export interface UsageStore {
  read(): Promise<UsageState>;
  /** Read, change, write as one step; resolves once it is stored. */
  update<T>(change: (state: UsageState) => T): Promise<T>;
}

export interface UsageDeps {
  /** The server, or null: then nothing here does anything. */
  address(): string | null | Promise<string | null>;
  /** The signed-in account on that server. */
  session(): Promise<CloudSession | null>;
  /** The account signed in now, or else the last one that was. */
  account(): Promise<string | null>;
  /** The server no longer takes this session. */
  sessionEnded(session: CloudSession): Promise<void>;
  store: UsageStore;
  log(level: "info" | "warn", message: string): void;
}

export const emptyUsageState = (): UsageState => ({ since: new Date().toISOString(), entries: {}, counted: [], failures: 0, nextAt: 0 });

/** The place kept for an application about to be sent, and whose it is. */
export interface UsageHold {
  id: string;
  owner: string;
}

const HOLD_TIMEOUT_MS = 3_000;
const FIRST_PAUSE_MS = 30_000;
const LONGEST_PAUSE_MS = 60 * 60_000;
const LIMIT_PAUSE_MS = 6 * 60 * 60_000;
/** A refused one goes again after 1, 2, 4 and 8 days, and then never. */
const REFUSED_PAUSE_MS = 24 * 60 * 60_000;
const REFUSED_TIMES = 5;
const KEEP_COUNTED = 5_000;

const keyOf = (owner: string | null, id: string) => `${owner ?? ""}/${id}`;

/** Doubles up to an hour; the random half keeps everybody's apps from coming back in the same second. */
export function pauseMs(failures: number, retryAfter = 0, random = Math.random()): number {
  const full = Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** Math.min(failures - 1, 20));
  return Math.max(full * (0.5 + random / 2), retryAfter * (1 + random / 10));
}

type Outcome = "counted" | "limit" | "signed-out" | { refused: Extract<CloudAnswer, { kind: "refused" }> } | { later: Extract<CloudAnswer, { kind: "unreachable" }> };

export class UsageQueue {
  private running: Promise<void> | null = null;

  constructor(private readonly deps: UsageDeps) {}

  /** From now on applications are reported (`since`). Changes nothing when that was so already. */
  async begin(): Promise<void> {
    if (await this.deps.address()) await this.deps.store.update(() => undefined);
  }

  /** An application went out. Safe to call again for the same one; one from before `begin` is left out. */
  async record(application: { url: string; at: string; label: string; hold?: UsageHold }): Promise<void> {
    if (!(await this.deps.address())) return;
    const id = await usageIdForUrl(application.url);
    const owner = application.hold?.owner ?? (await this.deps.account());
    const key = keyOf(owner, id);
    await this.deps.store.update((s) => {
      if (application.at < s.since || s.entries[key] || s.counted.includes(key)) return;
      s.entries[key] = { id, owner, at: application.at, label: application.label, ...(application.hold ? { hold: application.hold.id } : {}) };
    });
  }

  /** It didn't go out after all. True when the server hadn't been told; there is no taking back what it has counted. */
  async withdraw(url: string): Promise<boolean> {
    if (!(await this.deps.address())) return true;
    const key = keyOf(await this.deps.account(), await usageIdForUrl(url));
    const told = await this.deps.store.update((s) => {
      delete s.entries[key];
      return s.counted.includes(key);
    });
    if (told) this.deps.log("warn", "An application marked as not sent stays counted: Filler Cloud has no way to take one back.");
    return !told;
  }

  /**
   * Keeps a place for an application about to be sent. `limit`: don't send it, which only happens if
   * `limit-policy.ts` lets a limit do that. Never throws, and never waits long.
   */
  async hold(url: string): Promise<{ hold?: UsageHold; limit?: true }> {
    const base = await this.deps.address();
    if (!base) return {};
    const unchecked = (hold?: UsageHold) => (limitHoldsBack() ? { limit: true as const } : { ...(hold ? { hold } : {}) });
    const session = await this.deps.session();
    if (!session || (await this.deps.store.read()).nextAt > Date.now()) return unchecked();
    const place = (id: string) => cloudCall(base, "POST", "/v1/usage/holds", { session, timeoutMs: HOLD_TIMEOUT_MS, body: { id, meter: "applications", quantity: 1 } });
    let id = await usageIdForUrl(url);
    let r = await place(id);
    if (r.kind === "refused" && r.status === 409) {
      // An earlier attempt's hold with this id is over, and the server takes an id only once: keep the place under another.
      id = crypto.randomUUID();
      r = await place(id);
    }
    const hold = { id, owner: session.userId };
    if (r.kind === "ok") return { hold };
    if (r.kind === "unreachable") {
      await this.failed(r);
      // It may have arrived all the same.
      return unchecked(hold);
    }
    if (r.status === 402) return unchecked();
    if (r.status === 401 || r.status === 421) await this.deps.sessionEnded(session);
    else this.deps.log("warn", `Filler Cloud didn't keep a place for an application: ${r.status} ${r.code} ${r.message}`);
    return unchecked();
  }

  /** The application wasn't sent. One try: a hold nobody settles ends by itself within the hour, uncounted. */
  async release(hold: UsageHold): Promise<void> {
    const base = await this.deps.address();
    const session = await this.deps.session();
    if (base && session?.userId === hold.owner) await cloudCall(base, "DELETE", `/v1/usage/holds/${hold.id}`, { session });
  }

  /** When there is something to send: the time of the next attempt (past = now). Null: nothing to do. */
  async nextAttempt(): Promise<number | null> {
    const session = (await this.deps.address()) ? await this.deps.session() : null;
    if (!session) return null;
    const state = await this.deps.store.read();
    const due = mine(state, session).map((e) => Math.max(state.nextAt, e.nextAt ?? 0));
    return due.length ? Math.min(...due) : null;
  }

  /** After signing in: whatever waited goes now. */
  async retryNow(): Promise<void> {
    await this.deps.store.update((s) => {
      s.failures = 0;
      s.nextAt = 0;
      for (const e of Object.values(s.entries)) if (!e.refused) delete e.nextAt;
    });
  }

  /** What waits for the signed-in (or last) account, and what was refused. */
  async status(): Promise<{ waiting: number; refused: UsageEntry[] }> {
    const owner = await this.deps.account();
    const own = Object.values((await this.deps.store.read()).entries).filter((e) => e.owner === owner || e.owner === null);
    return { waiting: own.filter((e) => !e.refused).length, refused: own.filter((e) => e.refused) };
  }

  /** Sends what is due, one after another. Calls while it runs share the run. */
  flush(): Promise<void> {
    this.running ??= this.send().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async send(): Promise<void> {
    for (;;) {
      const base = await this.deps.address();
      // Read anew for every entry: the person may sign out, or somebody else in, while this goes on.
      const session = base ? await this.deps.session() : null;
      if (!base || !session) return;
      const state = await this.deps.store.read();
      if (state.nextAt > Date.now()) return;
      const next = mine(state, session)
        .filter((e) => (e.nextAt ?? 0) <= Date.now())
        .sort((a, b) => (a.tries ?? 0) - (b.tries ?? 0) || a.at.localeCompare(b.at))[0];
      if (!next) return;
      const key = keyOf(session.userId, next.id);
      if (next.owner === null) {
        // Settled before it is sent: if the answer gets lost and somebody else signs in, it must not become theirs.
        await this.deps.store.update((s) => {
          delete s.entries[keyOf(null, next.id)];
          if (!s.counted.includes(key)) s.entries[key] ??= { ...next, owner: session.userId };
        });
        continue;
      }
      const outcome = await this.report(base, session, next);
      if (outcome === "signed-out") {
        await this.deps.sessionEnded(session);
        this.deps.log("warn", "Filler Cloud ended this sign-in. Applications go on and are reported after signing in again.");
        return;
      }
      if (typeof outcome === "object" && "later" in outcome) {
        await this.failed(outcome.later, key);
        return;
      }
      await this.deps.store.update((s) => {
        s.failures = 0;
        s.nextAt = 0;
        const e = s.entries[key];
        if (outcome === "counted") {
          delete s.entries[key];
          s.counted = [...s.counted.filter((k) => k !== key), key].slice(-KEEP_COUNTED);
        } else if (e && outcome === "limit") {
          delete e.refused;
          e.nextAt = Date.now() + LIMIT_PAUSE_MS * (0.5 + Math.random() / 2);
        } else if (e && typeof outcome === "object") {
          const { status, code, message } = outcome.refused;
          const times = (e.refused?.times ?? 0) + 1;
          e.refused = { status, code, message, at: new Date().toISOString(), times };
          e.nextAt = Date.now() + REFUSED_PAUSE_MS * 2 ** (times - 1);
        }
      });
      if (typeof outcome === "object") {
        const { status, code, message } = outcome.refused;
        this.deps.log("warn", `Filler Cloud refused to count "${next.label}": ${status} ${code} ${message}`);
      }
    }
  }

  private async report(base: string, session: CloudSession, e: UsageEntry): Promise<Outcome> {
    const time = Date.parse(e.at);
    // Better counted without its time than refused for it.
    const sent = Number.isNaN(time) ? {} : { sent_at: new Date(time).toISOString() };
    if (e.hold === e.id) {
      const outcome = outcomeOf(await cloudCall(base, "POST", `/v1/usage/holds/${e.hold}/commit`, { session, body: sent }), e.id);
      // Never arrived, already released, or cleared away: then it is counted without a hold. An expired one still counts.
      if (typeof outcome === "string" || "later" in outcome || (outcome.refused.status !== 404 && outcome.refused.status !== 409)) return outcome;
    } else if (e.hold) {
      // It only kept the place; free it, or the count below may find no room.
      const freed = await cloudCall(base, "DELETE", `/v1/usage/holds/${e.hold}`, { session });
      if (freed.kind === "unreachable") return { later: freed };
    }
    return outcomeOf(await cloudCall(base, "POST", "/v1/usage/events", { session, body: { id: e.id, meter: "applications", quantity: 1, ...sent } }), e.id);
  }

  private async failed(answer: Extract<CloudAnswer, { kind: "unreachable" }>, key?: string): Promise<void> {
    await this.deps.store.update((s) => {
      s.failures += 1;
      s.nextAt = Date.now() + pauseMs(s.failures, answer.retryAfterMs);
      const e = key ? s.entries[key] : undefined;
      if (e) e.tries = (e.tries ?? 0) + 1;
    });
  }
}

function mine(state: UsageState, session: CloudSession): UsageEntry[] {
  return Object.values(state.entries).filter((e) => (e.refused?.times ?? 0) < REFUSED_TIMES && (e.owner === null || e.owner === session.userId));
}

function outcomeOf(r: CloudAnswer, id: string): Outcome {
  if (r.kind === "unreachable") return { later: r };
  if (r.kind === "ok") return r.body.id === id ? "counted" : { later: { kind: "unreachable", reason: "not an answer of Filler Cloud" } };
  if (r.status === 401 || r.status === 421) return "signed-out";
  if (r.status === 402) return "limit";
  return { refused: r };
}
