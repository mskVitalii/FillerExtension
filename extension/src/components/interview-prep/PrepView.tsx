import { useState, type ReactNode } from "react";
import { BookOpen, Building2, Check, CircleAlert, CircleCheck, Copy, Cpu, ExternalLink, Globe, Link2, MessagesSquare, Quote, Sparkles, Target } from "lucide-react";
import type { Translate } from "@/i18n/core";
import { normalizePrep, type InterviewPrep, type InterviewTech } from "@/types/interview-prep";
import { cn } from "@/lib/utils";

/*
 * Pure (no chrome.*): the FillerAgent dashboard renders it too, passing a `t` over the extension's
 * own dictionaries (`translate(locale, key)` from @/i18n/core).
 *
 * A cheat sheet, not a page of prose: every section is a card with an icon and a title, short
 * items in tiles, chips and key–value rows, the secondary text muted, the topics folded.
 */

function Section({ id, icon: Icon, title, accent, children }: { id: string; icon: typeof Sparkles; title: string; accent?: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-3 rounded-lg border bg-background p-4", accent ? "border-primary/50 bg-primary/[0.03]" : "border-border")}>
      <h2 id={id} className="flex items-center gap-2 text-sm font-semibold">
        <span className={cn("flex size-6 items-center justify-center rounded-md", accent ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>
          <Icon className="size-3.5" />
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function SubTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{children}</h3>;
}

function Chip({ children, className, title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs", className)}>
      {children}
    </span>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {label}
    </button>
  );
}

const SOURCE_STYLE: Record<string, string> = {
  posting: "border-primary/50 bg-primary/10",
  research: "border-border bg-muted/40",
  inferred: "border-dashed border-border bg-transparent text-muted-foreground",
};

function byCategory(stack: InterviewTech[]): [string, InterviewTech[]][] {
  const groups = new Map<string, InterviewTech[]>();
  for (const tech of stack) groups.set(tech.category || "—", [...(groups.get(tech.category || "—") ?? []), tech]);
  return [...groups.entries()];
}

/** The brief itself — the extension's Interview prep tab and the FillerAgent dashboard's Interview tab. */
export function PrepView({ prep: stored, t }: { prep: InterviewPrep; t: Translate }) {
  const prep = normalizePrep(stored);
  const m = prep.motivation;
  const gaps = prep.keyTopics.filter((topic) => !topic.yourExperience).length;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <Section id="prep-motivation" icon={Sparkles} title={t("prep.motivation")} accent>
        {m.hooks.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
            {m.hooks.map((hook, i) => (
              <div key={i} className="flex flex-col gap-1 rounded-md border border-border bg-background p-3">
                {hook.title && <p className="font-medium leading-snug">{hook.title}</p>}
                <p className="text-[13px] leading-snug text-muted-foreground">{hook.text}</p>
              </div>
            ))}
          </div>
        )}
        {m.experience && (
          <p className="flex items-start gap-2 text-[13px]">
            <Link2 className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span>
              <span className="font-medium">{t("prep.bridge")}: </span>
              {m.experience}
            </span>
          </p>
        )}
        {m.pitch && (
          <figure className="flex flex-col gap-2 rounded-md border-l-2 border-primary bg-muted/40 px-3 py-2.5">
            <figcaption className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <Quote className="size-3.5 text-primary" /> {t("prep.pitch")}
                {m.pitchLanguage && <span className="font-normal text-muted-foreground">· {m.pitchLanguage}</span>}
              </span>
              <CopyButton text={m.pitch} label={t("prep.copy")} />
            </figcaption>
            <blockquote className="whitespace-pre-wrap leading-relaxed">{m.pitch}</blockquote>
          </figure>
        )}
      </Section>

      <Section id="prep-company" icon={Building2} title={t("prep.company")}>
        {(prep.summary || prep.domain) && (
          <div className="flex flex-col gap-1">
            {prep.domain && <span className="w-fit rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{prep.domain}</span>}
            {prep.summary && <p className="leading-snug">{prep.summary}</p>}
          </div>
        )}
        {prep.mission && (
          <p className="flex items-start gap-2 text-[13px]">
            <Target className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span>
              <span className="font-medium">{t("prep.mission")}: </span>
              <span className="italic">{prep.mission}</span>
            </span>
          </p>
        )}
        {prep.facts.length > 0 && (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[13px]">
            {prep.facts.map((f, i) => (
              <div key={i} className="contents">
                <dt className="text-muted-foreground">{f.label || "·"}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {prep.problems.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <SubTitle>{t("prep.problems")}</SubTitle>
            <ul className="flex flex-col gap-1.5">
              {prep.problems.map((p, i) => (
                <li key={i} className="flex flex-col gap-0.5 rounded-md bg-muted/30 px-2.5 py-1.5">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{p.problem}</span>
                    {p.forWhom && <span className="rounded bg-background px-1.5 text-[11px] text-muted-foreground ring-1 ring-border">{p.forWhom}</span>}
                  </span>
                  {p.detail && <span className="text-[13px] text-muted-foreground">{p.detail}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {prep.products.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <SubTitle>{t("prep.products")}</SubTitle>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {prep.products.map((p, i) => (
                <li key={i} className="text-[13px]">
                  <span className="font-medium">{p.name}</span>
                  {p.what && <span className="text-muted-foreground"> · {p.what}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {prep.culture.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <SubTitle>{t("prep.culture")}</SubTitle>
            <div className="flex flex-wrap gap-1.5">
              {prep.culture.map((c, i) => (
                <Chip key={i}>{c}</Chip>
              ))}
            </div>
          </div>
        )}
      </Section>

      {prep.site && (
        <Section id="prep-site" icon={Globe} title={t("prep.site")}>
          <div className="flex flex-col gap-1">
            <a href={prep.site.url} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline">
              {prep.site.url.replace(/^https?:\/\/(www\.)?/, "")} <ExternalLink className="size-3" />
            </a>
            {prep.site.positioning && <p className="font-medium leading-snug">{prep.site.positioning}</p>}
          </div>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[13px]">
            {prep.site.audience && (
              <div className="contents">
                <dt className="text-muted-foreground">{t("prep.siteAudience")}</dt>
                <dd>{prep.site.audience}</dd>
              </div>
            )}
            {prep.site.tone && (
              <div className="contents">
                <dt className="text-muted-foreground">{t("prep.siteTone")}</dt>
                <dd>{prep.site.tone}</dd>
              </div>
            )}
          </dl>
          {prep.site.proof.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {prep.site.proof.map((p, i) => (
                <Chip key={i}>{p}</Chip>
              ))}
            </div>
          )}
          {prep.site.takeaways.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <SubTitle>{t("prep.siteTakeaways")}</SubTitle>
              <ul className="flex flex-col gap-1">
                {prep.site.takeaways.map((x, i) => (
                  <li key={i} className="flex items-start gap-2 text-[13px]">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    {x}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>
      )}

      {prep.techStack.length > 0 && (
        <Section id="prep-stack" icon={Cpu} title={t("prep.techStack")}>
          <div className="flex flex-col gap-2">
            {byCategory(prep.techStack).map(([category, techs]) => (
              <div key={category} className="flex flex-wrap items-baseline gap-1.5">
                <span className="w-24 shrink-0 text-xs text-muted-foreground">{category}</span>
                {techs.map((tech, i) => (
                  <Chip key={i} className={SOURCE_STYLE[tech.source]} title={[tech.usage, t(`prep.source.${tech.source}`)].filter(Boolean).join(" · ")}>
                    {tech.name}
                  </Chip>
                ))}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">{t("prep.stackLegend")}</p>
        </Section>
      )}

      {prep.keyTopics.length > 0 && (
        <Section id="prep-topics" icon={BookOpen} title={t("prep.keyTopics")}>
          <p className="text-xs text-muted-foreground">
            {gaps > 0 ? t("prep.gapsCount", { gaps, total: prep.keyTopics.length }) : t("prep.allCovered")}
          </p>
          <div className="flex flex-col gap-1.5">
            {prep.keyTopics.map((topic, i) => (
              <details key={i} className="group rounded-md border border-border" open={i === 0}>
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 hover:bg-muted/50">
                  {topic.yourExperience ? <CircleCheck className="size-4 shrink-0 text-emerald-600" /> : <CircleAlert className="size-4 shrink-0 text-amber-600" />}
                  <span className="flex-1 font-medium">{topic.topic}</span>
                  <span className="text-[11px] text-muted-foreground">{topic.yourExperience ? t("prep.covered") : t("prep.gap")}</span>
                </summary>
                <div className="flex flex-col gap-2.5 border-t border-border px-3 py-2.5">
                  {topic.whyItMatters && <p className="text-[13px] text-muted-foreground">{topic.whyItMatters}</p>}
                  {topic.prepare.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <SubTitle>{t("prep.prepare")}</SubTitle>
                      <div className="flex flex-wrap gap-1.5">
                        {topic.prepare.map((p, j) => (
                          <Chip key={j}>{p}</Chip>
                        ))}
                      </div>
                    </div>
                  )}
                  {topic.questions.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <SubTitle>{t("prep.questions")}</SubTitle>
                      <ol className="flex list-decimal flex-col gap-1 pl-5 text-[13px]">
                        {topic.questions.map((q, j) => (
                          <li key={j}>{q}</li>
                        ))}
                      </ol>
                    </div>
                  )}
                  <p className={cn("rounded-md px-2.5 py-1.5 text-[13px]", topic.yourExperience ? "bg-emerald-500/10" : "bg-amber-500/10")}>
                    <span className="font-medium">{t("prep.yourExperience")}: </span>
                    {topic.yourExperience ?? t("prep.gapHint")}
                  </p>
                </div>
              </details>
            ))}
          </div>
        </Section>
      )}

      {prep.behavioral.length > 0 && (
        <Section id="prep-behavioral" icon={MessagesSquare} title={t("prep.behavioral")}>
          <ul className="flex flex-col gap-2">
            {prep.behavioral.map((b, i) => (
              <li key={i} className="flex flex-col gap-0.5 border-l-2 border-border pl-3">
                <span className="font-medium leading-snug">{b.question}</span>
                <span className="text-[13px] text-muted-foreground">{b.story}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {(prep.sources.length > 0 || prep.research) && (
        <details className="rounded-lg border border-border px-4 py-2.5 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {t("prep.sources")} · {prep.sources.length}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {prep.sources.map((s, i) => (
              <li key={i}>
                <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
                  {s.title || s.url} <ExternalLink className="size-3" />
                </a>
              </li>
            ))}
          </ul>
          {prep.research && (
            <details className="mt-2">
              <summary className="cursor-pointer text-muted-foreground">{t("prep.research")}</summary>
              <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-[11px]">{prep.research}</pre>
            </details>
          )}
        </details>
      )}
    </div>
  );
}
