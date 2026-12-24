/**
 * What a plan's limit means while Filler Cloud can't say whether there is room: no answer, or nobody signed in.
 *
 * NOT DECIDED BY THE PRODUCT'S OWNER YET. This is the mildest choice: go on without a limit and report later. The others
 * are to go on up to the last known remainder, and to stop. Either would be written here and nowhere else: `false` holds
 * an application back like a used-up plan does.
 */
export function mayApplyUnchecked(): boolean {
  return true;
}
