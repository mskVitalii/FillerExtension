import { normalizeUrl } from "@/features/applications/posting-key";

/**
 * The id one application has on Filler Cloud, made from the posting's address alone. The extension and FillerAgent both
 * know an application by its posting, so both arrive at the same id without asking each other, online or not, and the
 * server counts an id once per account. The same goes for a repeat after a crash or a lost answer.
 */
export async function usageIdForUrl(url: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`filler:application:${normalizeUrl(url)}`));
  const b = new Uint8Array(digest).slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x80; // version 8: "made by a rule of our own"
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
