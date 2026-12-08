import type { Job } from "@/types/job";
import type { InterviewPrep, InterviewPrepRun } from "@/types/interview-prep";
import { getApplicantContext } from "@/features/profile/context";
import { getCoverLetterModel, getJobAnalysisModel, requestStructured, streamWithWebSearch } from "./client";

/** Web research runs ~10 searches at the model's default effort — give it room, but not forever. */
const RESEARCH_LIMITS = { timeoutMs: 240_000, idleMs: 120_000 };
const ANALYSIS_TIMEOUT_MS = 240_000;

const STRING_ARRAY = { type: "array", items: { type: "string" } } as const;

function object(properties: Record<string, unknown>) {
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

const SCHEMA = object({
  domain: { type: "string" },
  companySummary: { type: "string" },
  mission: { type: "string" },
  problems: { type: "array", items: object({ problem: { type: "string" }, whoHasIt: { type: "string" }, whyItMatters: { type: "string" } }) },
  products: { type: "array", items: object({ name: { type: "string" }, description: { type: "string" } }) },
  facts: STRING_ARRAY,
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
    why: { type: "string" },
    missionLink: { type: "string" },
    problemLink: { type: "string" },
    portfolioMatches: { type: "array", items: object({ experience: { type: "string" }, relevance: { type: "string" } }) },
    pitch: { type: "string" },
    pitchLanguage: { type: "string" },
  }),
  behavioral: { type: "array", items: object({ question: { type: "string" }, story: { type: "string" } }) },
  questionsToAsk: STRING_ARRAY,
  sources: { type: "array", items: object({ title: { type: "string" }, url: { type: "string" } }) },
});

type Structured = Omit<InterviewPrep, "id" | "url" | "company" | "position" | "locale" | "generatedAt" | "research">;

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

Write concise research notes in English Markdown with exactly these sections:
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

const SYSTEM_PROMPT = `You prepare a candidate for a job interview at one company. You get the job
posting, web research notes about the company (with source URLs), and the candidate's own CV and
Personal Legend (their master portfolio of projects and experience). Return the brief in the
JSON schema.

LANGUAGE: write every field in {LANGUAGE}, except motivation.pitch, which is written in the
language the interview will most likely be held in — the posting's own language — and named in
motivation.pitchLanguage (e.g. "English", "Deutsch"). Keep technology and product names as they are.

FACTS: everything about the company comes from the posting or the research notes. Never invent
numbers, products, customers or technologies. Everything about the candidate comes from the CV /
Personal Legend — never invent experience, numbers or projects for them.

COMPANY
- domain: the company's industry and segment in a few words ("Fintech — retail banking", "B2B SaaS — logistics").
- companySummary: 2-4 sentences: what they do, for whom, scale.
- mission: their mission in their own terms (quote or close paraphrase from the research).
- problems: the concrete problems the company exists to solve, for whom, and why it matters.
- products: their main products/services.
- facts: size, founding, HQ, funding/ownership, key customers, competitors, dated recent news.
- culture: values and ways of working, as stated or reported.

TECH STACK (techStack): every technology the posting names (source "posting"), plus those the
research found the company uses (source "research"). Add a domain-typical technology only when it
is very likely, and mark it "inferred". usage = what they use it for, as far as known.

KEY TOPICS (keyTopics, 5-8, most likely first): the subjects interviewers for this role in this
domain keep probing. Positions share a short list of key skills and the same companies keep
asking about the same things, so derive them from the domain and the posting together. Examples:
- banking, payments, fintech: distributed transactions (SAGA orchestration vs choreography,
  transactional outbox, idempotency keys, exactly-once vs at-least-once), consistency and
  isolation levels, double-entry ledgers, reconciliation, audit trails, PCI DSS / regulation;
- a cloud-heavy stack: the provider's core services (AWS: EC2/ECS/EKS, Lambda, S3, RDS/DynamoDB,
  SQS/SNS/Kinesis, IAM, VPC) or GCP/Azure equivalents, infrastructure as code (Terraform,
  CDK), cost and reliability trade-offs;
- high-load consumer products, marketplaces, e-commerce: caching, sharding/partitioning, queues,
  rate limiting, back-pressure, observability, incident handling;
- data / ML: batch vs streaming pipelines (Kafka, Spark, Flink), data modelling, warehouses,
  data quality, model serving;
- B2B SaaS: multi-tenancy, RBAC/SSO, API design and versioning, migrations without downtime;
- health, insurance, public sector: privacy (GDPR/HIPAA), auditability, security reviews.
Always include system design at the role's seniority, and the posting's must-have skills.
For each topic: whyItMatters (for THIS company), prepare (concepts to revise, in order),
questions (2-4 deep-dive questions they are likely to ask), yourExperience (where the candidate's
CV / Personal Legend covers it — name the project; null when it doesn't, so it shows as a gap).

MOTIVATION — the most important block. It must be genuine, not generic praise:
- why: a paragraph on why this company is worth wanting, grounded in its mission and in the
  problems it solves — those are what should inspire the candidate, not perks or brand.
- missionLink: how the mission connects to what the candidate cares about or has done.
- problemLink: which of the company's problems the candidate has already worked on, or wants to.
- portfolioMatches: 2-5 projects/experiences from the candidate's portfolio that are relevant to
  this company's mission, problems, domain or stack, each with its relevance. Only real ones.
- pitch: a 4-6 sentence answer to "Why do you want to work here?", first person, natural speech,
  mission → problem → the candidate's relevant experience → what they want to build there.
  No clichés ("I am passionate about", "I have always admired"), no flattery.

behavioral: 4-6 likely behavioural/motivation questions for this role, each with the story from
the candidate's portfolio that answers it (a STAR hint), or how to approach it when none fits.

questionsToAsk: 5-7 sharp questions the candidate can ask the interviewers, built on the research
(product direction, the team's problems, the stack, how the role is measured) — not ones the
company's site already answers.

sources: the research sources actually used, as {title, url}; only URLs from the research notes.

INVITATION: when "invitation" is given, it is the company's email inviting the candidate to the
interview. Use what it says (the stage, the format — a call, a technical interview, a test task,
an on-site —, who the interviewers are, what to prepare) to focus the topics and questions.`;

const LANGUAGE_NAMES: Record<string, string> = { en: "English", de: "German", ru: "Russian" };

/** The applicant as the brief sees them; absent = the extension's own (`getApplicantContext`). */
export interface InterviewApplicant {
  name: string;
  website: string;
  github: string;
  cvText: string;
  personalLegend: string;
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
  };
}

/**
 * Two calls: a web search that writes cited research notes on the company (the posting alone
 * rarely says enough about its mission, products or stack), then one structured call that turns
 * those notes, the posting and the applicant's CV / Personal Legend into the brief. The second
 * runs on the cover-letter model: the motivation pitch is text the user will say in an interview.
 */
export async function prepareInterview({ id, job, locale, applicant, invitation, onStage }: InterviewPrepInput): Promise<InterviewPrep> {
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
      ...(invitation?.trim() ? { invitation: invitation.trim().slice(0, 6000) } : {}),
    },
    null,
    2,
  );

  const result = await requestStructured<Structured>({
    schemaName: "interview_prep",
    schema: SCHEMA,
    model: await getCoverLetterModel(),
    systemPrompt: SYSTEM_PROMPT.replace("{LANGUAGE}", language),
    userPrompt,
    parse: (raw) => JSON.parse(raw) as Structured,
    timeoutMs: ANALYSIS_TIMEOUT_MS,
    label: "Interview preparation",
  });

  return {
    ...result,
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
