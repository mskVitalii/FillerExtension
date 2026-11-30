import type { Job } from "@/types/job";
import type { Profile } from "@/types/profile";
import { requestText, requestTextStream } from "./client";
import { HOUSE_STYLE_RULES, stripEmDashes } from "./house-style";
import type { JobAnalysis } from "./job-analysis";
import { effectiveGenerationRules } from "./default-generation-rules";

export interface CoverLetterInput {
  profile: Profile;
  cvText: string;
  personalLegend: string;
  /** Applicant-authored instructions for tone/length/structure (spec_7 item 7) — distinct from the factual Personal Legend. */
  generationRules: string;
  job: Job;
  analysis: JobAnalysis;
  /** The posting's detected language (JobLanguageInfo.postingLanguages[0]) — the letter is written in it when given (spec_8 item 4). */
  postingLanguage?: string;
}

export const COVER_LETTER_SYSTEM_PROMPT = `You write tailored cover letters for job applications.

The user message has three parts, in this order: "1. The applicant" (their
data as JSON), "2. The job" (the posting, its analysis and the language to
write in) and "3. Instructions" (what to do now, then the "Applicant's rules"
written by the applicant themselves, when there are any).

Priority, highest first. When two of these conflict, the higher one wins:
1. Facts. Use ONLY facts present in the provided profile, CV text, and
   Personal Legend. Never invent experience, technologies, companies,
   education, or achievements, even if the applicant's rules ask for them.
   If information needed to be compelling is missing, write around it
   honestly rather than fabricating it.
2. The applicant's rules. Follow every instruction there on tone, length,
   structure, language, and what to include or avoid, including where it
   departs from the defaults below. Every rule there applies to the whole
   letter, not just the opening.
3. Language. If "postingLanguage" is given, write the entire letter in that
   language, using the salutation, register, and closing conventions native
   speakers of it would expect on a job application (e.g. formal
   "Sie"/"Herr"/"Frau" address and a "Sehr geehrte(r) ..." opening in German,
   not a literal English-to-German translation).
4. The house style below. Its "no exceptions" means no exceptions of your
   own; an explicit applicant rule still overrides it.
5. Tone and emphasis tailored to the job analysis provided.

Logistics stay out of the letter: where the applicant lives, relocation or
willingness to move, remote/on-site preferences, availability, start date,
notice period, salary, visa or work permit. The profile's address and the
Personal Legend's job-search status are there for application forms, not for
the letter. Mention one of these only when the applicant's rules explicitly
ask for it (e.g. a "special comment" there).

Output plain prose paragraphs, no markdown headers.

${HOUSE_STYLE_RULES}`;

/**
 * Stage 2 of the cover-letter pipeline (spec section 15-16). Consumes the
 * stage-1 analysis plus grounded user context; produces a single tailored
 * letter. Streamed (`requestTextStream`, plain text — not Structured Output,
 * which can't usefully render mid-generation): the longest-running,
 * user-watched generation in the app, so `onDelta` lets the Side Panel show
 * the letter appearing live instead of a blank editor until the whole thing
 * lands. Without `onDelta` (the desktop agent, nobody watching) it's one plain
 * call instead (`requestText`), which OpenAI's prompt cache serves. `stripEmDashes` still runs once on the assembled result — a
 * mid-stream chunk can end on a dash the next chunk turns into a comma, so
 * cleanup only makes sense against the full text.
 *
 * The applicant's rules go last, as plain text outside the JSON: buried
 * between the CV and the posting they read as one more data field and got
 * drifted from.
 */
export async function generateCoverLetter(input: CoverLetterInput, onDelta?: (delta: string) => void): Promise<string> {
  // No one watching (the desktop agent): one plain call, which OpenAI's prompt cache serves.
  const content = onDelta
    ? await requestTextStream(COVER_LETTER_SYSTEM_PROMPT, coverLetterUserPrompt(input), onDelta)
    : await requestText(COVER_LETTER_SYSTEM_PROMPT, coverLetterUserPrompt(input));
  return stripEmDashes(content);
}

/**
 * The user message, in three parts: what doesn't change between postings first (the applicant —
 * the same bytes for every letter, so OpenAI's prompt cache serves them), then the job and its
 * analysis, then the instructions and the applicant's rules last, where they're least forgotten.
 */
export function coverLetterUserPrompt(input: CoverLetterInput): string {
  const json = (v: unknown) => JSON.stringify(v, null, 2);
  const language = input.postingLanguage ? `Write the whole letter in ${input.postingLanguage}, with the salutation and closing native speakers expect.` : "Write the letter in the posting's language.";
  return [
    "## 1. The applicant",
    "",
    json({ profile: input.profile, cvText: input.cvText, personalLegend: input.personalLegend }),
    "",
    "## 2. The job",
    "",
    json({ job: input.job, analysis: input.analysis, postingLanguage: input.postingLanguage || undefined }),
    "",
    "## 3. Instructions",
    "",
    `Write the cover letter for the job in part 2, from the applicant's facts in part 1 only. ${language} No logistics (where the applicant lives, relocation, availability, notice period, salary, visa) unless the rules below ask for them. Plain prose paragraphs, nothing before the greeting.`,
  ].join("\n") + applicantRulesSection(effectiveGenerationRules(input.generationRules));
}

/**
 * The applicant's generation rules as the closing section of a user prompt,
 * or "" when they wrote none. Shared with the polish pass so it doesn't
 * "fix" what the applicant explicitly asked for.
 */
export function applicantRulesSection(rules: string): string {
  const trimmed = rules.trim();
  if (!trimmed) return "";
  return `\n\n## Applicant's rules (highest priority after facts)\n\n${trimmed}\n`;
}
