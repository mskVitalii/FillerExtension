import type { Job } from "./job";

export type ApplicationStatus = "draft" | "applied" | "interview" | "rejected" | "offer";

/** The adapted CV last previewed/attached/downloaded for this posting (Adapt CV tab or the main view). */
export interface AdaptedCvRecord {
  /** File name of the PDF in Drive `appDataFolder`. */
  driveName: string;
  /** Name it downloads under, e.g. "Jane Doe CV.pdf". */
  fileName: string;
  /** The library CV it was adapted from (`CvMeta.id` / `.fileName`) — the file name survives that CV's deletion. */
  cvId: string;
  cvFileName: string;
  /** Placeholder values it was filled with, so the list can say what was changed for this posting. */
  values: Record<string, string>;
  savedAt: string;
}

/** The posting's own copy in Drive (Markdown), so the application still says what was applied to after the page is taken down. */
export interface JobPostingRecord {
  /** File name of the Markdown file in Drive `appDataFolder`. */
  driveName: string;
  /** Name it downloads under, e.g. "Job posting - Acme.md". */
  fileName: string;
  savedAt: string;
}

export interface Application {
  id: string;
  company: string;
  position: string;
  url: string;
  job: Job;
  /** Empty when the record was created by saving an adapted CV before any cover letter. */
  coverLetter: string;
  adaptedCv?: AdaptedCvRecord;
  /** Missing on records saved before postings were kept as files — `job` still holds the same data. */
  jobPosting?: JobPostingRecord;
  /** Kept in sync with `coverLetter` (spec_2 item 3) — always the latest translation, not a snapshot. */
  translation?: { language: string; content: string };
  /**
   * The project it was made in (FillerAgent `docs/projects.md`); absent = Default. Records live in
   * Drive `applications/` for every project — the duplicate check spans all of them — and keep the
   * project they were first saved in.
   */
  projectId?: string;
  createdAt: string;
  updatedAt: string;
  status: ApplicationStatus;
  /** Time spent on this posting — set the first time it's marked applied. */
  timing?: ApplicationTiming;
  /**
   * The email thread about this application, oldest first: replies the FillerAgent desktop app
   * found in Gmail and matched to it, and emails the agent sent for it. Written by the agent only
   * (merged per `id`, `updatedAt` untouched); every write here spreads the existing record, which
   * keeps it.
   */
  correspondence?: ApplicationMail[];
}

/** A reply's tag; absent = none of these. */
export type ApplicationMailTag = "confirmation" | "code" | "rejection" | "interview";

/** One email in an application's correspondence (FillerAgent `src/mail/thread.ts` `MailThreadEntry`). */
export interface ApplicationMail {
  /** The Gmail message id (received), or `out:<id>` (sent by the agent). */
  id: string;
  direction: "in" | "out";
  /** ISO time it was received or sent. */
  at: string;
  /** The sender, "Name <address>" or the address/domain alone. */
  from: string;
  /** Sent mail: the recipients. */
  to?: string;
  subject: string;
  text: string;
  tag?: ApplicationMailTag;
  threadId?: string;
  /** Opens the message in Gmail. */
  link?: string;
}

/**
 * How long one application took: from the extension first reading the
 * posting (`startedAt`, `recordWorkStart`) to the user marking it applied
 * (main view's "Mark as applied", or status "applied" in the list).
 */
export interface ApplicationTiming {
  startedAt: string;
  submittedAt: string;
  durationMs: number;
}

/**
 * One job posting URL the extension was activated on (icon clicked), the
 * first time it was seen — a rough proxy for "applied to" that doesn't
 * depend on the user actually saving a cover letter to Drive (spec_6).
 */
export interface UrlActivation {
  url: string;
  /** Local calendar date the URL was first seen, `YYYY-MM-DD`. */
  date: string;
}
