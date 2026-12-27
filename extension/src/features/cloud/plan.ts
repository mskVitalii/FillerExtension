import { cloudCall, type CloudAnswer, type CloudSession } from "./client";
import type { UsageQueue } from "./usage-queue";

/** What the account may use (FillerCloud `docs/contract.md`, 3), and switching to one's own key and Drive. Shared with FillerAgent. */

export interface CloudPlan {
  /** On one's own key and Drive. */
  own: boolean;
  /** Applications left; null = as many as one likes. */
  remaining: number | null;
  /** Bought ones among them. On one's own key they are kept and not used. */
  bought: number;
  /** False on a plan that was given: the server refuses to leave it. */
  canSwitch: boolean;
}

/** `silent`: no answer now. `refused`: the server's own "no", in its words. */
export type PlanAnswer = { plan: CloudPlan } | { problem: "signed-out" | "silent" } | { problem: "refused"; message: string };

const OWN = "own";
const PAID = "free";

function planOf(r: CloudAnswer): PlanAnswer {
  if (r.kind === "unreachable") return { problem: "silent" };
  if (r.kind === "refused") return r.status === 401 || r.status === 421 ? { problem: "signed-out" } : { problem: "refused", message: r.message || r.code };
  const { plan, byo, meters } = r.body as { plan?: string; byo?: boolean; meters?: Record<string, { remaining: number | null; extra?: number } | undefined> };
  const applications = meters?.applications;
  if (!applications) return { problem: "silent" };
  return { plan: { own: byo === true, remaining: applications.remaining, bought: applications.extra ?? 0, canSwitch: plan === OWN || plan === PAID } };
}

export const cloudPlan = async (session: CloudSession): Promise<PlanAnswer> => planOf(await cloudCall(session.url, "GET", "/v1/entitlements", { session }));

/** What was sent until now is reported first: the server counts a report on the plan that holds when it arrives. */
export async function switchCloudPlan(queue: UsageQueue, session: CloudSession, own: boolean): Promise<PlanAnswer> {
  await queue.retryNow();
  await queue.flush();
  return planOf(await cloudCall(session.url, "PUT", "/v1/plan", { session, body: { plan: own ? OWN : PAID } }));
}
