import { beforeEach, describe, expect, it } from "vitest";
import { fillComboboxAnswer, findClearButton } from "@/features/autofill/combobox";

/**
 * Oracle Recruiting Cloud's `cx-select` (Emerson's "Postal Code", job 20261124-f28012), modelled on
 * its own code (oj-hcm-ce main-minimal.js): a React combobox over a Knockout form model.
 *
 * - `<input role="combobox" aria-autocomplete="list" aria-controls="…-listbox">`, a `✕` button
 *   ("icon-clear", "Remove the value…") and a toggle ("Open the drop-down list for …");
 * - typing filters the rows; a click on a row runs `handleOptionClick` → `lt(option)`, which returns
 *   early when the option equals the React state's selected option (`ft(e)`), so the model's
 *   `onValueChange` never runs;
 * - the ✕ runs `lt()` with no option: React's selection and the model are both cleared.
 *
 * The stuck state: React still holds "86157, AUGSBURG" while the model was emptied behind it (the
 * geo hierarchy reset it) — the field stays `aria-invalid`, and no click on the row, a human's
 * included, sets it again.
 */
function mountCxSelect({ stale = false } = {}) {
  document.body.innerHTML = `
    <div class="input-row geo-hierarchy-form-element">
      <label for="postalCode-28">Postal Code</label>
      <div class="cx-select-container"><div class="input-field-container">
        <div class="input-field-container__left"><input autocomplete="off" name="postalCode" id="postalCode-28" type="text"
          role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-controls="postalCode-28-listbox"
          aria-expanded="false" aria-invalid="true" aria-required="true" value=""></div>
        <div class="input-field-container__right">
          <button type="button" id="postalCode-28-reset-button" class="icon-clear focused-tooltip"
            aria-label="Remove the value from the Postal Code field." title="Remove the value from the Postal Code field."></button>
          <button type="button" id="postalCode-28-toggle-button" tabindex="-1" class="icon-dropdown-arrow"
            aria-label="Open the drop-down list for Postal Code." aria-controls="postalCode-28-listbox"></button>
        </div></div></div>
    </div>`;
  const input = document.querySelector<HTMLInputElement>("input")!;
  const options = ["86150, AUGSBURG", "86157, AUGSBURG", "86159, AUGSBURG"];
  const state = { reactSelected: stale ? "86157, AUGSBURG" : "", model: "" };
  const sync = () => input.setAttribute("aria-invalid", state.model ? "false" : "true");
  let list: HTMLElement | null = null;
  const close = () => {
    list?.remove();
    list = null;
    input.setAttribute("aria-expanded", "false");
  };
  const open = () => {
    close();
    const q = input.value.trim().toLowerCase();
    if (!q) return;
    list = document.createElement("div");
    list.id = "postalCode-28-listbox";
    list.setAttribute("role", "listbox");
    list.addEventListener("mousedown", (e) => e.preventDefault());
    for (const text of options.filter((o) => o.toLowerCase().includes(q))) {
      const row = document.createElement("div");
      row.setAttribute("role", "option");
      row.textContent = text;
      row.addEventListener("click", () => {
        close();
        input.value = text;
        if (state.reactSelected === text) return; // lt(): `if (e && ft(e)) return`
        state.reactSelected = text;
        state.model = text.split(",")[0];
        sync();
      });
      list.append(row);
    }
    document.body.append(list);
    input.setAttribute("aria-expanded", "true");
  };
  input.addEventListener("input", open);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  document.getElementById("postalCode-28-reset-button")!.addEventListener("click", () => {
    state.reactSelected = "";
    state.model = "";
    input.value = "";
    sync();
  });
  return { input, state };
}

describe("Oracle Recruiting cx-select", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("a plain pick sets the model", async () => {
    const { input, state } = mountCxSelect();
    expect(await fillComboboxAnswer(input, "86157")).toBe(true);
    expect(state.model).toBe("86157");
    expect(input.getAttribute("aria-invalid")).toBe("false");
  });

  it("a pick the widget swallows (stale React selection) is retried after its own ✕", async () => {
    const { input, state } = mountCxSelect({ stale: true });
    expect(await fillComboboxAnswer(input, "86157")).toBe(true);
    expect(state.model).toBe("86157");
    expect(input.getAttribute("aria-invalid")).toBe("false");
  });

  it("finds the ✕, never the drop-down toggle", () => {
    const { input } = mountCxSelect();
    expect(findClearButton(input)?.id).toBe("postalCode-28-reset-button");
  });
});
