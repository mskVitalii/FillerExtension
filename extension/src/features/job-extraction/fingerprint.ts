import type { Job } from "@/types/job";

/**
 * FNV-1a over the parts of a posting its AI analysis depends on (position, company, description):
 * a saved analysis counts only while this stays the same. Pure — the desktop agent uses it too.
 */
export function jobFingerprint(job: Pick<Job, "position" | "company" | "description">): string {
  const text = `${job.position}\u0000${job.company}\u0000${job.description}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}:${text.length}`;
}
