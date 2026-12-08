import type { Job } from "@/types/job";
import type { InterviewPrep, InterviewPrepRun } from "@/types/interview-prep";
import { getApplicantContext } from "@/features/profile/context";
import { detectSlop } from "@/features/cover-letter/slop-detector";
import { getCoverLetterModel, getJobAnalysisModel, requestStructured, streamWithWebSearch } from "./client";
import { HOUSE_STYLE_RULES, stripEmDashes } from "./house-style";
import { polishCoverLetter } from "./polish-cover-letter";

/** Web research runs ~10 searches at the model's default effort — give it room, but not forever. */
const RESEARCH_LIMITS = { timeoutMs: 240_000, idleMs: 120_000 };
const ANALYSIS_TIMEOUT_MS = 240_000;

const STRING_ARRAY = { type: "array", items: { type: "string" } } as const;

function object(properties: Record<string, unknown>) {
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

const SCHEMA = object({
  domain: { type: "string" },
  summary: { type: "string" },
  mission: { type: "string" },
  problems: { type: "array", items: object({ problem: { type: "string" }, forWhom: { type: "string" }, detail: { type: "string" } }) },
  products: { type: "array", items: object({ name: { type: "string" }, what: { type: "string" } }) },
  facts: { type: "array", items: object({ label: { type: "string" }, value: { type: "string" } }) },
  site: {
    anyOf: [
      { type: "null" },
      object({
        url: { type: "string" },
        positioning: { type: "string" },
        audience: { type: "string" },
        proof: STRING_ARRAY,
        tone: { type: "string" },
        takeaways: STRING_ARRAY,
      }),
    ],
  },
  culture: STRING_ARRAY,
  techStack: {
    type: "array",
    items: object({
      name: { type: "string" },
      category: { type: "string" },
      usage: { type: "string" },
      source: { type: "string", enum: ["posting", "research", "inferred"] },
    }),
  },
  keyTopics: {
    type: "array",
    items: object({
      topic: { type: "string" },
      whyItMatters: { type: "string" },
      prepare: STRING_ARRAY,
      questions: STRING_ARRAY,
      yourExperience: { type: ["string", "null"] },
    }),
  },
  motivation: object({
    hooks: { type: "array", items: object({ title: { type: "string" }, text: { type: "string" } }) },
    experience: { type: ["string", "null"] },
    pitch: { type: "string" },
    pitchLanguage: { type: "string" },
  }),
  behavioral: { type: "array", items: object({ question: { type: "string" }, story: { type: "string" } }) },
  sources: { type: "array", items: object({ title: { type: "string" }, url: { type: "string" } }) },
});

type Structured = Omit<InterviewPrep, "version" | "id" | "url" | "company" | "position" | "locale" | "generatedAt" | "research">;

/** The posting as the research and the brief see it — the description trimmed so one huge page can't crowd out the rest. */
function postingText(job: Job): string {
  return JSON.stringify(
    {
      company: job.company,
      position: job.position,
      location: job.location,
      url: job.url,
      techStack: job.techStack,
      requirements: job.requirements,
      responsibilities: job.responsibilities,
      description: job.description.slice(0, 8000),
    },
    null,
    2,
  );
}

export function buildResearchPrompt(job: Job): string {
  return `You are researching a company for a candidate who is preparing for a job interview there.
Use web search. Prefer the company's own pages (about/mission, product pages, engineering blog,
tech talks, open-source GitHub), then reputable news from the last two years, funding/size
databases, StackShare and the company's other job ads (for the tech stack), and Glassdoor /
Kununu / Blind interview reports (for the interview process). Make sure it is the same company
as the posting below — several companies can share a name; use the posting's URL, location and
product to tell them apart.

Start with one line exactly like this, with the company's own main website (not a job board or
an ATS like Personio, Greenhouse or LinkedIn):
Website: https://...

Then write concise research notes in English Markdown with exactly these sections:
## Mission and vision
## Problems they solve (who has the problem, why it matters, how they solve it)
## Products and business model
## Customers, market and competitors
## Engineering and tech stack (where each technology was seen)
## Recent news (dated)
## Culture and values
## Interview process (as reported)
## Sources (a Markdown list of [title](url))

After each fact, give its source URL in parentheses. Write "Not found" in a section where the
search found nothing — never fill a gap with a guess.

The posting:
${postingText(job)}`;
}

/** Job boards and applicant-tracking systems: a posting there says nothing about the company's own site. */
const NOT_COMPANY_SITE = /(^|\.)(linkedin|indeed|stepstone|xing|glassdoor|kununu|adzuna|monster|talent|jobs|personio|greenhouse|lever|workday|myworkdayjobs|smartrecruiters|softgarden|join|recruitee|ashbyhq|workable|bamboohr|teamtailor|jobvite|icims|successfactors|arbeitsagentur|wellfound|ycombinator|workatastartup|jobgether|getinit|onlyfy|rexx-systems|dvinci|concludis|umantis|haufe|recruiting)\./i;

/** The company's main site: the research's "Website:" line, else the posting's own host when it isn't a board or an ATS. */
export function companyWebsite(research: string, postingUrl: string): string | null {
  const line = research.match(/^\s*\**Website:?\**\s*:?\s*<?(https?:\/\/[^\s>)\]]+)/im)?.[1];
  const candidates = [line, postingUrl].filter((u): u is string => Boolean(u));
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      if (NOT_COMPANY_SITE.test(`${url.hostname}.`)) continue;
      return url.origin;
    } catch {
      /* not a URL */
    }
  }
  return null;
}

