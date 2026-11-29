import { describe, expect, it } from "vitest";
import { bestVariantMatch, fillComboboxAnswer } from "@/features/autofill/combobox";
import { countryCode, nameVariants } from "@/features/autofill/country-names";

/**
 * A react-select country list that renders only its first rows until something is typed (Isar
 * Aerospace on Greenhouse, FillerAgent 2026-11-28: "the required dropdown currently exposes only
 * countries from Afghanistan through Cameroon" — the run asked the user which option to pick for
 * Russian citizenship). Typing filters the list over every country; only a click on a row commits.
 */
const COUNTRIES = [
  "Afghanistan", "Albania", "Algeria", "Andorra", "Angola", "Argentina", "Armenia", "Australia", "Austria", "Azerbaijan",
  "Bahrain", "Belarus", "Belgium", "Bolivia", "Brazil", "Bulgaria", "Cameroon",
  "Deutschland", "France", "Germany", "Kazakhstan", "Russian Federation", "Spain", "Ukraine", "United Kingdom",
];

function mountLazyReactSelect(countries = COUNTRIES, firstRows = 17): { input: HTMLInputElement; chosen: () => string } {
  document.body.innerHTML = `
    <label for="react-select-7-input">Select your citizenship(s)</label>
    <div class="select__control"><div class="select__value-container"><div class="select__single-value"></div>
      <input id="react-select-7-input" role="combobox" aria-autocomplete="list" aria-expanded="false" value=""></div>
      <div class="select__indicators"><button aria-label="Toggle flyout" type="button"></button></div></div>`;
  const input = document.querySelector<HTMLInputElement>("input")!;
  const control = document.querySelector<HTMLElement>(".select__control")!;
  const single = document.querySelector<HTMLElement>(".select__single-value")!;
  let menu: HTMLElement | null = null;
  const close = () => {
    menu?.remove();
    menu = null;
    input.setAttribute("aria-expanded", "false");
  };
  const render = () => {
    close();
    const q = input.value.trim().toLowerCase();
    const rows = q ? countries.filter((c) => c.toLowerCase().includes(q)) : countries.slice(0, firstRows);
    menu = document.createElement("div");
    menu.className = "select__menu";
    rows.forEach((text, i) => {
      const row = document.createElement("div");
      row.id = `react-select-7-option-${i}`;
      row.textContent = text;
      row.addEventListener("click", () => {
        single.textContent = text;
        input.value = "";
        close();
      });
      menu!.append(row);
    });
    control.after(menu);
    input.setAttribute("aria-expanded", "true");
  };
  control.addEventListener("mousedown", () => render());
  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  return { input, chosen: () => single.textContent ?? "" };
}

describe("country names", () => {
  it("knows a country by its names in other languages, its long form and its demonym", () => {
    expect(countryCode("Deutschland")).toBe("DE");
    expect(countryCode("Germany")).toBe("DE");
    expect(countryCode("Russland")).toBe("RU");
    expect(countryCode("Russian")).toBe("RU");
    expect(countryCode("Russian Federation")).toBe("RU");
    expect(countryCode("LinkedIn")).toBeNull();
    expect(nameVariants("Germany")).toContain("Deutschland");
    expect(nameVariants("Russia")).toContain("Russian Federation");
    expect(nameVariants("LinkedIn")).toEqual(["LinkedIn"]);
  });

  it("an exact name wins over a partial one, the answer's own spelling first", () => {
    expect(bestVariantMatch(["Deutschland", "Österreich"], nameVariants("Germany"))).toBe("Deutschland");
    expect(bestVariantMatch(["Russian Federation", "Belarus"], nameVariants("Russia"))).toBe("Russian Federation");
    expect(bestVariantMatch(["Germany", "Deutschland"], nameVariants("Germany"))).toBe("Germany");
  });
});

describe("a lazy country list is searched, not given up on", () => {
  it("types the country into the react-select and picks it from the filtered rows", async () => {
    const { input, chosen } = mountLazyReactSelect();
    expect(await fillComboboxAnswer(input, "Russia")).toBe(true);
    expect(chosen()).toBe("Russian Federation");
  });

  it("finds Germany under its German name when the list only has Deutschland", async () => {
    const { input, chosen } = mountLazyReactSelect(COUNTRIES.filter((c) => c !== "Germany"));
    expect(await fillComboboxAnswer(input, "Germany")).toBe(true);
    expect(chosen()).toBe("Deutschland");
  });

  it("a nationality answer picks the country", async () => {
    const { input, chosen } = mountLazyReactSelect();
    expect(await fillComboboxAnswer(input, "Russian")).toBe(true);
    expect(chosen()).toBe("Russian Federation");
  });

  it("an answer that's nowhere in the list still picks nothing", async () => {
    const { input, chosen } = mountLazyReactSelect();
    expect(await fillComboboxAnswer(input, "Atlantis")).toBe(false);
    expect(chosen()).toBe("");
  });
});

describe("a job-alert e-mail box beside the form isn't the application's e-mail", () => {
  it("Factorial's \"Jetzt ähnliche Jobs per E-Mail erhalten\" and a newsletter box get nothing", async () => {
    const { detectSemanticField } = await import("@/features/autofill/field-detector");
    document.body.innerHTML = `
      <label for="a">Jetzt ähnliche Jobs per E-Mail erhalten</label><input id="a" type="email">
      <label for="b">Join our newsletter</label><input id="b" type="email">
      <label for="c">E-Mail-Adresse</label><input id="c" type="email">`;
    const el = (id: string) => document.getElementById(id) as HTMLInputElement;
    expect(detectSemanticField(el("a"))).toBeNull();
    expect(detectSemanticField(el("b"))).toBeNull();
    expect(detectSemanticField(el("c"))).toBe("email");
  });
});
