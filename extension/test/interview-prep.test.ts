import { describe, expect, it } from "vitest";
import { formatInterviewPrep, interviewPrepFileName, type InterviewPrepLabels } from "@/features/interview-prep/markdown";
import { buildResearchPrompt } from "@/features/openai/interview-prep";
import { isGlobalDriveName } from "@/features/projects/registry";
import type { InterviewPrep } from "@/types/interview-prep";
import { EMPTY_JOB } from "@/types/job";

const LABELS = new Proxy({} as InterviewPrepLabels, { get: (_, key) => String(key) });

const PREP: InterviewPrep = {
  id: "abc",
  url: "https://bank.example/jobs/1",
  company: "Example Bank",
  position: "Backend Engineer",
  locale: "en",
  generatedAt: "2026-12-08T10:00:00.000Z",
  domain: "Fintech — retail banking",
  companySummary: "A digital bank.",
  mission: "Banking without branches.",
  problems: [{ problem: "Slow transfers", whoHasIt: "SMEs", whyItMatters: "cash flow" }],
  products: [{ name: "Business account", description: "for SMEs" }],
  facts: ["Founded 2015"],
  culture: [],
  techStack: [{ name: "Kafka", category: "Messaging", usage: "payment events", source: "posting" }],
  keyTopics: [
    { topic: "Distributed transactions (SAGA)", whyItMatters: "payments span services", prepare: ["Outbox"], questions: ["How do you compensate?"], yourExperience: null },
  ],
  motivation: {
    why: "Their mission matters.",
    missionLink: "",
    problemLink: "I built payment flows.",
    portfolioMatches: [{ experience: "Payments service", relevance: "same domain" }],
    pitch: "Line one.\nLine two.",
    pitchLanguage: "English",
  },
  behavioral: [],
  questionsToAsk: ["What's next for the ledger?"],
  sources: [{ title: "About", url: "https://bank.example/about" }],
  research: "## Mission and vision\n…",
};

describe("interview prep", () => {
  it("formats the brief as Markdown, motivation first, gaps named, empty sections left out", () => {
    const md = formatInterviewPrep(PREP, LABELS);
    expect(md.startsWith("# Backend Engineer — Example Bank\n")).toBe(true);
    expect(md.indexOf("## motivation")).toBeLessThan(md.indexOf("## company"));
    expect(md).toContain("> Line one.\n> Line two.");
    expect(md).toContain("**yourExperience:** gap");
    expect(md).toContain("**Kafka** (Messaging, posting) — payment events");
    expect(md).not.toContain("### culture");
    expect(md).not.toContain("**mission:** \n");
  });

  it("names the file after company and position", () => {
    expect(interviewPrepFileName({ company: "A/B", position: "Dev" })).toBe("Interview prep - A B - Dev.md");
    expect(interviewPrepFileName({ company: "", position: "" })).toBe("Interview prep.md");
  });

  it("keeps the brief with the applications, shared by every project", () => {
    expect(isGlobalDriveName("interviewPrep/abc.json")).toBe(true);
  });

  it("asks the research for cited sections and gives it the posting", () => {
    const prompt = buildResearchPrompt({ ...EMPTY_JOB, company: "Example Bank", position: "Backend Engineer", description: "x".repeat(20000) });
    expect(prompt).toContain("## Mission and vision");
    expect(prompt).toContain("\"company\": \"Example Bank\"");
    expect(prompt.length).toBeLessThan(12000);
  });
});
