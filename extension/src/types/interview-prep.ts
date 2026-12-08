/**
 * Interview preparation for one posting (Interview prep tab): web research on the company, then a
 * structured brief built from that research, the posting and the applicant's own CV/Personal
 * Legend. Kept with the posting's application in Drive `interviewPrep/<id>.json`.
 */

export interface InterviewProblem {
  problem: string;
  /** Who has it — the company's customers/users. */
  whoHasIt: string;
  whyItMatters: string;
}

export interface InterviewProduct {
  name: string;
  description: string;
}

/** Where a technology was seen: the posting itself, the web research, or inferred from the domain. */
export type TechSource = "posting" | "research" | "inferred";

export interface InterviewTech {
  name: string;
  /** "Backend", "Cloud", "Data", … */
  category: string;
  /** What the company uses it for, as far as known. */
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

export interface PortfolioMatch {
  /** The project/experience, as the applicant's portfolio records it. */
  experience: string;
  /** Why it is relevant to this company's mission or problems. */
  relevance: string;
}

export interface InterviewMotivation {
  /** Why this company, in the UI language: grounded in its mission and the problems it solves. */
  why: string;
  missionLink: string;
  problemLink: string;
  portfolioMatches: PortfolioMatch[];
  /** A short "Why do you want to work here?" answer to say out loud, in the interview's language. */
  pitch: string;
  pitchLanguage: string;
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
  /** `applicationIdForUrl(job.url)` — the same id as the posting's application. */
  id: string;
  url: string;
  company: string;
  position: string;
  /** UI language the brief was written in ("en"/"de"/"ru"). */
  locale: string;
  generatedAt: string;
  /** e.g. "Fintech — retail banking". */
  domain: string;
  companySummary: string;
  mission: string;
  problems: InterviewProblem[];
  products: InterviewProduct[];
  /** Size, funding, HQ, customers, competitors, recent news. */
  facts: string[];
  culture: string[];
  techStack: InterviewTech[];
  keyTopics: InterviewTopic[];
  motivation: InterviewMotivation;
  behavioral: BehavioralQuestion[];
  questionsToAsk: string[];
  sources: InterviewSource[];
  /** The web research notes the brief was built from (Markdown). */
  research: string;
}

/** A preparation running in the background for one id — session storage, so a reopened panel picks it up. */
export interface InterviewPrepRun {
  status: "running" | "done" | "error";
  stage: "research" | "analysis";
  startedAt: number;
  error?: string;
}
