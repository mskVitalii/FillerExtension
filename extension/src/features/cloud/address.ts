import { cloudAddress, cloudCall } from "./client";

/**
 * Where Filler Cloud is, for the extension and FillerAgent alike. The person never has to know: once this is filled in,
 * both apps have it. Settings → Filler account → Server overrides it (a server of one's own, a test).
 *
 * EMPTY UNTIL THE SERVER RUNS. The only place to write its address.
 */
export const BUILT_IN_ADDRESS = "";

/** What the person set wins; an address that isn't safe to use counts as none. */
export const cloudAddressFrom = (set: string | undefined | null, builtIn: string = BUILT_IN_ADDRESS): string | null => cloudAddress(set?.trim() || builtIn);

export type AddressProblem = "invalid" | "silent";

/** An address typed in: usable only if Filler Cloud answers there. Empty: back to the built-in one. */
export async function checkCloudAddress(typed: string): Promise<{ url: string } | { problem: AddressProblem }> {
  const text = typed.trim();
  if (!text) return { url: "" };
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(text);
  const url = cloudAddress(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `${local ? "http" : "https"}://${text}`);
  if (!url) return { problem: "invalid" };
  const answer = await cloudCall(url, "GET", "/health");
  return answer.kind === "ok" && answer.body.ok === true ? { url } : { problem: "silent" };
}
