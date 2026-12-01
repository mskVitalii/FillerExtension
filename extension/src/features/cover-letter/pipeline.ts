import type { Job } from "@/types/job";
import { analyzeJob } from "@/features/openai/job-analysis";
import { getCachedAnalysis, saveAnalysis } from "@/features/job-extraction/analysis-cache";
import { generateCoverLetter } from "@/features/openai/cover-letter";
import { polishCoverLetter } from "@/features/openai/polish-cover-letter";
import { getApplicantContext } from "@/features/profile/context";
import { detectSlop, type SlopFinding } from "./slop-detector";

export interface CoverLetterPipelineResult {
  content: string;
  /** Patterns found in the first draft, per the `no-ai-slop` rule set — empty when it was clean. */
  slopFindings: SlopFinding[];
  /** True when the editor pass ran and changed the draft to fix `slopFindings`. */
  cleaned: boolean;
}

/**
 * Full pipeline (spec section 15): Job extraction → Structured Job →
 * Job analysis → Cover Letter generation → AI-slop validation. The last
 * step ports the `no-ai-slop` skill's detection rules: a generic,
 * AI-sounding letter defeats the "tailored to this job" goal just as
 * badly as a fabricated fact would, so a single editor pass runs only
 * when the draft actually trips one of those patterns.
 */
export async function runCoverLetterPipeline(
  job: Job,
  postingLanguage?: string,
  onDelta?: (delta: string) => void,
): Promise<CoverLetterPipelineResult> {
  const context = await getApplicantContext();

  // The same posting analysed before (a letter written again, a run that goes again): reused.
  let analysis = await getCachedAnalysis(job);
  if (!analysis) {
    analysis = await analyzeJob(job);
    void saveAnalysis(job, analysis);
  }

  const draft = await generateCoverLetter(
    {
      profile: context.profile,
      cvText: context.cvText,
      personalLegend: context.personalLegend,
      generationRules: context.generationRules,
      job,
      analysis,
      postingLanguage,
    },
    onDelta,
  );

  const slopFindings = detectSlop(draft);
  if (slopFindings.length === 0) {
    return { content: draft, slopFindings, cleaned: false };
  }

  const polished = await polishCoverLetter(draft, slopFindings, context.generationRules);
  return { content: polished, slopFindings, cleaned: true };
}
