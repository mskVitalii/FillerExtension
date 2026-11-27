import { beforeEach, describe, expect, it } from "vitest";
import { detectCustomQuestions, fillCustomQuestionAnswers } from "@/features/autofill/custom-questions";
import { listboxOptions, listboxShownValue, pickFromListbox } from "@/features/autofill/ats";

/**
 * Headless UI's Listbox as Helsing's Greenhouse-backed form renders it (checked live 2026-11-27,
 * "Which office would you be applying to?"):
 *
 * - a `<button aria-haspopup="listbox">` showing "Please select" (or "Please select one ore more"
 *   on the multi-select variant), its question in a plain `<span>` above it — no label, no aria;
 * - a click opens the list (`role="listbox"`, `aria-controls` set while open) of `role="option"` rows;
 * - Escape on the button does nothing; only the list's own keydown closes it;
 * - while open, the rest of the form is `inert` + `aria-hidden`;
 * - a single-select closes on a pick, a multi-select stays open.
 *
 * Before the fix the button was no field at all: the agent saw a button "Please select" and asked
 * the user what it was for.
 */
const OFFICES = ["Berlin", "London", "Munich", "Paris"];

function mountListbox({ multi = false } = {}): HTMLButtonElement {
  document.body.innerHTML = `
    <form>
      <div class="field"><span>First name</span><input name="first_name" id="other"></div>
      <div class="flex">
        <span>Which office would you be applying to? *<br><span><p>Please let us know the closest Helsing office that you wish to apply to</p></span></span>
        <div class="w-full"><div class="relative">
          <button class="form-like-select" id="headlessui-listbox-button-1" type="button" aria-haspopup="listbox" aria-expanded="false"><span>${multi ? "Please select one ore more" : "Please select"}</span></button>
        </div></div>
      </div>
    </form>`;
  const button = document.querySelector<HTMLButtonElement>("button")!;
  const holder = button.parentElement!;
  const other = document.querySelector<HTMLElement>(".field")!;
  const picked = new Set<string>();
  let list: HTMLElement | null = null;
  const paint = () => {
    button.querySelector("span")!.textContent = picked.size ? [...picked].join(", ") : multi ? "Please select one ore more" : "Please select";
  };
  const close = () => {
    list?.remove();
    list = null;
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-controls");
    other.removeAttribute("inert");
    other.removeAttribute("aria-hidden");
  };
  const open = () => {
    list = document.createElement("div");
    list.id = "headlessui-listbox-options-1";
    list.setAttribute("role", "listbox");
    if (multi) list.setAttribute("aria-multiselectable", "true");
    for (const office of OFFICES) {
      const row = document.createElement("div");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(picked.has(office)));
      row.textContent = office;
      row.addEventListener("click", () => {
        if (multi && picked.has(office)) picked.delete(office);
        else {
          if (!multi) picked.clear();
          picked.add(office);
        }
        paint();
        if (!multi) close();
      });
      list.appendChild(row);
    }
    list.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
    });
    holder.appendChild(list);
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("aria-controls", list.id);
    other.setAttribute("inert", "");
    other.setAttribute("aria-hidden", "true");
  };
  button.addEventListener("click", () => (list ? close() : open()));
  return button;
}

describe("Headless UI listbox button (Helsing's office dropdown)", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("is a question, asked by the text above it, with its options — and the list is closed again", async () => {
    const button = mountListbox();
    const questions = await detectCustomQuestions();
    const office = questions.find((q) => q.question.startsWith("Which office"));
    expect(office).toBeDefined();
    expect(office!.question).not.toMatch(/Please select/);
    expect(office!.options).toEqual(OFFICES);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[inert]")).toBeNull();
  });

  it("the answer is picked from the list, not typed", async () => {
    const button = mountListbox();
    const questions = await detectCustomQuestions();
    const office = questions.find((q) => q.question.startsWith("Which office"))!;
    const result = await fillCustomQuestionAnswers({ [office.question]: "Berlin" });
    expect(result).toMatchObject({ filled: 1, unfilled: [] });
    expect(listboxShownValue(button)).toBe("Berlin");
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("placeholders read as empty; a multi-select is left closed after a pick", async () => {
    const button = mountListbox({ multi: true });
    expect(listboxShownValue(button)).toBe("");
    expect(await listboxOptions(button)).toEqual(OFFICES);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(await pickFromListbox(button, ["Munich"])).toBe(true);
    expect(listboxShownValue(button)).toBe("Munich");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[inert]")).toBeNull();
  });
});
