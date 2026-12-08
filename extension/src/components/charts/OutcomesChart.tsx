import { useEffect, useMemo, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { useI18n } from "@/i18n/react";
import type { Application } from "@/types/application";
import { computeOutcomeStats, type OutcomePoint } from "@/features/applications/outcomes";

/**
 * What became of the applications sent: four running totals (sent,
 * confirmed by email, rejected, invited) and, bold on top, how many are
 * still in play — sent, neither rejected nor invited, nor stale (unanswered
 * for three weeks). Below it the ones in
 * play by how long they've waited, split into confirmed and the odd ones no
 * confirmation email ever came for.
 */

const COLORS = {
  sent: "#3274d9",
  confirmed: "#8f8f8f",
  rejected: "#e02f44",
  invited: "#56a64b",
  stale: "#9a9a9a",
  pending: "#ff9830",
  unconfirmed: "#ffcb7d",
  text: "#64748b",
  textStrong: "#0f172a",
  grid: "rgba(15, 23, 42, 0.07)",
};

const SERIES: { key: keyof Omit<OutcomePoint, "date" | "pendingUnconfirmed">; width: number; dash?: number[] }[] = [
  { key: "sent", width: 1.25 },
  { key: "confirmed", width: 1.25, dash: [4, 3] },
  { key: "rejected", width: 1.25 },
  { key: "invited", width: 1.25 },
  { key: "stale", width: 1.25, dash: [1, 3] },
  { key: "pending", width: 2.75 },
];

function toSeconds(iso: string): number {
  return new Date(`${iso}T00:00:00`).getTime() / 1000;
}

export function OutcomesChart({ applications }: { applications: Application[] }) {
  const { t, locale } = useI18n();
  const stats = useMemo(() => computeOutcomeStats(applications), [applications]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { series, waiting } = stats;

  const labels: Record<(typeof SERIES)[number]["key"], string> = {
    sent: t("outcomes.sent"),
    confirmed: t("outcomes.confirmed"),
    rejected: t("outcomes.rejected"),
    invited: t("outcomes.invited"),
    stale: t("outcomes.stale"),
    pending: t("outcomes.pending"),
  };

  useEffect(() => {
    if (!plotRef.current || series.length === 0) return;
    const dayFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
    const xs = series.map((p) => toSeconds(p.date));
    const plot = new uPlot(
      {
        width: 300,
        height: 170,
        padding: [8, 8, 0, 0],
        legend: { show: false },
        cursor: { points: { size: 6, width: 1.5, stroke: "#ffffff" }, drag: { x: false, y: false } },
        scales: {
          x: { time: true, range: (_u, min, max) => (min === max ? [min - 86400, max + 86400] : [min, max]) },
          y: { range: (_u, _min, max) => [0, Math.max(1, Math.ceil(max * 1.1))] },
        },
        hooks: { setCursor: [(u) => setHoverIdx(u.cursor.idx ?? null)] },
        series: [
          {},
          ...SERIES.map((s) => ({
            label: s.key,
            stroke: COLORS[s.key],
            width: s.width,
            dash: s.dash,
            points: { show: false },
            ...(s.key === "pending" ? { fill: `${COLORS.pending}22` } : {}),
          })),
        ],
        axes: [
          {
            stroke: COLORS.text,
            font: "10px system-ui, sans-serif",
            grid: { stroke: COLORS.grid, width: 1 },
            ticks: { show: false },
            size: 20,
            space: 48,
            values: (_u, splits) => splits.map((s) => dayFormat.format(new Date(s * 1000))),
          },
          {
            stroke: COLORS.text,
            font: "10px system-ui, sans-serif",
            grid: { stroke: COLORS.grid, width: 1 },
            ticks: { show: false },
            size: 34,
            incrs: [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000],
          },
        ],
      },
      [xs, ...SERIES.map((s) => series.map((p) => p[s.key]))],
      plotRef.current,
    );
    const resize = () => plot.setSize({ width: wrapRef.current?.clientWidth ?? 300, height: plot.height });
    resize();
    const observer = new ResizeObserver(resize);
    if (wrapRef.current) observer.observe(wrapRef.current);
    return () => {
      observer.disconnect();
      plot.destroy();
    };
  }, [series, locale]);

  if (series.length === 0) return <p className="text-xs text-muted-foreground">{t("outcomes.empty")}</p>;

  const shown = (hoverIdx !== null && series[hoverIdx]) || series[series.length - 1];
  const fullFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const maxBucket = Math.max(1, ...waiting.map((b) => b.confirmed + b.unconfirmed));
  const waitingTotal = waiting.reduce((sum, b) => sum + b.confirmed + b.unconfirmed, 0);

  return (
    <div className="flex flex-col gap-3 rounded-md border p-2 text-[11px]" style={{ color: COLORS.text }}>
      <div className="flex flex-col">
        <span className="pb-1 font-medium" style={{ color: COLORS.textStrong }}>
          {t("outcomes.title")}
        </span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pb-1 tabular-nums">
          <span className="w-full" style={{ color: COLORS.textStrong }}>
            {fullFormat.format(new Date(`${shown.date}T00:00:00`))}
          </span>
          {SERIES.map((s) => (
            <LegendItem key={s.key} color={COLORS[s.key]} label={labels[s.key]} value={shown[s.key]} strong={s.key === "pending"} dashed={!!s.dash} />
          ))}
        </div>
        <div ref={wrapRef} onMouseLeave={() => setHoverIdx(null)}>
          <div ref={plotRef} />
        </div>
        <p className="pt-1 text-[10px] opacity-80">
          {t("outcomes.pendingHint", { n: shown.pending, unconfirmed: shown.pendingUnconfirmed, stale: shown.stale })}
        </p>
      </div>

      <div className="flex flex-col gap-1 border-t pt-2">
        <span className="font-medium" style={{ color: COLORS.textStrong }}>
          {t("outcomes.waitingTitle", { n: waitingTotal })}
        </span>
        {waitingTotal === 0 ? (
          <span>{t("outcomes.nothingWaiting")}</span>
        ) : (
          waiting.map((b) => {
            const total = b.confirmed + b.unconfirmed;
            return (
              <div key={b.id} className="flex items-center gap-2 tabular-nums">
                <span className="w-16 shrink-0 text-right">{t(`outcomes.bucket.${b.id}` as "outcomes.bucket.0-1")}</span>
                <div className="flex h-3 flex-1">
                  <div style={{ width: `${(b.confirmed / maxBucket) * 100}%`, background: COLORS.pending }} title={t("outcomes.confirmedN", { n: b.confirmed })} />
                  <div style={{ width: `${(b.unconfirmed / maxBucket) * 100}%`, background: COLORS.unconfirmed }} title={t("outcomes.unconfirmedN", { n: b.unconfirmed })} />
                </div>
                <span className="w-6 shrink-0" style={{ color: total ? COLORS.textStrong : undefined }}>
                  {total}
                </span>
              </div>
            );
          })
        )}
        <div className="flex flex-wrap gap-x-3 pt-0.5">
          <LegendSwatch color={COLORS.pending} label={t("outcomes.withConfirmation")} />
          <LegendSwatch color={COLORS.unconfirmed} label={t("outcomes.withoutConfirmation")} />
        </div>
        {stats.stale > 0 && <p className="pt-1">{t("outcomes.staleNote", { n: stats.stale })}</p>}
        {(stats.medianDaysToRejection !== null || stats.medianDaysToInvitation !== null) && (
          <p className="pt-1">
            {stats.medianDaysToRejection !== null && t("outcomes.medianRejection", { n: stats.medianDaysToRejection })}
            {stats.medianDaysToRejection !== null && stats.medianDaysToInvitation !== null && " · "}
            {stats.medianDaysToInvitation !== null && t("outcomes.medianInvitation", { n: stats.medianDaysToInvitation })}
          </p>
        )}
      </div>
    </div>
  );
}

function LegendItem({ color, label, value, strong, dashed }: { color: string; label: string; value: number; strong?: boolean; dashed?: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <span
        className="inline-block w-3"
        style={{ borderTop: `${strong ? 3 : 2}px ${dashed ? "dashed" : "solid"} ${color}` }}
      />
      <span className={strong ? "font-medium" : undefined}>{label}</span>
      <span className="font-medium" style={{ color: COLORS.textStrong }}>
        {value}
      </span>
    </span>
  );
}

function LegendSwatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="inline-block h-2 w-2 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  );
}
