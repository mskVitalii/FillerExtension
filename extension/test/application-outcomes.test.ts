import { describe, expect, it } from "vitest";
import { applicationOutcome, computeOutcomeStats } from "@/features/applications/outcomes";
import type { Application, ApplicationMail } from "@/types/application";

function app(id: string, sent: string, extra: Partial<Application> = {}, mails: Partial<ApplicationMail>[] = []): Application {
  return {
    id,
    company: id,
    position: "Dev",
    url: `https://x/${id}`,
    job: {} as Application["job"],
    coverLetter: "",
    createdAt: `${sent}T10:00:00`,
    updatedAt: `${sent}T10:00:00`,
    status: "applied",
    correspondence: mails.map((m, i) => ({ id: `${id}-${i}`, direction: "in", from: "hr", subject: "", text: "", at: "", ...m })),
    ...extra,
  };
}

const NOW = new Date("2026-03-10T12:00:00").getTime();

describe("application outcomes", () => {
  it("skips drafts nobody answered", () => {
    expect(applicationOutcome(app("a", "2026-03-01", { status: "draft" }))).toBeNull();
  });

  it("dates a hand-set status from updatedAt when no email tags it", () => {
    const o = applicationOutcome(app("a", "2026-03-01", { status: "rejected", updatedAt: "2026-03-05T09:00:00" }))!;
    expect(new Date(o.rejectedAt!).getDate()).toBe(5);
  });

  it("builds running totals and the still-in-play line", () => {
    const apps = [
      app("confirmed", "2026-03-01", {}, [{ tag: "confirmation", at: "2026-03-01T11:00:00" }]),
      app("rejected", "2026-03-01", {}, [
        { tag: "confirmation", at: "2026-03-01T11:00:00" },
        { tag: "rejection", at: "2026-03-04T09:00:00" },
      ]),
      app("invited", "2026-03-02", { status: "interview" }, [{ tag: "interview", at: "2026-03-06T09:00:00" }]),
      app("silent", "2026-03-08"),
    ];
    const { series, waiting, medianDaysToRejection, medianDaysToInvitation } = computeOutcomeStats(apps, NOW);
    expect(series[0]).toMatchObject({ date: "2026-03-01", sent: 2, confirmed: 2, pending: 2 });
    expect(series.find((p) => p.date === "2026-03-04")).toMatchObject({ sent: 3, rejected: 1, pending: 2, pendingUnconfirmed: 1 });
    expect(series[series.length - 1]).toMatchObject({ date: "2026-03-10", sent: 4, rejected: 1, invited: 1, pending: 2, pendingUnconfirmed: 1 });
    // "confirmed" waited 9 days, "silent" 2.
    expect(waiting.find((b) => b.id === "8-14")).toMatchObject({ confirmed: 1, unconfirmed: 0 });
    expect(waiting.find((b) => b.id === "2-3")).toMatchObject({ confirmed: 0, unconfirmed: 1 });
    expect(medianDaysToRejection).toBe(3);
    expect(medianDaysToInvitation).toBe(4);
  });

  it("drops an application left unanswered for three weeks out of the in-play line", () => {
    const apps = [
      app("old", "2026-02-10", {}, [{ tag: "confirmation", at: "2026-02-10T11:00:00" }]),
      app("edge", "2026-02-17"),
      app("young", "2026-02-18"),
    ];
    const { series, waiting, stale } = computeOutcomeStats(apps, NOW);
    expect(series.find((p) => p.date === "2026-03-02")).toMatchObject({ sent: 3, stale: 0, pending: 3 });
    expect(series.find((p) => p.date === "2026-03-03")).toMatchObject({ stale: 1, pending: 2 });
    expect(series[series.length - 1]).toMatchObject({ date: "2026-03-10", stale: 2, pending: 1, pendingUnconfirmed: 1 });
    expect(stale).toBe(2);
    expect(waiting.find((b) => b.id === "15-21")).toMatchObject({ confirmed: 0, unconfirmed: 1 });
    expect(waiting.reduce((n, b) => n + b.confirmed + b.unconfirmed, 0)).toBe(1);
  });
});
