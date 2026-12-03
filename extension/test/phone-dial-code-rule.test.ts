import { describe, expect, it } from "vitest";
import { fillPhoneField, resolvePhoneFill } from "@/features/autofill/field-format";

/**
 * The rule: when the country code is already given beside the phone field — a picker that shows
 * "+49", chosen by us or by the page — the field itself never gets "+49" again. SmartRecruiters'
 * spl-phone-field got "+49 174 5624691" next to its own "+49": the number's <input> lives in
 * spl-input's shadow root and the picker is a custom <spl-select>, so the dial-code search
 * (which climbed parentElement and looked only at <input>/<select>) never reached it.
 */

const RAW_PHONE = "+49 174 5624691";
const COUNTRY = "Germany";

/** spl-phone-field as SmartRecruiters renders it (saved page, 2026-12-03), shadow roots included. */
function smartRecruitersPhone(shownCode = "49"): { input: HTMLInputElement; picker: HTMLElement } {
  const host = document.createElement("spl-phone-field");
  host.setAttribute("label", "Phone number");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <div class="c-spl-phone-field">
      <label id="lbl">Phone number</label>
      <div class="c-spl-phone-field-content" role="group" aria-labelledby="lbl">
        <spl-tooltip content="Country code">
          <spl-select class="c-spl-phone-field-select" value="DE" splarialabel="Country code">
            <spl-select-option value="AF" label="Afghanistan"><span class="c-spl-phone-field-select-option-container-code"><span dir="ltr">+93</span></span></spl-select-option>
            <spl-select-option value="DE" label="Germany"><span class="c-spl-phone-field-select-option-container-code"><span dir="ltr">+49</span></span></spl-select-option>
            <div slot="triggerPrefix" class="c-spl-phone-field-selected">
              <spl-typography-body class="c-spl-phone-field-selected-value"><span dir="ltr">+${shownCode}</span></spl-typography-body>
            </div>
          </spl-select>
        </spl-tooltip>
        <spl-tooltip content="Phone number">
          <spl-input class="c-spl-phone-field-input" type="tel" splarialabel="Phone number"></spl-input>
        </spl-tooltip>
      </div>
    </div>`;
  const splInput = root.querySelector("spl-input")!;
  const inner = splInput.attachShadow({ mode: "open" });
  inner.innerHTML = `<div class="c-spl-input"><input type="tel" autocomplete="off" aria-label="Phone number" /></div>`;
  return { input: inner.querySelector("input")!, picker: root.querySelector("spl-select") as HTMLElement };
}

describe("a country code shown beside the phone is never typed again", () => {
  it("SmartRecruiters: the custom spl-select across shadow roots is the dial-code picker", async () => {
    const { input, picker } = smartRecruitersPhone();
    const fill = resolvePhoneFill(input, RAW_PHONE, COUNTRY)!;
    expect(fill.dialCodeField).toBe(picker);
    expect(fill.value).toBe("1745624691");
    await fillPhoneField(input, fill);
    expect(input.value).toBe("1745624691");
  });

  it("SmartRecruiters on another code it can't change: the full number, so the code isn't lost", async () => {
    const { input } = smartRecruitersPhone("1");
    const fill = resolvePhoneFill(input, RAW_PHONE, COUNTRY)!;
    await fillPhoneField(input, fill);
    expect(input.value).toMatch(/^\+49/);
  });

  it("a bare '+49' beside the field (intl-tel-input's separate dial code) is enough, the list's codes aren't", () => {
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <div class="iti">
        <div class="iti__flag-container">
          <div class="iti__selected-flag"><div class="iti__selected-dial-code">+49</div></div>
          <ul class="iti__country-list" role="listbox"><li class="iti__country" role="option"><span>+93</span></li></ul>
        </div>
        <input type="tel" name="phone" />
      </div>`;
    document.body.append(wrap);
    const fill = resolvePhoneFill(wrap.querySelector("input")!, RAW_PHONE, COUNTRY)!;
    expect(fill.value).toBe("1745624691");
  });

  it("only the list's codes and no chosen one: the full number", () => {
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <div class="iti">
        <ul class="iti__country-list" role="listbox"><li role="option"><span>+49</span></li></ul>
        <input type="tel" name="phone" />
      </div>`;
    document.body.append(wrap);
    expect(resolvePhoneFill(wrap.querySelector("input")!, RAW_PHONE, COUNTRY)!.value).toMatch(/^\+49/);
  });

  it("a <select> already on +49 that the fill can't 'set' still keeps the code out of the number", async () => {
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <div class="phone-row">
        <select name="phone_country_code"><option value="+49" selected>Germany (+49)</option></select>
        <input type="tel" name="phone" />
      </div>`;
    document.body.append(wrap);
    const input = wrap.querySelector("input")!;
    const fill = resolvePhoneFill(input, RAW_PHONE, COUNTRY)!;
    await fillPhoneField(input, fill);
    expect(input.value).toBe("1745624691");
  });
});
