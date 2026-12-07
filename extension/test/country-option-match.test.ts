import { describe, expect, it } from "vitest";
import { countryOf, countryOptionIndex } from "@/features/autofill/country-names";
import { bestVariantMatch } from "@/features/autofill/combobox";
import { fillElement } from "@/features/autofill/native-setter";
import { nameVariants } from "@/features/autofill/country-names";

/**
 * The settings' country ("Germany") against a country list that spells it another way — FillerAgent
 * runs asked the applicant which option to pick on "Land des aktuellen Wohnsitzes" (SuccessFactors),
 * hibob's "Country" and SmartRecruiters' "Ländercode (Deutschland +49)", although the answer was
 * always Germany.
 */
describe("country option matching", () => {
  it.each([
    ["Deutschland"],
    ["DE"],
    ["DEU"],
    ["Germany (+49)"],
    ["🇩🇪 Deutschland +49"],
    ["DE - Germany"],
    ["Bundesrepublik Deutschland"],
    ["Allemagne"],
    ["Германия"],
  ])("Germany is %s", (option) => {
    expect(countryOf(option)).toBe("DE");
    expect(countryOptionIndex(["Afghanistan", "Österreich", option, "Schweiz"], "Germany")).toBe(2);
  });

  it("never reads a word as a code or another country as Germany", () => {
    expect(countryOptionIndex(["Other", "IN", "Austria", "Dänemark"], "Germany")).toBe(-1);
    expect(countryOf("Other")).toBeNull();
    expect(countryOptionIndex(["Germany"], "Software Engineer")).toBe(-1);
  });

  it("falls back to option values (a select of ISO codes with unrelated labels)", () => {
    expect(countryOptionIndex(["Bitte wählen", "Land 1", "Land 2"], "Germany", ["", "AT", "DE"])).toBe(2);
  });

  it("a native select takes Germany as Deutschland / DEU", () => {
    document.body.innerHTML = `<select id="c"><option value="">-- Alle anzeigen --</option><option value="AT">Österreich</option><option value="DE">Deutschland</option></select>
      <select id="d"><option value="">Choose</option><option value="FRA">FRA</option><option value="DEU">DEU</option></select>`;
    const c = document.querySelector<HTMLSelectElement>("#c")!;
    const d = document.querySelector<HTMLSelectElement>("#d")!;
    expect(fillElement(c, "Germany")).toBe(true);
    expect(c.value).toBe("DE");
    expect(fillElement(d, "Deutschland")).toBe(true);
    expect(d.value).toBe("DEU");
  });

  it("a flag alone names its country", () => {
    expect(countryOptionIndex(["🇦🇹 +43", "🇩🇪 +49", "🇫🇷 +33"], "Germany")).toBe(1);
  });

  it("a combobox's decorated rows are matched", () => {
    expect(bestVariantMatch(["🇦🇹 +43", "🇩🇪 Deutschland (+49)", "🇫🇷 +33"], nameVariants("Germany"))).toBe("🇩🇪 Deutschland (+49)");
    expect(bestVariantMatch(["AT - Austria", "DE - Germany"], nameVariants("Deutschland"))).toBe("DE - Germany");
  });
});
