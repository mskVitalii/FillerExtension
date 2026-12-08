import type { InterviewPrep } from "@/types/interview-prep";
import type { Translate } from "@/i18n/core";

/** Section titles in the brief's own language, so the exported file reads like the tab. */
export interface InterviewPrepLabels {
  motivation: string;
  pitch: string;
  portfolio: string;
  company: string;
  mission: string;
  problems: string;
  products: string;
  facts: string;
  culture: string;
  techStack: string;
  keyTopics: string;
  prepare: string;
  questions: string;
  yourExperience: string;
  gap: string;
  behavioral: string;
  questionsToAsk: string;
  sources: string;
  research: string;
}

const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

/** The whole brief as one Markdown document — "Download" on the Interview prep tab. */
export function formatInterviewPrep(prep: InterviewPrep, l: InterviewPrepLabels): string {
  const m = prep.motivation;
  const parts: string[] = [
    `# ${[prep.position, prep.company].filter(Boolean).join(" — ")}`,
    [prep.domain, prep.url].filter(Boolean).join(" · "),
    `## ${l.motivation}`,
    m.why,
    m.missionLink && `**${l.mission}:** ${m.missionLink}`,
    m.problemLink && `**${l.problems}:** ${m.problemLink}`,
    m.portfolioMatches.length > 0 && `### ${l.portfolio}\n${list(m.portfolioMatches.map((p) => `**${p.experience}** — ${p.relevance}`))}`,
    m.pitch && `### ${l.pitch} (${m.pitchLanguage})\n> ${m.pitch.replace(/\n/g, "\n> ")}`,
    `## ${l.company}`,
    prep.companySummary,
    prep.mission && `**${l.mission}:** ${prep.mission}`,
    prep.problems.length > 0 && `### ${l.problems}\n${list(prep.problems.map((p) => `**${p.problem}** (${p.whoHasIt}) — ${p.whyItMatters}`))}`,
    prep.products.length > 0 && `### ${l.products}\n${list(prep.products.map((p) => `**${p.name}** — ${p.description}`))}`,
    prep.facts.length > 0 && `### ${l.facts}\n${list(prep.facts)}`,
    prep.culture.length > 0 && `### ${l.culture}\n${list(prep.culture)}`,
    prep.techStack.length > 0 && `## ${l.techStack}\n${list(prep.techStack.map((t) => `**${t.name}** (${t.category}, ${t.source}) — ${t.usage}`))}`,
    prep.keyTopics.length > 0 &&
      `## ${l.keyTopics}\n` +
        prep.keyTopics
          .map((topic) =>
            [
              `### ${topic.topic}`,
              topic.whyItMatters,
              `**${l.prepare}:**\n${list(topic.prepare)}`,
              `**${l.questions}:**\n${list(topic.questions)}`,
              `**${l.yourExperience}:** ${topic.yourExperience ?? l.gap}`,
            ].join("\n\n"),
          )
          .join("\n\n"),
    prep.behavioral.length > 0 && `## ${l.behavioral}\n${list(prep.behavioral.map((b) => `**${b.question}** — ${b.story}`))}`,
    prep.questionsToAsk.length > 0 && `## ${l.questionsToAsk}\n${list(prep.questionsToAsk)}`,
    prep.sources.length > 0 && `## ${l.sources}\n${list(prep.sources.map((s) => `[${s.title || s.url}](${s.url})`))}`,
    prep.research && `## ${l.research}\n${prep.research}`,
  ].filter((part): part is string => Boolean(part));
  return `${parts.join("\n\n")}\n`;
}

export function interviewPrepFileName(prep: Pick<InterviewPrep, "company" | "position">): string {
  const name = [prep.company, prep.position].filter(Boolean).join(" - ").replace(/[\\/:*?"<>|]+/g, " ").trim();
  return `Interview prep${name ? ` - ${name}` : ""}.md`;
}

/** Section titles for the Markdown export, in the UI language. */
export function prepLabels(t: Translate): InterviewPrepLabels {
  return {
    motivation: t("prep.motivation"),
    pitch: t("prep.pitch"),
    portfolio: t("prep.portfolio"),
    company: t("prep.company"),
    mission: t("prep.mission"),
    problems: t("prep.problems"),
    products: t("prep.products"),
    facts: t("prep.facts"),
    culture: t("prep.culture"),
    techStack: t("prep.techStack"),
    keyTopics: t("prep.keyTopics"),
    prepare: t("prep.prepare"),
    questions: t("prep.questions"),
    yourExperience: t("prep.yourExperience"),
    gap: t("prep.gap"),
    behavioral: t("prep.behavioral"),
    questionsToAsk: t("prep.questionsToAsk"),
    sources: t("prep.sources"),
    research: t("prep.research"),
  };
}
