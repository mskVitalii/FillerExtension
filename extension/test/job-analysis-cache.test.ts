import { describe, expect, it, vi } from "vitest";
import { EMPTY_JOB, type Job, type JobBrief } from "@/types/job";

const store = new Map<string, unknown>();
const area = {
  get: async (keys?: string | string[] | null) => {
    const list = keys == null ? [...store.keys()] : Array.isArray(keys) ? keys : [keys];
    return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
  },
  set: async (items: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
  },
  remove: async () => undefined,
};
vi.stubGlobal("chrome", {
  storage: { local: area, sync: area, onChanged: { addListener: () => undefined, removeListener: () => undefined } },
});

const cache = await import("@/features/job-extraction/analysis-cache");

const job: Job = { ...EMPTY_JOB, url: "https://jobs.example.com/1", position: "Backend Engineer", company: "Acme", description: "Go, Postgres." };
const brief: JobBrief = { language: { postingLanguages: ["en"], requirements: [] }, keywords: [], contact: null };

describe("job analysis cache", () => {
  it("returns the brief and analysis saved for the same posting", async () => {
    await cache.saveBrief(job, brief);
    await cache.saveAnalysis(job, { keyRequirements: ["Go"], relevantExperienceHints: [], suggestedTone: "", suggestedFocus: "" });
    expect(await cache.getCachedBrief({ ...job })).toEqual(brief);
    expect((await cache.getCachedAnalysis(job))?.keyRequirements).toEqual(["Go"]);
  });

  it("an edited posting under the same URL is analysed anew", async () => {
    await cache.saveBrief(job, brief);
    expect(await cache.getCachedBrief({ ...job, description: "Rust now." })).toBeUndefined();
  });
});
