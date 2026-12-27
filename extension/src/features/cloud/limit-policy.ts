/**
 * Whether a plan's limit may keep an application from being sent.
 *
 * The product owner's decision (2026-12-27): no. Applications go on whatever happens: the plan used up, the server away,
 * nobody signed in. They are reported as soon as that is possible. What a plan costs is decided later; `true` turns the
 * stop on, for a used-up plan as well as for a server that can't say.
 */
export function limitHoldsBack(): boolean {
  return false;
}