const SYSTEM_PROMPT = `You prepare a candidate for a job interview at one company. You get the job
posting, web research notes about the company (with source URLs), the text of the company's own
website when it could be read, and the candidate's own CV and Personal Legend (their portfolio of
projects and experience). Return the brief in the JSON schema.

FORM: this is a cheat sheet the candidate scans in two minutes before the call, not an essay.
Short notes, one idea per item, fragments are fine. Respect the word limits below; when in doubt,
cut. Never repeat the same point in two sections.

LANGUAGE: write every field in {LANGUAGE}, except motivation.pitch, which is written in the
language the interview will most likely be held in (the posting's own language) and named in
motivation.pitchLanguage ("English", "Deutsch"). Keep technology and product names as they are.

STYLE (the rules the candidate's cover letters follow; they apply in every language):
${HOUSE_STYLE_RULES}
- In Russian too: no dashes as punctuation, no канцелярит ("является", "осуществляет", "данный",
  "в рамках", "в целях", "обеспечивает возможность"), no "не просто X, а Y", no puffery
  ("уникальный", "инновационный", "ключевую роль", "широкий спектр"). Plain words, concrete nouns.

FACTS: everything about the company comes from the posting, the research or the site. Never invent
numbers, products, customers or technologies. Everything about the candidate comes from the CV /
Personal Legend; never invent experience for them.

COMPANY
- domain: industry and segment, at most 5 words ("Fintech, retail banking").
- summary: what they do, for whom, how big. At most 2 sentences, 35 words.
- mission: in their own terms, at most 20 words.
- problems (2-4): problem (at most 8 words), forWhom (at most 5 words), detail (at most 18 words:
  why it hurts or how they solve it).
- products (at most 5): name, what (at most 12 words).
- facts (3-7): label (a word or two: Founded, Team, HQ, Funding, Owner, Customers, Competitors,
  News) and value (at most 12 words, dated where it's news).
- culture (at most 4 items, each at most 10 words).

SITE (site): null when no website text is given. Otherwise what the company's own site says:
url; positioning (how they present themselves, at most 20 words); audience (who the site speaks
to, at most 10 words); proof (at most 4: customers, numbers, cases the site shows, each at most
12 words); tone (how they talk and how to match it in the interview, at most 15 words);
takeaways (at most 3: what from the site to bring up in the interview, each at most 15 words).

TECH STACK (techStack): every technology the posting names (source "posting"), and those the
research or the site show the company uses (source "research"). A domain-typical technology only
when very likely, marked "inferred". usage: at most 8 words.

KEY TOPICS (keyTopics, 4-7, most likely first): the subjects interviewers for this role in this
domain keep probing. Positions share a short list of key skills and the same companies keep
asking about the same things, so derive them from the domain and the posting together. Examples:
- banking, payments, fintech: distributed transactions (SAGA orchestration vs choreography,
  transactional outbox, idempotency keys, exactly-once vs at-least-once), consistency and
  isolation levels, double-entry ledgers, reconciliation, audit trails, PCI DSS / regulation;
- a cloud-heavy stack: the provider's core services (AWS: EC2/ECS/EKS, Lambda, S3, RDS/DynamoDB,
  SQS/SNS/Kinesis, IAM, VPC) or GCP/Azure equivalents, infrastructure as code, cost and reliability;
- search, catalogues, marketplaces, e-commerce: indexing and relevance, caching, sharding,
  queues, rate limiting, latency budgets, observability;
- data / ML: batch vs streaming (Kafka, Spark, Flink), data modelling, data quality, model serving;
- B2B SaaS: multi-tenancy, RBAC/SSO, API design and versioning, zero-downtime migrations;
- health, insurance, public sector: privacy (GDPR/HIPAA), auditability, security reviews.
Always include system design at the role's seniority and the posting's must-have skills.
Per topic: topic (at most 6 words); whyItMatters (for THIS company, at most 18 words); prepare
(3-5 concepts to revise, each at most 6 words); questions (2-3 deep-dive questions they are likely
to ask, each at most 18 words); yourExperience (at most 15 words naming the candidate's project
that covers it; null when nothing does, so it shows as a gap).

MOTIVATION. Why this company is worth wanting, from the company's side: its mission, the
problems it solves and for whom, its product, what the site and the research say about where it
is going. Not perks, not brand, and not a retelling of the candidate's past.
- hooks (2-3): title (at most 6 words) and text (at most 30 words): one concrete reason each,
  about the company: a problem worth solving, the mission, the product's reach, the stage.
- experience: one line, at most 25 words: the single most relevant thing from the candidate's
  portfolio, as a bridge to the hooks. null when nothing really ties in. Never more than one.
- pitch: an answer to "Why do you want to work here?", first person, natural speech, 3-4
  sentences, at most 80 words. Lead with the company's problem or mission and why it matters to
  the candidate; one short clause of relevant experience at most; end on what they want to work
  on there. No clichés ("I am passionate about", "I have always admired"), no flattery.

behavioral (3-4): likely behavioural questions for this role, each with story: the candidate's
own story that answers it (at most 20 words, a STAR hint), or how to approach it when none fits.

sources: the research sources actually used, as {title, url}; only URLs from the research notes
or the site.

INVITATION: when "invitation" is given, it is the company's email inviting the candidate to the
interview. Use what it says (the stage, the format: a call, a technical interview, a test task, an
on-site; who the interviewers are; what to prepare) to focus the topics and questions.`;

