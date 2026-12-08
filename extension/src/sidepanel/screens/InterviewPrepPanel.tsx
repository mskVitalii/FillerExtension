import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Copy, Download, ExternalLink, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useI18n } from "@/i18n/react";
import type { Translate } from "@/i18n/core";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AiErrorMessage } from "@/components/AiErrorMessage";
import { sendMessage, type MessageOf } from "@/types/messages";
import type { Job } from "@/types/job";
import type { InterviewPrep, InterviewPrepRun } from "@/types/interview-prep";
import {
  getInterviewPrep,
  getInterviewPrepRun,
  interviewPrepId,
  watchInterviewPrepRun,
} from "@/features/interview-prep/repository";
import { formatInterviewPrep, interviewPrepFileName, type InterviewPrepLabels } from "@/features/interview-prep/markdown";
import { downloadFile } from "@/features/pdf/export";
import { cn } from "@/lib/utils";

interface InterviewPrepPanelProps {
  /** The posting to prepare for: the one open in the main view, or a saved application's. */
  job: Job;
  hasApiKey: boolean;
  onBack: () => void;
  onRequestApiKey: () => void;
}

/** A run the background stopped tracking (worker killed mid-call) must not spin forever. */
const STALE_RUN_MS = 10 * 60_000;

function isLive(run: InterviewPrepRun | undefined): boolean {
  return run?.status === "running" && Date.now() - run.startedAt < STALE_RUN_MS;
}

function labels(t: Translate): InterviewPrepLabels {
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

/**
 * Interview prep tab: web research on the company (mission, problems, products, stack), the
 * subjects this kind of role in this domain is probed on, and a motivation block grounded in the
 * company's mission and problems plus the user's own portfolio. Runs in the background and is
 * kept with the posting's application, so it's there again after the interview invite arrives.
 */
export function InterviewPrepPanel({ job: sourceJob, hasApiKey, onBack, onRequestApiKey }: InterviewPrepPanelProps) {
  const { t, locale } = useI18n();
  const [job, setJob] = useState<Job | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [prep, setPrep] = useState<InterviewPrep | null>(null);
  const [run, setRun] = useState<InterviewPrepRun | undefined>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const sourceKey = `${sourceJob.url}|${sourceJob.company}|${sourceJob.position}`;
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      const resolved = sourceJob;
      const hasJob = Boolean(resolved.company || resolved.position);
      const prepId = hasJob ? await interviewPrepId(resolved) : null;
      const [saved, current] = prepId ? await Promise.all([getInterviewPrep(prepId), getInterviewPrepRun(prepId)]) : [null, undefined];
      if (cancelled) return;
      setJob(hasJob ? resolved : null);
      setId(prepId);
      setPrep(saved);
      setRun(current);
      if (current?.status === "error" && !saved) setError(current.error ?? "");
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // `sourceKey` stands for `sourceJob`: the same posting may arrive as a new object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  // The background writes the run as it goes — a panel reopened mid-research follows it to the end.
  useEffect(() => {
    if (!id) return;
    return watchInterviewPrepRun(id, (next) => {
      setRun(next);
      if (next?.status === "done") void getInterviewPrep(id).then((saved) => saved && setPrep(saved));
      if (next?.status === "error") setError(next.error ?? "");
    });
  }, [id]);

  async function handlePrepare() {
    if (!job) return;
    if (!hasApiKey) {
      onRequestApiKey();
      return;
    }
    setError("");
    setRun({ status: "running", stage: "research", startedAt: Date.now() });
    try {
      const result = await sendMessage<MessageOf<"INTERVIEW_PREP_RESULT">>({ type: "PREPARE_INTERVIEW", job, locale });
      setPrep(result.prep);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      // The background's own `done`/`error` write normally lands first; this covers a lost one.
      setRun((current) => (current?.status === "running" ? undefined : current));
    }
  }

  async function handleDownload() {
    if (!prep) return;
    const markdown = formatInterviewPrep(prep, labels(t));
    await downloadFile(new File([markdown], interviewPrepFileName(prep), { type: "text/markdown" }));
  }

  const running = isLive(run);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <button onClick={onBack} className="flex w-fit items-center gap-1 text-sm text-muted-foreground">
          <ArrowLeft className="h-4 w-4" /> {t("common.back")}
        </button>
        <h1 className="text-base font-semibold">{t("nav.interviewPrep")}</h1>
        <span />
      </div>

      {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}

      {!loading && !job && <p className="text-sm text-muted-foreground">{t("prep.noJob")}</p>}

      {!loading && job && (
        <div className="flex flex-col gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{job.position || "—"}</p>
            <p className="truncate text-xs text-muted-foreground">{job.company || "—"}</p>
          </div>
          {!prep && !running && <p className="text-xs text-muted-foreground">{t("prep.intro")}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void handlePrepare()} disabled={running}>
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : prep ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
              {prep ? t("prep.regenerate") : t("prep.start")}
            </Button>
            {prep && (
              <Button size="sm" variant="outline" onClick={() => void handleDownload()}>
                <Download className="h-3.5 w-3.5" /> {t("prep.download")}
              </Button>
            )}
            {prep && !running && (
              <span className="text-xs text-muted-foreground">
                {t("prep.generatedAt", { date: new Date(prep.generatedAt).toLocaleDateString(locale) })}
              </span>
            )}
          </div>
          {running && (
            <p role="status" className="text-xs text-muted-foreground">
              {run?.stage === "analysis" ? t("prep.stageAnalysis") : t("prep.stageResearch")}
            </p>
          )}
          {error && <AiErrorMessage text={error} />}
        </div>
      )}

      {prep && <PrepView prep={prep} t={t} />}
    </div>
  );
}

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

function PrepView({ prep, t }: { prep: InterviewPrep; t: Translate }) {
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
