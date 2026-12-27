/**
 * Whether running out of applications may keep one from being sent.
 *
 * The product owner's decision (2026-12-27): no. Applications go on whatever happens: none left, the server away,
 * nobody signed in. They are reported at once, or as soon as that is possible, and the server counts them past the
 * allowance too. `true` turns the stop on, for an account with none left as well as for a server that can't say.
 */
export function limitHoldsBack(): boolean {
  return false;
}
