import type { Application, ApplicationMailTag } from "@/types/application";

/**
 * What became of the applications sent: when each was sent, confirmed by
 * email, rejected or answered with an invitation — and, from those, how many
 * are still "in play" (sent, neither rejected nor invited, nor left without an
 * answer for three weeks — by then nobody is going to answer, so it counts as
 * stale instead) on each day.
 *
 * Dates come from the correspondence the FillerAgent app matched to the
 * application (a reply's tag and time). A status the user set by hand with no
 * tagged email to date it ("rejected" in the list) counts from the record's
 * `updatedAt` — the best stand-in there is.
 */

export interface ApplicationOutcome {
  id: string;
  sentAt: number;
  confirmedAt: number | null;
  rejectedAt: number | null;
  invitedAt: number | null;
}

export interface OutcomePoint {
  /** `YYYY-MM-DD`, local calendar day. */
  date: string;
  sent: number;
  confirmed: number;
  rejected: number;
  invited: number;
  /** Sent through this day, neither rejected nor invited by its end, and not stale. */
  pending: number;
  /** Sent 21+ days before this day with neither a rejection nor an invitation by its end. */
  stale: number;
  /** Of `pending`: no confirmation email either. */
  pendingUnconfirmed: number;
}

export interface WaitBucket {
  id: string;
  /** Inclusive lower / exclusive upper bound, in whole days waited. */
  minDays: number;
  maxDays: number | null;
  confirmed: number;
  unconfirmed: number;
}

