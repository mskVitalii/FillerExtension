import { useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import type { Translate } from "@/i18n/core";
import { Card, CardContent } from "@/components/ui/card";
import type { InterviewPrep } from "@/types/interview-prep";
import { cn } from "@/lib/utils";

/*
 * Pure (no chrome.*): the FillerAgent dashboard renders it too, passing a `t` over the extension's
 * own dictionaries (`translate(locale, key)` from @/i18n/core).
 */

function Section({ id, title, children, className }: { id: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id}>
      <Card className={className}>
        <CardContent className="flex flex-col gap-2 p-3">
          <h2 id={id} className="text-sm font-semibold">
            {title}
          </h2>
          {children}
        </CardContent>
      </Card>
    </section>
  );
}

function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-4 text-xs">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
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
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {label}
    </button>
  );
}

const SOURCE_STYLE: Record<string, string> = {
  posting: "border-primary/40 bg-primary/5",
  research: "border-border bg-muted/40",
  inferred: "border-dashed border-border",
};

/** The brief itself — the extension's Interview prep tab and the FillerAgent dashboard's Interview tab. */
export function PrepView({ prep, t }: { prep: InterviewPrep; t: Translate }) {
  const m = prep.motivation;
  return (
    <div className="flex flex-col gap-3">
      <Section id="prep-motivation" title={t("prep.motivation")} className="border-primary/40">
        <p className="text-xs">{m.why}</p>
        {m.missionLink && (
          <p className="text-xs">
            <span className="font-medium">{t("prep.mission")}: </span>
            {m.missionLink}
          </p>
        )}
        {m.problemLink && (
          <p className="text-xs">
            <span className="font-medium">{t("prep.problems")}: </span>
            {m.problemLink}
          </p>
        )}
        {m.portfolioMatches.length > 0 && (
          <>
            <h3 className="text-xs font-semibold">{t("prep.portfolio")}</h3>
            <Bullets
              items={m.portfolioMatches.map((p) => (
                <>
                  <span className="font-medium">{p.experience}</span> — {p.relevance}
                </>
              ))}
            />
          </>
        )}
        {m.pitch && (
          <div className="flex flex-col gap-1 rounded-md bg-muted/50 p-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold">
                {t("prep.pitch")} <span className="font-normal text-muted-foreground">({m.pitchLanguage})</span>
              </h3>
              <CopyButton text={m.pitch} label={t("prep.copy")} />
            </div>
            <p className="whitespace-pre-wrap text-xs">{m.pitch}</p>
          </div>
        )}
      </Section>

      <Section id="prep-company" title={t("prep.company")}>
        {prep.domain && <p className="text-xs text-muted-foreground">{prep.domain}</p>}
        <p className="text-xs">{prep.companySummary}</p>
        {prep.mission && (
          <p className="text-xs">
            <span className="font-medium">{t("prep.mission")}: </span>
            {prep.mission}
          </p>
        )}
        {prep.problems.length > 0 && (
          <>
            <h3 className="text-xs font-semibold">{t("prep.problems")}</h3>
            <Bullets
              items={prep.problems.map((p) => (
                <>
                  <span className="font-medium">{p.problem}</span> <span className="text-muted-foreground">({p.whoHasIt})</span> — {p.whyItMatters}
                </>
              ))}
            />
          </>
        )}
        {prep.products.length > 0 && (
          <>
            <h3 className="text-xs font-semibold">{t("prep.products")}</h3>
            <Bullets
              items={prep.products.map((p) => (
                <>
                  <span className="font-medium">{p.name}</span> — {p.description}
                </>
              ))}
            />
          </>
        )}
        {prep.facts.length > 0 && (
          <>
            <h3 className="text-xs font-semibold">{t("prep.facts")}</h3>
            <Bullets items={prep.facts} />
          </>
        )}
        {prep.culture.length > 0 && (
          <>
            <h3 className="text-xs font-semibold">{t("prep.culture")}</h3>
            <Bullets items={prep.culture} />
          </>
        )}
      </Section>

      {prep.techStack.length > 0 && (
        <Section id="prep-stack" title={t("prep.techStack")}>
          <ul className="flex flex-col gap-1">
            {prep.techStack.map((tech, i) => (
              <li key={i} className="flex items-start gap-2 text-xs">
                <span
                  className={cn("shrink-0 rounded border px-1.5 py-0.5 font-medium", SOURCE_STYLE[tech.source])}
                  title={t(`prep.source.${tech.source}`)}
                >
                  {tech.name}
                </span>
                <span className="text-muted-foreground">
                  {tech.category}
                  {tech.usage && ` — ${tech.usage}`}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">{t("prep.stackLegend")}</p>
        </Section>
      )}

      {prep.keyTopics.length > 0 && (
        <Section id="prep-topics" title={t("prep.keyTopics")}>
          <p className="text-[11px] text-muted-foreground">{t("prep.keyTopicsHint")}</p>
          <div className="flex flex-col gap-1">
            {prep.keyTopics.map((topic, i) => (
              <details key={i} className="rounded-md border border-border" open={i === 0}>
                <summary className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-xs font-medium hover:bg-muted">
                  <span>{topic.topic}</span>
                  <span
                    className={cn(
                      "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-normal",
                      topic.yourExperience ? "bg-emerald-500/10 text-emerald-700" : "bg-amber-500/10 text-amber-700",
                    )}
                  >
                    {topic.yourExperience ? t("prep.covered") : t("prep.gap")}
                  </span>
                </summary>
                <div className="flex flex-col gap-2 px-2 pb-2 text-xs">
                  <p>{topic.whyItMatters}</p>
                  <div>
                    <p className="font-medium">{t("prep.prepare")}</p>
                    <Bullets items={topic.prepare} />
                  </div>
                  <div>
                    <p className="font-medium">{t("prep.questions")}</p>
                    <Bullets items={topic.questions} />
                  </div>
                  <p>
                    <span className="font-medium">{t("prep.yourExperience")}: </span>
                    {topic.yourExperience ?? <span className="text-muted-foreground">{t("prep.gapHint")}</span>}
                  </p>
                </div>
              </details>
            ))}
          </div>
        </Section>
      )}

      {prep.behavioral.length > 0 && (
        <Section id="prep-behavioral" title={t("prep.behavioral")}>
          <Bullets
            items={prep.behavioral.map((b) => (
              <>
                <span className="font-medium">{b.question}</span>
                <br />
                <span className="text-muted-foreground">{b.story}</span>
              </>
            ))}
          />
        </Section>
      )}

      {prep.questionsToAsk.length > 0 && (
        <Section id="prep-ask" title={t("prep.questionsToAsk")}>
          <Bullets items={prep.questionsToAsk} />
        </Section>
      )}

      {(prep.sources.length > 0 || prep.research) && (
        <Section id="prep-sources" title={t("prep.sources")}>
          {prep.sources.length > 0 && (
            <ul className="flex flex-col gap-1 text-xs">
              {prep.sources.map((s, i) => (
                <li key={i}>
                  <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
                    {s.title || s.url} <ExternalLink className="h-3 w-3" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {prep.research && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">{t("prep.research")}</summary>
              <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-[11px]">{prep.research}</pre>
            </details>
          )}
        </Section>
      )}
    </div>
  );
}
