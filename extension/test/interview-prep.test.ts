import { describe, expect, it } from "vitest";
import { buildResearchPrompt, cleanBrief, companyWebsite } from "@/features/openai/interview-prep";
import { isGlobalDriveName } from "@/features/projects/registry";
import { normalizePrep, type InterviewPrep } from "@/types/interview-prep";
import { EMPTY_JOB } from "@/types/job";

describe("interview prep", () => {
  it("keeps the brief with the applications, shared by every project", () => {
    expect(isGlobalDriveName("interviewPrep/abc.json")).toBe(true);
  });

  it("asks the research for the website line and cited sections, with the posting", () => {
    const prompt = buildResearchPrompt({ ...EMPTY_JOB, company: "Example Bank", position: "Backend Engineer", description: "x".repeat(20000) });
    expect(prompt).toContain("Website: https://...");
    expect(prompt).toContain("## Mission and vision");
    expect(prompt).toContain('"company": "Example Bank"');
    expect(prompt.length).toBeLessThan(12000);
  });

  it("finds the company's own site: the research's line, else the posting's host unless it's a board or an ATS", () => {
    expect(companyWebsite("Website: https://www.nyris.io/en/\n## Mission", "https://nyris.jobs.personio.de/job/1")).toBe("https://www.nyris.io");
    expect(companyWebsite("**Website:** https://acme.com", "")).toBe("https://acme.com");
    expect(companyWebsite("no line", "https://careers.acme.de/jobs/42")).toBe("https://careers.acme.de");
    expect(companyWebsite("no line", "https://boards.greenhouse.io/acme/jobs/1")).toBeNull();
    expect(companyWebsite("Website: https://www.linkedin.com/company/acme", "https://acme.recruitee.com/o/dev")).toBeNull();
  });

  it("puts every text of the brief through the letter's dash rule, URLs untouched", () => {
    const cleaned = cleanBrief({ a: "Поиск — это быстро", list: ["one — two"], url: "https://a.b/c—d", n: null });
    expect(cleaned).toEqual({ a: "Поиск, это быстро", list: ["one, two"], url: "https://a.b/c—d", n: null });
  });

  it("reads a brief from before version 2 in the current shape", () => {
    const old = {
      id: "x",
      url: "",
      company: "nyris",
      position: "Dev",
      locale: "ru",
      generatedAt: "2026-12-08T10:00:00.000Z",
      domain: "Visual search",
      companySummary: "Visual product search.",
      mission: "Find anything",
      problems: [{ problem: "Parts", whoHasIt: "Engineers", whyItMatters: "Downtime" }],
      products: [{ name: "API", description: "Search API" }],
      facts: ["Founded 2015"],
      culture: [],
      techStack: [],
      keyTopics: [],
      motivation: { why: "Why", missionLink: "Mission", problemLink: "", portfolioMatches: [{ experience: "OZON", relevance: "search" }], pitch: "Hi", pitchLanguage: "English" },
      behavioral: [],
      questionsToAsk: ["?"],
      sources: [],
      research: "",
    } as unknown as InterviewPrep;
    const p = normalizePrep(old);
    expect(p.version).toBe(2);
    expect(p.summary).toBe("Visual product search.");
    expect(p.problems[0]).toEqual({ problem: "Parts", forWhom: "Engineers", detail: "Downtime" });
    expect(p.products[0]).toEqual({ name: "API", what: "Search API" });
    expect(p.facts[0]).toEqual({ label: "", value: "Founded 2015" });
    expect(p.motivation).toEqual({ hooks: [{ title: "", text: "Why" }, { title: "", text: "Mission" }], experience: "OZON: search", pitch: "Hi", pitchLanguage: "English" });
    expect(p.site).toBeNull();
  });
});