export interface OutcomeStats {
  outcomes: ApplicationOutcome[];
  series: OutcomePoint[];
  /** The applications still in play today, by how long they've waited since they were sent. */
  waiting: WaitBucket[];
  /** Unanswered for 21+ days now: out of `waiting` and of the in-play line. */
  stale: number;
  /** Median whole days from sending to a rejection / an invitation, null with none yet. */
  medianDaysToRejection: number | null;
  medianDaysToInvitation: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days without an answer after which an application no longer counts as in play. */
export const STALE_AFTER_DAYS = 21;

const BUCKETS: { id: string; minDays: number; maxDays: number | null }[] = [
  { id: "0-1", minDays: 0, maxDays: 2 },
  { id: "2-3", minDays: 2, maxDays: 4 },
  { id: "4-7", minDays: 4, maxDays: 8 },
  { id: "8-14", minDays: 8, maxDays: 15 },
  { id: "15-21", minDays: 15, maxDays: STALE_AFTER_DAYS + 1 },
];

function time(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

function firstTagged(app: Application, tag: ApplicationMailTag): number | null {
  let first: number | null = null;
  for (const mail of app.correspondence ?? []) {
    if (mail.direction !== "in" || mail.tag !== tag) continue;
    const at = time(mail.at);
    if (at !== null && (first === null || at < first)) first = at;
  }
  return first;
}

/** Null for an application that was never sent (a draft nobody answered). */
export function applicationOutcome(app: Application): ApplicationOutcome | null {
  const mails = app.correspondence ?? [];
  const answered = mails.some((m) => m.direction === "in" && m.tag);
  if (app.status === "draft" && !app.timing && !answered) return null;

  // Never later than the first email about it, whatever the records say.
  const candidates = [time(app.timing?.submittedAt) ?? time(app.createdAt), ...mails.map((m) => time(m.at))].filter(
    (t): t is number => t !== null,
  );
  if (candidates.length === 0) return null;
  const sentAt = Math.min(...candidates);
  const fallback = time(app.updatedAt) ?? sentAt;
  const atOrAfterSent = (t: number | null) => (t === null ? null : Math.max(t, sentAt));

  let rejectedAt = firstTagged(app, "rejection");
  let invitedAt = firstTagged(app, "interview");
  if (rejectedAt === null && app.status === "rejected") rejectedAt = fallback;
  if (invitedAt === null && (app.status === "interview" || app.status === "offer")) invitedAt = fallback;
  // The status is the last word: an invitation the user later marked rejected ends there (and vice versa).
  if (app.status === "rejected" && invitedAt !== null && rejectedAt !== null && invitedAt > rejectedAt) invitedAt = null;
  if ((app.status === "interview" || app.status === "offer") && rejectedAt !== null && invitedAt !== null && rejectedAt > invitedAt) {
    rejectedAt = null;
  }

  return {
    id: app.id,
    sentAt,
    confirmedAt: atOrAfterSent(firstTagged(app, "confirmation")),
    rejectedAt: atOrAfterSent(rejectedAt),
    invitedAt: atOrAfterSent(invitedAt),
  };
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function eachDay(first: string, last: string): string[] {
  const days: string[] = [];
  const cursor = new Date(`${first}T00:00:00`);
  const end = new Date(`${last}T00:00:00`).getTime();
  while (cursor.getTime() <= end) {
    days.push(localDay(cursor.getTime()));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + days);
  return localDay(d.getTime());
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Whole days between two instants, counted in calendar days (sent yesterday evening = 1 day). */
function daysBetween(from: number, to: number): number {
  const a = new Date(`${localDay(from)}T00:00:00`).getTime();
  const b = new Date(`${localDay(to)}T00:00:00`).getTime();
  return Math.max(0, Math.round((b - a) / DAY_MS));
}

/** Pure; `now` is injectable for tests. */
export function computeOutcomeStats(applications: Application[], now: number = Date.now()): OutcomeStats {
  const outcomes = applications.map(applicationOutcome).filter((o): o is ApplicationOutcome => o !== null);
  const waiting = BUCKETS.map((b) => ({ ...b, confirmed: 0, unconfirmed: 0 }));
  if (outcomes.length === 0) {
    return { outcomes, series: [], waiting, stale: 0, medianDaysToRejection: null, medianDaysToInvitation: null };
  }

  const dayOf = (t: number | null) => (t === null ? null : localDay(t));
  const rows = outcomes.map((o) => ({
    sent: localDay(o.sentAt),
    stale: addDays(localDay(o.sentAt), STALE_AFTER_DAYS),
    confirmed: dayOf(o.confirmedAt),
    rejected: dayOf(o.rejectedAt),
    invited: dayOf(o.invitedAt),
  }));
  const today = localDay(now);
  const firstDay = rows.reduce((min, r) => (r.sent < min ? r.sent : min), rows[0].sent);
  const lastDay = rows.reduce((max, r) => [r.sent, r.confirmed, r.rejected, r.invited].reduce<string>((m, d) => (d && d > m ? d : m), max), today);

  const series: OutcomePoint[] = eachDay(firstDay, lastDay).map((date) => {
    const by = (d: string | null) => d !== null && d <= date;
    const point: OutcomePoint = { date, sent: 0, confirmed: 0, rejected: 0, invited: 0, pending: 0, pendingUnconfirmed: 0, stale: 0 };
    for (const r of rows) {
      if (!by(r.sent)) continue;
      point.sent++;
      const confirmed = by(r.confirmed);
      const rejected = by(r.rejected);
      const invited = by(r.invited);
      if (confirmed) point.confirmed++;
      if (rejected) point.rejected++;
      if (invited) point.invited++;
      if (!rejected && !invited && by(r.stale)) point.stale++;
      else if (!rejected && !invited) {
        point.pending++;
        if (!confirmed) point.pendingUnconfirmed++;
      }
    }
    return point;
  });

  let stale = 0;
  for (const o of outcomes) {
    if (o.rejectedAt !== null || o.invitedAt !== null) continue;
    const days = daysBetween(o.sentAt, now);
    if (days >= STALE_AFTER_DAYS) {
      stale++;
      continue;
    }
    const bucket = waiting.find((b) => days >= b.minDays && (b.maxDays === null || days < b.maxDays))!;
    if (o.confirmedAt !== null) bucket.confirmed++;
    else bucket.unconfirmed++;
  }

  return {
    outcomes,
    series,
    waiting,
    stale,
    medianDaysToRejection: median(outcomes.filter((o) => o.rejectedAt !== null).map((o) => daysBetween(o.sentAt, o.rejectedAt!))),
    medianDaysToInvitation: median(outcomes.filter((o) => o.invitedAt !== null).map((o) => daysBetween(o.sentAt, o.invitedAt!))),
  };
}
