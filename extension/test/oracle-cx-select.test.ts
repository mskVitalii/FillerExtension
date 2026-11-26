import { beforeEach, describe, expect, it } from "vitest";
import { fillComboboxAnswer, revealComboboxOptions } from "@/features/autofill/combobox";

/**
 * Oracle Recruiting Cloud's `cx-select` (Emerson's "Postal Code", job 20261124-f28012), modelled on
 * its own code (oj-hcm-ce main-minimal.js):
 *
 * - `<input role="combobox" aria-autocomplete="list" aria-controls="…-listbox" aria-expanded>`;
 * - typing filters the rows; a click on a row selects it and closes the list;
 * - Escape with the list open closes it; Escape with the list closed and a value selected CLEARS the
 *   value (`case Escape: if (!optionsVisible && selectedOption) return void lt()`).
 *
 * The engine pressed Escape after every pick "to close the menu", so each pick erased itself and the
 * required Postal Code stayed empty.
 */
function mountCxSelect() {
  document.body.innerHTML = `
    <div class="input-row geo-hierarchy-form-element">
      <label for="postalCode-28">Postal Code</label>
      <div class="cx-select-container"><div class="input-field-container">
        <div class="input-field-container__left"><input autocomplete="off" name="postalCode" id="postalCode-28" type="text"
          role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-controls="postalCode-28-listbox"
          aria-expanded="false" aria-invalid="true" aria-required="true" value=""></div>
        <div class="input-field-container__right">
          <button type="button" id="postalCode-28-toggle-button" tabindex="-1" class="icon-dropdown-arrow"
            aria-label="Open the drop-down list for Postal Code." aria-controls="postalCode-28-listbox"></button>
        </div></div></div>
    </div>`;
  const input = document.querySelector<HTMLInputElement>("input")!;
  const options = ["86150, AUGSBURG", "86157, AUGSBURG", "86159, AUGSBURG"];
  const state = { selected: "" };
  let list: HTMLElement | null = null;
  const select = (text: string) => {
    state.selected = text;
    input.value = text;
    input.setAttribute("aria-invalid", text ? "false" : "true");
  };
  const close = () => {
    list?.remove();
    list = null;
    input.setAttribute("aria-expanded", "false");
  };
  const open = (q: string) => {
    close();
    list = document.createElement("div");
    list.id = "postalCode-28-listbox";
    list.setAttribute("role", "listbox");
    list.addEventListener("mousedown", (e) => e.preventDefault());
    for (const text of options.filter((o) => o.toLowerCase().includes(q.trim().toLowerCase()))) {
      const row = document.createElement("div");
      row.setAttribute("role", "option");
      row.textContent = text;
      row.addEventListener("click", () => {
        close();
        select(text);
      });
      list.append(row);
    }
    document.body.append(list);
    input.setAttribute("aria-expanded", "true");
  };
  input.addEventListener("input", () => open(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && !list) open("");
    if (e.key !== "Escape") return;
    if (!list && state.selected) return select(""); // the clear on a closed list
    close();
  });
  return { input, state };
}

describe("Oracle Recruiting cx-select", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("a pick stays picked: no Escape on the closed list afterwards", async () => {
    const { input, state } = mountCxSelect();
    expect(await fillComboboxAnswer(input, "86157")).toBe(true);
    expect(state.selected).toBe("86157, AUGSBURG");
    expect(input.getAttribute("aria-invalid")).toBe("false");
  });

  it("reading the options of a field with a value leaves the value alone", async () => {
    const { input, state } = mountCxSelect();
    await fillComboboxAnswer(input, "86157");
    expect(await revealComboboxOptions(input)).toEqual(["86150, AUGSBURG", "86157, AUGSBURG", "86159, AUGSBURG"]);
    expect(state.selected).toBe("86157, AUGSBURG");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });
});