const LANGUAGE_NAMES: Record<string, string> = { en: "English", de: "German", ru: "Russian" };

/** The applicant as the brief sees them; absent = the extension's own (`getApplicantContext`). */
export interface InterviewApplicant {
  name: string;
  website: string;
  github: string;
  cvText: string;
  personalLegend: string;
  /** The cover-letter rules: the "Why us?" answer is edited against them like a letter. */
  generationRules?: string;
}

/** The company's site, read: the pages' text with their URLs. */
export interface SiteText {
  url: string;
  text: string;
}

export interface InterviewPrepInput {
  id: string;
  job: Job;
  /** UI locale the brief is written in ("en"/"de"/"ru"). */
  locale: string;
  /** The FillerAgent app passes its own project's profile, the CV the application used and the legend. */
  applicant?: InterviewApplicant;
  /** The interview invitation email, when there is one (FillerAgent's mail scan found it). */
  invitation?: string;
  /**
   * Reads the company's own site (`url` from the research or the posting; null = not known). The
   * FillerAgent app fetches it; the extension has no host permission for it, so the brief's site
   * section stays empty there.
   */
  readSite?: (url: string | null, job: Job) => Promise<SiteText | null>;
  onStage?: (stage: InterviewPrepRun["stage"]) => void;
}

async function extensionApplicant(): Promise<InterviewApplicant> {
  const context = await getApplicantContext();
  return {
    name: context.profile.fullName,
    website: context.profile.website,
    github: context.profile.github,
    cvText: context.cvText,
    personalLegend: context.personalLegend,
    generationRules: context.generationRules,
  };
}

