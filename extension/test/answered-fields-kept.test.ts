import { describe, expect, it } from "vitest";
import { detectCustomQuestions, fillCustomQuestionAnswers } from "@/features/autofill/custom-questions";
import { currentAnswer } from "@/features/autofill/field-state";

/**
 * A field already filled — by Autofill's own pass, the ATS or the user — is never filled a second
 * time with an AI answer. A react-select keeps its choice beside an `<input>` that stays empty, so
 * reading `.value` alone took it for unanswered and the AI's answer was picked into it again.
 */
function mount(): void {
  document.body.innerHTML = `
    <form>
      <label for="react-select-sponsor-input">Will you require visa sponsorship?</label>
      <div class="select__control"><div class="select__value-container">
        <div class="select__single-value">No</div>
        <input id="react-select-sponsor-input" role="combobox" aria-autocomplete="list" aria-expanded="false" value="">
      </div><div class="select__indicators"><button type="button" aria-label="Toggle flyout"></button></div></div>

      <label for="notice">What is your notice period?</label>
      <select id="notice"><option value="">Please select</option><option value="1m">1 month</option><option value="3m" selected>3 months</option></select>

      <label for="why">Why do you want to work here?</label>
      <textarea id="why"></textarea>

      <label for="hear">How did you hear about us?</label>
      <textarea id="hear">A friend told me</textarea>
    </form>`;
  // A working react-select: the control's mousedown renders the menu, a click on a row chooses it.
  const control = document.querySelector<HTMLElement>(".select__control")!;
  const single = document.querySelector<HTMLElement>(".select__single-value")!;
  control.addEventListener("mousedown", () => {
    if (document.querySelector(".select__menu")) return;
    const menu = document.createElement("div");
    menu.className = "select__menu";
    ["Yes", "No"].forEach((text, i) => {
      const row = document.createElement("div");
      row.id = `react-select-sponsor-option-${i}`;
      row.textContent = text;
      row.addEventListener("click", () => {
        single.textContent = text;
        menu.remove();
      });
      menu.append(row);
    });
    control.after(menu);
  });
}

describe("answered fields are left alone", () => {
  it("reads what a field holds: a react-select's chosen value, a select's chosen option, never a placeholder", () => {
    mount();
    expect(currentAnswer(document.querySelector<HTMLElement>("#react-select-sponsor-input")!)).toBe("No");
    expect(currentAnswer(document.querySelector<HTMLElement>("#notice")!)).toBe("3 months");
    expect(currentAnswer(document.querySelector<HTMLElement>("#why")!)).toBe("");
    const notice = document.querySelector<HTMLSelectElement>("#notice")!;
    notice.selectedIndex = 0;
    expect(currentAnswer(notice)).toBe("");
  });

  it("detection reports the value already there, and the fill writes only into the empty field", async () => {
    mount();
    const questions = await detectCustomQuestions();
    const byText = (text: string) => questions.find((q) => q.question.includes(text));
    expect(byText("visa sponsorship")?.currentValue).toBe("No");
    expect(byText("notice period")?.currentValue).toBe("3 months");
    expect(byText("hear about us")?.currentValue).toBe("A friend told me");
    expect(byText("work here")?.currentValue).toBeUndefined();

    const answers: Record<string, string> = {};
    for (const q of questions) answers[q.question] = q.question.includes("work here") ? "Because of the mission." : "Yes";
    const result = await fillCustomQuestionAnswers(answers);

    expect(result.filled).toBe(1);
    expect(document.querySelector(".select__single-value")!.textContent).toBe("No");
    expect(document.querySelector<HTMLSelectElement>("#notice")!.value).toBe("3m");
    expect(document.querySelector<HTMLTextAreaElement>("#hear")!.value).toBe("A friend told me");
    expect(document.querySelector<HTMLTextAreaElement>("#why")!.value).toBe("Because of the mission.");
  });
});
