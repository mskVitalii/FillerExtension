import { JOB_GRADES, type JobGrade } from "@/types/job-search";

/** Prompt fragment for the AI-backed providers; "" when no grade is selected. */
export function gradesRefinement(grades: JobGrade[] | undefined): string {
  if (!grades?.length) return "";
  const labels = JOB_GRADES.filter((g) => grades.includes(g.id)).map((g) => g.label.toLowerCase());
  return `Seniority levels to target: ${labels.join(", ")}. Only include postings for these levels.`;
}

const word = (alternatives: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "iu");

/** How a job title names each grade, in the languages the job boards post in (English, German, a few more). */
const GRADE_IN_TITLE: Record<JobGrade, RegExp> = {
  student: word(
    "student|students|werkstudent|werkstudentin|working student|intern|interns|internship|praktikum|praktikant|praktikantin|trainee|azubi|ausbildung|thesis|abschlussarbeit|masterarbeit|bachelorarbeit|stagiaire|becario|stażysta|staż|стажер|стажёр|стажировка",
  ),
  junior: word("junior|jr|entry[- ]level|graduate|berufseinsteiger|berufseinsteigerin|einsteiger|absolvent|absolventin|young professional|джуниор"),
  middle: word("mid|mid[- ]level|middle|intermediate|medior|regular|мидл"),
  senior: word("senior|sr|experienced|erfahrener|erfahrene|сеньор"),
  lead: word(
    "lead|leads|tech lead|team lead|teamlead|teamleiter|teamleiterin|leiter|leiterin|leitung|principal|staff|head|director|vp|chief|cto|тимлид|лид",
  ),
};

/**
 * The grade a "what I don't want" term names on its own ("Senior", "Lead", "Staff", "Werkstudent"),
 * or null. Such a term is a seniority, so it is looked up in the title only (`negative.ts`): a
 * snippet saying "you'll work with senior engineers" isn't a senior posting.
 */
export function gradeNamedBy(term: string): JobGrade | null {
  const t = term.trim();
  for (const g of JOB_GRADES) {
    const m = GRADE_IN_TITLE[g.id].exec(t);
    if (m && m[0].length === t.length) return g.id;
  }
  return null;
}

/** Whether a title names `grade` ("Teamlead Data Science" → lead). */
export function titleNamesGrade(title: string, grade: JobGrade): boolean {
  return GRADE_IN_TITLE[grade].test(title);
}

/** The grades a job title names ("Senior Backend Engineer" → senior; "Junior / Senior …" → both). */
export function gradesInTitle(title: string): JobGrade[] {
  return JOB_GRADES.filter((g) => GRADE_IN_TITLE[g.id].test(title)).map((g) => g.id);
}

/**
 * Whether a posting's title fits the selected grades — for the literal keyword searches (Adzuna),
 * which can't filter by seniority themselves. A title that names no grade is kept (most mid-level
 * postings don't say so); one that names only grades the user didn't pick ("Senior …" for a junior
 * search) is not. No grade selected: everything fits.
 */
export function titleFitsGrades(title: string, grades: JobGrade[] | undefined): boolean {
  if (!grades?.length) return true;
  const named = gradesInTitle(title);
  return named.length === 0 || named.some((g) => grades.includes(g));
}