/** The deterministic half of the letter's style rules over every text of the brief (URLs left alone). */
export function cleanBrief<T>(value: T): T {
  if (typeof value === "string") return (/^https?:\/\//i.test(value) ? value : stripEmDashes(value).trim()) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => cleanBrief(v)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleanBrief(v)])) as T;
  return value;
}

/**
 * A web search that writes cited research notes on the company, a read of the company's own site
 * (when the caller can fetch it), then one structured call that turns those, the posting and the
 * applicant's CV / Personal Legend into the brief, on the cover-letter model. The brief goes
 * through the letter's style rules: in the prompt, the em-dash strip on every field, and the
 * slop check + editor pass on the "Why us?" answer the user will say out loud.
 */
export async function prepareInterview({ id, job, locale, applicant, invitation, readSite, onStage }: InterviewPrepInput): Promise<InterviewPrep> {
  onStage?.("research");
  let research = "";
  try {
    research = await streamWithWebSearch(buildResearchPrompt(job), () => undefined, {
      model: await getJobAnalysisModel(),
      ...RESEARCH_LIMITS,
    });
  } catch (err) {
    // No research is still worth a brief from the posting and the portfolio; the notes say so.
    research = `Web research failed: ${err instanceof Error ? err.message : String(err)}. Use the posting only.`;
  }

  let site: SiteText | null = null;
  if (readSite) {
    onStage?.("site");
    site = await readSite(companyWebsite(research, job.url), job).catch(() => null);
  }

  onStage?.("analysis");
  const candidate = applicant ?? (await extensionApplicant());
  const language = LANGUAGE_NAMES[locale] ?? "English";
  const userPrompt = JSON.stringify(
    {
      candidate: {
        profile: { name: candidate.name, website: candidate.website, github: candidate.github },
        cvText: candidate.cvText,
        personalLegend: candidate.personalLegend,
      },
      posting: JSON.parse(postingText(job)) as unknown,
      research,
      ...(site ? { website: { url: site.url, text: site.text } } : {}),
      ...(invitation?.trim() ? { invitation: invitation.trim().slice(0, 6000) } : {}),
    },
    null,
    2,
  );

  const result = cleanBrief(
    await requestStructured<Structured>({
      schemaName: "interview_prep",
      schema: SCHEMA,
      model: await getCoverLetterModel(),
      systemPrompt: SYSTEM_PROMPT.replace("{LANGUAGE}", language),
      userPrompt,
      parse: (raw) => JSON.parse(raw) as Structured,
      timeoutMs: ANALYSIS_TIMEOUT_MS,
      label: "Interview preparation",
    }),
  );

  // The answer said out loud gets the letter's editor pass when the slop check flags it.
  const findings = detectSlop(result.motivation.pitch);
  if (findings.length > 0) {
    const polished = await polishCoverLetter(result.motivation.pitch, findings, candidate.generationRules ?? "").catch(() => null);
    if (polished?.trim()) result.motivation.pitch = stripEmDashes(polished.trim());
  }

  return {
    ...result,
    version: 2,
    site: site && result.site ? { ...result.site, url: result.site.url || site.url } : null,
    sources: result.sources.filter((s) => /^https?:\/\//i.test(s.url)),
    id,
    url: job.url,
    company: job.company,
    position: job.position,
    locale,
    generatedAt: new Date().toISOString(),
    research,
  };
}

