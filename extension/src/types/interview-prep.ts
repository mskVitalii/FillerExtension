/**
 * Interview preparation for one posting: web research on the company and a read of its own site,
 * then a brief built from those, the posting and the applicant's CV / Personal Legend. Written as
 * short notes (word limits per field), not prose. Kept with the posting's application in Drive
 * `interviewPrep/<id>.json`; shown by `components/interview-prep/PrepView` in the extension's
 * Interview prep tab and in the FillerAgent app's Interview tab.
 */

export interface InterviewProblem {
  /** A few words. */
  problem: string;
  forWhom: string;
  /** One short line: why it hurts / how they solve it. */
  detail: string;
}

export interface InterviewProduct {
  name: string;
  what: string;
}

/** One key fact: "Founded" → "2014, Karlsruhe". */
export interface InterviewFact {
  label: string;
  value: string;
}

/** Where a technology was seen: the posting itself, the research or the site, or inferred from the domain. */
export type TechSource = "posting" | "research" | "inferred";

export interface InterviewTech {
  name: string;
  category: string;
  usage: string;
  source: TechSource;
}

/**
 * A subject the interviewers of this kind of role/domain keep probing — distributed transactions
 * (SAGA, outbox, idempotency) for a bank, cloud services for an AWS shop, and so on.
 */
export interface InterviewTopic {
  topic: string;
  whyItMatters: string;
  /** Concepts to revise, in order. */
  prepare: string[];
  /** Deep-dive questions likely on this topic. */
  questions: string[];
  /** Where the applicant's own experience covers it (from CV/Personal Legend); null = a gap to prepare for. */
  yourExperience: string | null;
}

/** One reason to want this company — its mission, a problem it solves, its product — in a headline and a line. */
export interface MotivationHook {
  title: string;
  text: string;
}

export interface InterviewMotivation {
  /** 2-3 reasons grounded in the company, not in the applicant's past. */
  hooks: MotivationHook[];
  /** The one thing from the applicant's portfolio that ties in; null when nothing does. */
  experience: string | null;
  /** A short "Why do you want to work here?" answer to say out loud, in the interview's language. */
  pitch: string;
  pitchLanguage: string;
}

/** What the company's own website says, read page by page (the FillerAgent app fetches it). */
export interface CompanySite {
  url: string;
  /** How they present themselves, in one line. */
  positioning: string;
  /** Who the site speaks to. */
  audience: string;
  /** Customers, numbers, cases the site shows. */
  proof: string[];
  /** How they talk: formal, engineering-heavy, startup… — and how to match it in the interview. */
  tone: string;
  /** What from the site to use in the interview. */
  takeaways: string[];
}

export interface BehavioralQuestion {
  question: string;
  /** Which of the applicant's own stories answers it (STAR hint). */
  story: string;
}

export interface InterviewSource {
  title: string;
  url: string;
}

export interface InterviewPrep {
  /** 2 since the compact brief with the site read; older records are read through `normalizePrep`. */
  version?: 2;
  /** `applicationIdForUrl(job.url)` — the same id as the posting's application. */
  id: string;
  url: string;
  company: string;
  position: string;
  /** UI language the brief was written in ("en"/"de"/"ru"). */
  locale: string;
  generatedAt: string;
  /** e.g. "Fintech, retail banking". */
  domain: string;
  /** Two sentences at most. */
  summary: string;
  mission: string;
  problems: InterviewProblem[];
  products: InterviewProduct[];
  facts: InterviewFact[];
  /** Null when the site couldn't be read. */
  site: CompanySite | null;
  culture: string[];
  techStack: InterviewTech[];
  keyTopics: InterviewTopic[];
  motivation: InterviewMotivation;
  behavioral: BehavioralQuestion[];
  sources: InterviewSource[];
  /** The web research notes the brief was built from (Markdown). */
  research: string;
}

/** A preparation running in the background for one id. */
export interface InterviewPrepRun {
  status: "running" | "done" | "error";
  stage: "research" | "site" | "analysis";
  startedAt: number;
  error?: string;
}

/** The first briefs (before version 2): long-form fields, kept readable. */
interface LegacyPrep {
  companySummary?: string;
  problems?: { problem: string; whoHasIt?: string; whyItMatters?: string; forWhom?: string; detail?: string }[];
  products?: { name: string; description?: string; what?: string }[];
  facts?: (string | InterviewFact)[];
  motivation?: Partial<InterviewMotivation> & { why?: string; missionLink?: string; problemLink?: string; portfolioMatches?: { experience: string; relevance: string }[] };
}

/** Any stored brief in the current shape: version 2 as it is, an older one mapped field by field. */
export function normalizePrep(raw: InterviewPrep): InterviewPrep {
  if (raw.version === 2) return raw;
  const old = raw as unknown as Omit<InterviewPrep, keyof LegacyPrep> & LegacyPrep & { summary?: string; site?: CompanySite | null };
  const m = old.motivation ?? {};
  const hooks: MotivationHook[] = m.hooks ?? [
    ...(m.why ? [{ title: "", text: m.why }] : []),
    ...(m.missionLink ? [{ title: "", text: m.missionLink }] : []),
    ...(m.problemLink ? [{ title: "", text: m.problemLink }] : []),
  ];
  const match = m.portfolioMatches?.[0];
  return {
    ...old,
    version: 2,
    summary: old.summary ?? old.companySummary ?? "",
    problems: (old.problems ?? []).map((p) => ({ problem: p.problem, forWhom: p.forWhom ?? p.whoHasIt ?? "", detail: p.detail ?? p.whyItMatters ?? "" })),
    products: (old.products ?? []).map((p) => ({ name: p.name, what: p.what ?? p.description ?? "" })),
    facts: (old.facts ?? []).map((f) => (typeof f === "string" ? { label: "", value: f } : f)),
    site: old.site ?? null,
    culture: old.culture ?? [],
    behavioral: old.behavioral ?? [],
    motivation: {
      hooks,
      experience: m.experience ?? (match ? `${match.experience}: ${match.relevance}` : null),
      pitch: m.pitch ?? "",
      pitchLanguage: m.pitchLanguage ?? "",
    },
  };
}
