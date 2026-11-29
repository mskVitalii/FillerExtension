import { describe, expect, it } from "vitest";
import { merge3 } from "@/features/storage/merge3";
import type { FaqEntry, LanguageLevel } from "@/types/profile";

const faq = (id: string, question: string, answer: string): FaqEntry => ({ id, question, answer });

describe("merge3 — the three-way merge every Drive write does", () => {
  const zip = faq("a", "ZIP code", "09126");
  const street = faq("b", "Street Name", "Vettersstrasse");
  const huawei = faq("c", "Employed by Huawei?", "No");

  it("an entry deleted elsewhere stays deleted though this device's copy still has it", () => {
    const base = [zip, street, huawei];
    const remote = [zip, huawei]; // the app deleted "Street Name"
    const local = [zip, street, huawei, faq("d", "Notice period", "1 month")]; // stale cache + a new answer
    expect(merge3(base, local, remote)).toEqual([zip, huawei, faq("d", "Notice period", "1 month")]);
  });

  it("an entry deleted here is removed from Drive, and Drive's other changes are kept", () => {
    const base = [zip, street];
    const remote = [zip, { ...street, answer: "Vettersstr." }, huawei];
    const local = [street];
    expect(merge3(base, local, remote)).toEqual([{ ...street, answer: "Vettersstr." }, huawei]);
  });

  it("an entry edited here but deleted elsewhere is kept with the edit", () => {
    expect(merge3([zip, street], [zip, { ...street, answer: "New" }], [zip])).toEqual([zip, { ...street, answer: "New" }]);
  });

  it("the same entry edited on both sides: this device's edit wins", () => {
    expect(merge3([zip], [{ ...zip, answer: "10115" }], [{ ...zip, answer: "20095" }])).toEqual([{ ...zip, answer: "10115" }]);
  });

  it("without a base it's a union and deletes nothing", () => {
    expect(merge3(undefined, [zip], [street])).toEqual([street, zip]);
  });

  it("nothing changed here: Drive's copy is taken as is", () => {
    expect(merge3([zip, street], [zip, street], [huawei])).toEqual([huawei]);
  });

  it("language levels merge per language", () => {
    const de: LanguageLevel = { language: "German", level: "B2" };
    const en: LanguageLevel = { language: "English", level: "C1" };
    const fr: LanguageLevel = { language: "French", level: "A2" };
    expect(merge3([de, en], [en], [de, en, fr])).toEqual([en, fr]);
  });

  it("objects merge per field: different fields edited on each side both survive", () => {
    const base = { firstName: "Ada", city: "Chemnitz", phone: "1" };
    expect(merge3(base, { ...base, city: "Berlin" }, { ...base, phone: "2" })).toEqual({ firstName: "Ada", city: "Berlin", phone: "2" });
  });

  it("a library's items merge by id and its activeId by value", () => {
    const base = { items: [{ id: "x", name: "X" }, { id: "y", name: "Y" }], activeId: "x" };
    const remote = { items: [{ id: "x", name: "X" }], activeId: "x" };
    const local = { items: [...base.items, { id: "z", name: "Z" }], activeId: "z" };
    expect(merge3(base, local, remote)).toEqual({ items: [{ id: "x", name: "X" }, { id: "z", name: "Z" }], activeId: "z" });
  });
});
