import { describe, expect, it } from "vitest";
import { pickDialCodeOption, resolvePhoneFill } from "@/features/autofill/field-format";
import { phoneVariants, resolvePhone } from "@/lib/phone";

/**
 * Direct regression test for the "1745624691 typed raw into every phone
 * field" bug: `findDialCodeField` used to climb 4 fixed ancestor levels and
 * take the *first* dial-code-shaped field anywhere in that (often huge)
 * container, so two unrelated phone inputs sharing a `fieldset` with the
 * *one real* dial-code select both wrongly paired with it and got the bare
 * national-significant number — which happened to equal the raw, unparsed
 * profile value for this exact number, hiding the bug as "nothing got
 * formatted at all".
 */
function el(html: string): HTMLElement {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div.firstElementChild as HTMLElement;
}

const RAW_PHONE = "1745624691";
const COUNTRY = "Germany";

describe("resolvePhoneFill", () => {
  it("a lone field (no sibling dial-code field) gets the full number with its country code", () => {
    const input = el(`<input aria-label="Phone number" placeholder="+49 170 1234567" />`);
    document.body.append(input);
    const fill = resolvePhoneFill(input, RAW_PHONE, COUNTRY);
    expect(fill).not.toBeNull();
    expect(fill!.dialCodeField).toBeNull();
    expect(fill!.value).toBe("+49 174 5624691");
  });

  it("a lone field whose sample starts with 0 gets the national form with the trunk 0", () => {
    const input = el(`<input aria-label="Telefon" placeholder="0170 1234567" />`);
    document.body.append(input);
    expect(resolvePhoneFill(input, RAW_PHONE, COUNTRY)!.value).toBe("0174 5624691");
  });

  it("a sample without the plus (\"49 170 1234567\") gets the number without the plus", () => {
    const input = el(`<input aria-label="Mobile" placeholder="49 170 1234567" />`);
    document.body.append(input);
    expect(resolvePhoneFill(input, RAW_PHONE, COUNTRY)!.value).toBe("49 174 5624691");
  });

  it("label words decide when there is no sample: 'ohne +' and 'ohne Ländervorwahl'", () => {
    const noPlus = el(`<label>Telefonnummer (ohne +) <input /></label>`);
    const national = el(`<label>Mobilnummer ohne Ländervorwahl <input /></label>`);
    const withCode = el(`<label>Phone number including country code <input /></label>`);
    document.body.append(noPlus, national, withCode);
    expect(resolvePhoneFill(noPlus.querySelector("input")!, RAW_PHONE, COUNTRY)!.value).toBe("49 174 5624691");
    expect(resolvePhoneFill(national.querySelector("input")!, RAW_PHONE, COUNTRY)!.value).toBe("0174 5624691");
    expect(resolvePhoneFill(withCode.querySelector("input")!, RAW_PHONE, COUNTRY)!.value).toBe("+49 174 5624691");
  });

  it("a pattern or maxlength the full number fails picks a shape the field accepts", () => {
    const leadingZero = el(`<input aria-label="Phone" pattern="0[0-9 ]+" />`);
    const short = el(`<input aria-label="Phone" maxlength="11" />`);
    const noPlus = el(`<input aria-label="Phone" pattern="[0-9 ]+" />`);
    document.body.append(leadingZero, short, noPlus);
    expect(resolvePhoneFill(leadingZero, RAW_PHONE, COUNTRY)!.value).toBe("01745624691");
    expect(resolvePhoneFill(short, RAW_PHONE, COUNTRY)!.value).toBe("01745624691");
    expect(resolvePhoneFill(noPlus, RAW_PHONE, COUNTRY)!.value).toBe("491745624691");
  });

  it("a placeholder that's only filler digits keeps the full number", () => {
    const input = el(`<input aria-label="Phone" placeholder="123 456 789" />`);
    document.body.append(input);
    expect(resolvePhoneFill(input, RAW_PHONE, COUNTRY)!.value).toBe("+491745624691");
  });

  it("phoneVariants lists every shape of the number", () => {
    expect(phoneVariants(resolvePhone(RAW_PHONE, COUNTRY)!).map((v) => v.value)).toEqual([
      "+49 174 5624691",
      "49 174 5624691",
      "0174 5624691",
      "174 5624691",
    ]);
  });

  it("a numeric-only field (can't type '+') still carries the country code, digits only", () => {
    const input = el(`<input aria-label="Phone" inputmode="numeric" pattern="[0-9]+" />`);
    document.body.append(input);
    const fill = resolvePhoneFill(input, RAW_PHONE, COUNTRY);
    expect(fill!.dialCodeField).toBeNull();
    expect(fill!.value).toBe("491745624691");
  });

  it("pairs with a genuinely adjacent dial-code select, taking only the national number", () => {
    const label = el(`
      <label>
        <select aria-label="Country code">
          <option value="">--</option>
          <option value="+49">Germany (+49)</option>
        </select>
        <input aria-label="Phone" placeholder="170 1234567" />
      </label>
    `);
    document.body.append(label);
    const input = label.querySelector("input")!;
    const select = label.querySelector("select")!;

    const fill = resolvePhoneFill(input, RAW_PHONE, COUNTRY);
    expect(fill!.dialCodeField).toBe(select);
    expect(fill!.value).toBe("1745624691");
  });

  it("does NOT pair with a dial-code select that only shares a wide, unrelated container", () => {
    // Several standalone fields plus the one real dial-code pair, all
    // inside one shared fieldset — exactly the shape that broke before
    // (mirrors `test-pages/autofill-test.html`'s "Format-specific phone /
    // salary / country" fieldset, which has 7+ fields sharing a container
    // with the one real dial-code select).
    const fieldset = el(`
      <fieldset>
        <label>Salary <input id="salary" aria-label="Desired salary" /></label>
        <label>Phone A <input id="phoneA" aria-label="Phone number" placeholder="+49 170 1234567" /></label>
        <label>Phone B <input id="phoneB" aria-label="Telefon" placeholder="0170 1234567" /></label>
        <label>Country <select id="country"><option value="DE">Germany</option></select></label>
        <label>
          <select aria-label="Country code">
            <option value="">--</option>
            <option value="+49">Germany (+49)</option>
          </select>
          <input id="phoneC" aria-label="Phone" placeholder="170 1234567" />
        </label>
      </fieldset>
    `);
    document.body.append(fieldset);

    const phoneA = fieldset.querySelector("#phoneA") as HTMLElement;
    const phoneB = fieldset.querySelector("#phoneB") as HTMLElement;
    const phoneC = fieldset.querySelector("#phoneC") as HTMLElement;

    expect(resolvePhoneFill(phoneA, RAW_PHONE, COUNTRY)!.dialCodeField).toBeNull();
    expect(resolvePhoneFill(phoneB, RAW_PHONE, COUNTRY)!.dialCodeField).toBeNull();
    // The real pair still works from inside the same fieldset.
    expect(resolvePhoneFill(phoneC, RAW_PHONE, COUNTRY)!.dialCodeField).not.toBeNull();
  });

  /**
   * greenhouse.io's phone widget: a react-select "Country" combobox (not a
   * `<select>`) renders its current pick in a sibling `.select__single-value`
   * node rather than the input's own value. Real bug caught in review:
   * without this, `findDialCodeField` never recognized it at all, so the
   * phone field got the *full* number (redundant but harmless on its own),
   * while a separate bug (fixed in `engine.ts`) let the generic autofill
   * pass type the applicant's home-country name into the combobox itself.
   */
  function greenhousePhoneFixture(shownDialCode: string): { combobox: HTMLElement; phone: HTMLElement } {
    const fieldset = el(`
      <fieldset class="phone-input">
        <div class="phone-input__country">
          <label id="gh-country-label" for="gh-country">Country</label>
          <div class="select__control">
            <div class="select__value-container">
              <div class="select__single-value"><span>${shownDialCode}</span></div>
              <div class="select__input-container">
                <input id="gh-country" class="select__input" role="combobox" aria-labelledby="gh-country-label" value="" />
              </div>
            </div>
          </div>
        </div>
        <div class="phone-input__phone">
          <input aria-label="Phone" placeholder="170 1234567" />
        </div>
      </fieldset>
    `);
    document.body.append(fieldset);
    return {
      combobox: fieldset.querySelector("#gh-country") as HTMLElement,
      phone: fieldset.querySelector('[aria-label="Phone"]') as HTMLElement,
    };
  }

  it("pairs with a react-select dial-code combobox that already shows this number's own calling code", () => {
    const { combobox, phone } = greenhousePhoneFixture("+49");
    const fill = resolvePhoneFill(phone, RAW_PHONE, COUNTRY);
    expect(fill!.dialCodeField).toBe(combobox);
    expect(fill!.value).toBe("1745624691");
  });

  it("pairs with the row's picker even when it shows another code — the code is picked there, the number goes in without it", () => {
    const { combobox, phone } = greenhousePhoneFixture("+1");
    const fill = resolvePhoneFill(phone, RAW_PHONE, COUNTRY);
    expect(fill!.dialCodeField).toBe(combobox);
    expect(fill!.value).toBe("1745624691");
  });

  it("pairs with an empty Greenhouse country picker in the phone row (options read \"Germany +49\")", () => {
    const { combobox, phone } = greenhousePhoneFixture("");
    const fill = resolvePhoneFill(phone, RAW_PHONE, COUNTRY);
    expect(fill!.dialCodeField).toBe(combobox);
    expect(fill!.value).toBe("1745624691");
  });

  it("recognizes \"Germany +49\" as already showing the right code", () => {
    const { combobox, phone } = greenhousePhoneFixture("Germany +49");
    expect(resolvePhoneFill(phone, RAW_PHONE, COUNTRY)!.dialCodeField).toBe(combobox);
  });
});

describe("pickDialCodeOption", () => {
  const options = ["United States +1", "Canada +1", "Afghanistan +93", "Germany +49", "Guernsey +44"];
  it("picks the option with the number's calling code", () => {
    expect(pickDialCodeOption(options, resolvePhone("+49 174 5624691", "Germany")!)).toBe("Germany +49");
  });
  it("prefers the number's own country among options sharing a code", () => {
    expect(pickDialCodeOption(options, resolvePhone("+1 416 555 0199", "Canada")!)).toBe("Canada +1");
  });
  it("returns null when no option has the code", () => {
    expect(pickDialCodeOption(options, resolvePhone("+33 6 12 34 56 78", "France")!)).toBeNull();
  });
});
