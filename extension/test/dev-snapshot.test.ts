import { beforeEach, describe, expect, it } from "vitest";
import { autofillDocument } from "@/features/autofill/engine";
import { buildFormSnapshot } from "@/features/autofill/dev-snapshot";
import { startTrace, stopTrace } from "@/features/autofill/dev-trace";
import { listLooksPartial, snapshotWarnings } from "@/features/dev-mode/snapshots";
import { loadFixture } from "./load-fixture";
import { testProfile } from "./fixtures";

/**
 * Developer mode's form snapshot: every field with its label, options and what the Autofill did,
 * plus the probe that scrolls a dropdown to the end to see whether more options load.
 */
describe("form snapshot after an Autofill", () => {
  beforeEach(() => {
    loadFixture();
  });

  it("lists the fields with the run's outcome, label, native options and a static styled copy", async () => {
    startTrace();
    await autofillDocument(testProfile());
    const snapshot = await buildFormSnapshot({ trigger: "autofill", probe: false, traces: stopTrace() });

    expect(snapshot.fields.length).toBeGreaterThan(5);
    const email = snapshot.fields.find((f) => f.name === "email");
    expect(email?.trace?.outcome).toBe("filled");
    expect(email?.value).toBe(testProfile().email);
    expect(email?.html).toContain("<input");
    expect(email?.html).not.toMatch(/<script/i);
    expect(email?.html).not.toMatch(/\son\w+=/i);

    const select = snapshot.fields.find((f) => f.tag === "select" && (f.options?.length ?? 0) > 1);
    expect(select?.options?.some((o) => o.selected)).toBe(true);
    // Fields the run never touched carry no trace.
    expect(snapshot.fields.some((f) => !f.trace)).toBe(true);
  });

  it("a snapshot taken without a run has no traces and never stores a password", async () => {
    document.body.insertAdjacentHTML("beforeend", '<label for="pw">Password</label><input id="pw" type="password" value="hunter2">');
    const snapshot = await buildFormSnapshot({ trigger: "manual", probe: false });
    expect(snapshot.fields.every((f) => f.trace === undefined)).toBe(true);
    const pw = snapshot.fields.find((f) => f.id === "pw");
    expect(pw?.value).toBe("••••");
    expect(pw?.html).not.toContain("hunter2");
  });
});

/** A combobox whose list renders 10 rows and loads 10 more each time it's scrolled to the bottom. */
function mountScrollLoadingCombobox(total = 25): HTMLInputElement {
  document.body.innerHTML = `
    <label for="nat">Nationality</label>
    <input id="nat" role="combobox" aria-autocomplete="list" aria-controls="nat-list" aria-expanded="false">
    <ul id="nat-list" role="listbox"></ul>`;
  const input = document.querySelector<HTMLInputElement>("#nat")!;
  const list = document.querySelector<HTMLElement>("#nat-list")!;
  let shown = 0;
  let top = 0;
  const more = () => {
    const next = Math.min(total, shown + 10);
    for (let i = shown; i < next; i++) {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.setAttribute("aria-setsize", String(total));
      li.textContent = `Country ${i + 1}`;
      list.append(li);
    }
    shown = next;
  };
  Object.defineProperty(list, "clientHeight", { get: () => 300 });
  Object.defineProperty(list, "scrollHeight", { get: () => shown * 40 });
  Object.defineProperty(list, "scrollTop", {
    get: () => top,
    set: (v: number) => {
      top = Math.min(v, Math.max(0, shown * 40 - 300));
    },
  });
  list.addEventListener("scroll", () => {
    if (top + 300 >= shown * 40 - 2) more();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && shown === 0) {
      more();
      input.setAttribute("aria-expanded", "true");
    }
    if (e.key === "Escape") {
      list.innerHTML = "";
      shown = 0;
      top = 0;
      input.setAttribute("aria-expanded", "false");
    }
  });
  return input;
}

describe("dropdown probe", () => {
  it("scrolls the list to the end and reports the rows that only loaded on scroll", async () => {
    mountScrollLoadingCombobox(25);
    const snapshot = await buildFormSnapshot({ trigger: "manual", probe: true });
    const field = snapshot.fields.find((f) => f.id === "nat")!;
    expect(field.probe?.rows).toBe(10);
    expect(field.probe?.setSize).toBe(25);
    expect(field.probe?.scrollable).toBe(true);
    expect(field.probe?.afterScroll?.rows).toBe(25);
    expect(field.probe?.options).toContain("Country 25");
    expect(listLooksPartial(field)).toBe(true);
    expect(snapshotWarnings(snapshot).lazyLists).toBe(1);
    // Closed again afterwards.
    expect(document.querySelectorAll('[role="option"]').length).toBe(0);
  }, 15_000);
});
