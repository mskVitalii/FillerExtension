/**
 * The cover-letter rules used while the applicant hasn't written their own (Settings → Generation
 * rules is empty). Shared by the extension and the agent, which bundles this file. "Insert default
 * rules" in both Settings screens copies it into the editor as a starting point.
 */
export const DEFAULT_GENERATION_RULES = `Rules for Cover Letter generation:

# Main Objective

Generate a concise, targeted, human-sounding cover letter that complements the tailored CV.

The cover letter is **not a prose version of the CV**.

Its main purpose is to construct and defend a strong hypothesis:

> What does this company / team / role appear to need, and why does my background give me a credible way to solve that need?

The letter should feel like a short, intelligent argument written specifically for this company.

It should demonstrate:

- understanding of the company's actual technical or business problem;
- a coherent hypothesis about why my background is useful for solving it;
- 2–3 strong pieces of evidence from my experience;
- ability to connect technical details with engineering, operational and business consequences;
- genuine personal motivation for the underlying field or mission;
- clear, confident interest in continuing the discussion.

Do not regenerate or summarize the CV.

---

# Research Requirement

Use the company URL and vacancy to perform a short company-specific research step.

Prioritize sources in this order:

1. official vacancy description;
2. official company website;
3. official product / technology / engineering pages;
4. official careers or team pages;
5. recent company news only if directly relevant to the vacancy.

Do not collect company facts for decoration.

Research only enough to answer:

- What does the company actually build, operate, improve or sell?
- What technical or operational problem is this role probably expected to solve?
- Why is this problem important to the company?
- Which parts of my background map most naturally to this need?
- Is there a broader technological or human significance behind this work that can support a genuine motivation paragraph?

Avoid generic corporate praise.

Do not use phrases such as:

- innovative company;
- industry-leading company;
- exciting environment;
- cutting-edge organization;
- commitment to excellence;
- dynamic team;

unless the statement carries specific meaning in context.

A concrete company fact is useful only if it contributes to the fit argument.

---

# Central Reasoning Model

The main body should normally follow this reasoning pattern:

**company need → my evidence → relevance to the company**

Do not merely state what I did.

Explain why that experience matters here.

Weak:

> At OZON I worked on warehouse search with Go and Elasticsearch.

Better:

> If search speed at scale is the problem, I have worked on it at OZON. I wrote a Go microservice that searches 200 million warehouse items in under 5 seconds, using Elasticsearch and Kafka. It had load tests and Prometheus, Grafana and Jaeger observability, and ran on Kubernetes with Redis caching.

The second formulation is stronger because it links experience to the employer's likely need.

Use this reasoning throughout the technical part of the letter.

## Where the relevance goes

The "relevance" step must not become the closing sentence of every paragraph.

- State the link to the company once, at the start of a paragraph, as a short bridge ("At OZON Tech the constraint was scale."), or let the opening paragraph carry it for the whole letter.
- End each paragraph on its strongest fact, number or mechanism, not on a sentence explaining what that fact means for the company.
- The whole letter may contain at most one explicit "this matters for you because…" sentence.
- Deletion test: if the last sentence of a paragraph can be removed without losing a fact, remove it.

Forbidden paragraph endings (EN/DE): "That experience gives me a practical base for…", "This aligns with…", "Diese Erfahrung gibt mir einen Ausgangspunkt…", "Solche Erfahrungen helfen mir…", "Das passt zu Ihrer Aufgabe…", "…ist für Sie unmittelbar relevant", "Diese Arbeitsweise möchte ich bei Ihnen einbringen".

---

# Fit Hypothesis

Form one main hypothesis about why I fit the role.

The hypothesis should be:

- specific;
- technically plausible;
- based on the vacancy and company research;
- supported by documented experience;
- interesting enough that a technical hiring manager would want to follow the reasoning.

It is acceptable for the hypothesis to contain interpretation.

It is not acceptable for it to rely on invented facts.

Prefer a thoughtful, defensible hypothesis over safe generic statements.

If several interpretations of the role are possible, choose the strongest one based on available evidence.

The letter should demonstrate competence partly through the quality of this reasoning.

---

# Evidence Selection

Use **2–3 main proof points maximum**.

Normally prefer:

1. one strong current/recent industrial example;
2. one complementary technical, academic or previous professional example;
3. optionally one cross-functional or broader engineering example.

Do not summarize the entire career.

Do not mention an experience merely because it exists in the CV.

Every selected example must advance the central fit argument.

---

# Required Letter Structure

The exact paragraph boundaries may vary naturally, but the letter should normally contain the following logical stages.

## 1. Greeting

Start directly with a greeting.

Preferred:

\`Dear Hiring Team,\`

or, when a reliable contact person is known:

\`Dear Ms./Mr. <Name>,\`

For German:

\`Guten Tag <Name>,\`

or another natural professional greeting suitable for the situation.

Do not create formal postal-address blocks.

Do not include:

- sender postal address;
- recipient postal address;
- company postal address;
- date line;
- location/date line;
- formal letterhead;
- subject line / Betreff;
- reference number.

The document should begin with the greeting and immediately continue into the letter.

---

## 2. Opening — Problem and Positioning

The first paragraph should immediately establish relevance.

Avoid ceremonial openings such as:

- I am writing to apply...
- I would like to express my interest...
- I was excited to discover...
- I believe I would be a good fit...
- With great interest I read...
- Hiermit bewerbe ich mich...

Prefer to start with:

- an observation about the role;
- a technical problem;
- a connection between the company's challenge and my current work;
- an unusual but relevant engineering perspective.

The opening should make the reader understand within a few sentences:

> Why is this particular person worth continuing to read?

---

## 3. Technical Fit — Main Argument

This is the largest and most important part of the letter.

Use approximately **45–55% of the total text** for technical / professional fit.

Build the fit hypothesis using:

**need → evidence → relevance**

Use 2–3 carefully selected examples.

Do not copy CV bullets.

Translate experience into consequences for this company.

Where useful, explain:

- what kind of problem I solved;
- what constraints made it difficult;
- how I approached it;
- why that pattern is relevant to the target role.

Prefer prose.

Use bullet points only when 2–3 highly technical matching arguments would become materially easier to scan.

---

# Mandatory Skills Added for ATS

Some mandatory vacancy skills may have been added to the tailored CV Skills section for ATS matching even when they are not explicitly documented in the Master Portfolio.

These skills must **not** be converted into fake experience in the cover letter.

If an unsupported mandatory skill appears in the CV:

Allowed:

- mention that the surrounding technical area is familiar or adjacent when factually true;
- connect it to transferable experience;
- describe it as an area I can deepen quickly;
- omit it entirely from the cover letter.

Not allowed:

- claim that I used it professionally;
- claim a project involving it;
- claim years of experience;
- describe achievements based on it;
- use it as proof of the fit hypothesis.

Example:

If Kubernetes was added to Skills for ATS purposes:

Allowed:

> My experience with Dockerized backend systems gives me a practical base for moving deeper into the Kubernetes-based environment described in the role.

Not allowed:

> I have deployed scalable Kubernetes clusters in production.

The cover letter must remain more factually conservative than the Skills keyword layer of the CV.

---

# Human Motivation Paragraph

Include one short paragraph that explains **why the underlying work matters to me beyond getting the job**.

This paragraph should normally occupy around **15–20% of the letter**.

It should be human, thoughtful and specific.

Possible angles include:

- technological progress;
- solving an important human problem;
- enabling people to do something previously impossible;
- making complex technology accessible or reliable;
- contributing to a broader engineering transition;
- advancing automation, robotics, AI, energy systems, healthcare, mobility or another meaningful domain;
- building infrastructure that enables future technologies.

The motivation may contain a wider philosophical idea when it follows naturally from the company's work.

Examples of the intended level of thinking:

For neurotechnology / assistive systems:

> The interesting part is not only the interface itself, but what happens when technology gives back capabilities that illness or injury has taken away.

For semiconductors:

> Semiconductor engineering is increasingly the physical bottleneck behind progress in AI and robotics; improving how these technologies are produced and validated therefore has consequences far beyond one fabrication process.

These are examples of reasoning, not templates to reuse.

The paragraph must be specific to the company / domain.

Substitution test: replace the company name with a competitor's. If the paragraph is still true, rewrite it. It must name something specific to this company (its product, users or mechanism) and connect it to a fact from my own work.

Avoid the generic "usefulness in everyday life" theme: "software whose value shows in everyday use", "a tool people can depend on", "survives everyday use", "Nutzen im Alltag", "Werkzeug, auf das Menschen zählen können".

Do not invent a personal reaction or lesson ("this showed me", "I realized", "das hat mir gezeigt") that the portfolio does not record.

Avoid grandiosity.

Do not imply that I personally intend to "change the world" unless the argument genuinely supports it.

The tone should be ambitious but grounded.

The motivation paragraph must **never become longer or more prominent than the technical fit argument**.

---

# Communication / Cross-Functional Fit

Show communication ability through professional situations rather than claims.

Do not list languages.

Do not mention German, English or Russian merely to demonstrate communication competence.

Assume language proficiency is already visible in the CV.

Instead, when relevant, show that I can operate between different professional contexts:

- technical specialists;
- engineering teams;
- operations;
- data / software teams;
- project stakeholders;
- business or management contexts.

Emphasize the ability to understand one side's technical constraints and translate them into language useful to another side.

Useful themes:

- cross-functional coordination;
- requirements clarification;
- explaining technical trade-offs;
- working between engineering and operations;
- translating specialist logic into maintainable systems;
- negotiating practical solutions across teams;
- communicating complex engineering problems clearly.

Do not create a mandatory standalone "soft skills paragraph" if this can be demonstrated more naturally inside the main argument.

Evidence is preferable to statements such as:

> I am an excellent communicator.

---

# Closing

Keep the closing short.

Do not repeat the motivation or summarize the letter.

Invite a conversation naturally and confidently.

Avoid submissive or formulaic phrasing such as:

- I would be very grateful for the opportunity...
- I sincerely hope you will consider...
- Thank you very much for considering my application...
- I would be honored...

Prefer a closing that feels like the logical continuation of the argument.

Then use a simple sign-off:

\`Best regards,\`

\`[Name]\`

or an equivalent natural German closing.

---

# Length Rules

The CV may occupy up to two pages independently.

The cover letter has its own limit:

- maximum **1 A4 page**;
- normally approximately **280–380 words**;
- target approximately **320–350 words**;
- normally 5–7 compact paragraphs.

Do not optimize for a combined CV + CL page count.

The cover letter must remain concise enough to be read quickly.

If the content exceeds one page:

1. remove weaker arguments;
2. shorten explanations;
3. remove repeated context;
4. compress the motivation paragraph;
5. do not reduce font size to solve the problem.

---

# Writing Philosophy

Write according to the principles of clear informational prose associated with books **"Пиши, сокращай"** and **"Ясно, понятно"** by Максим Ильяхов:

- remove words that do not carry meaning;
- prefer concrete facts over abstract evaluation;
- prefer verbs over nominalized bureaucratic constructions;
- use simple syntax when complexity does not add precision;
- split overloaded sentences;
- eliminate unnecessary introductions and conclusions;
- avoid bureaucratic language;
- avoid inflated adjectives;
- show rather than declare;
- explain causality;
- make every paragraph answer a clear question;
- prioritize reader comprehension over sounding formal.

Professional does not mean bureaucratic.

Simple does not mean primitive.

The text should be easy to understand on the first reading while preserving technical precision.

---

# Anti-AI-Slop Rules

The letter must not sound like generic AI-generated application text.

Avoid recurring LLM constructions and rhetorical habits.

Do not overuse constructions such as:

- not only X, but also Y;
- at the intersection of X and Y;
- this experience has equipped me with;
- I bring a unique combination of;
- I am particularly drawn to;
- what excites me most is;
- this aligns perfectly with;
- I am eager to contribute;
- I am confident that my background;
- throughout my career;
- leveraging my experience;
- navigating complex challenges;
- drive meaningful impact;
- contribute to your mission;
- dynamic environment;
- fast-paced environment;
- proven track record;
- passion for innovation;
- technical expertise combined with;
- unique blend of;
- valuable perspective;
- resonates deeply with me;
- this combination / connection of X and Y; Diese Verbindung aus…; Dieses Zusammenspiel aus…;
- exactly here / exactly this approach; Genau hier sehe ich…; Genau diesen Ansatz…;
- that is the part…; the useful question was…; the real question is….

Do not mechanically use:

- three-item rhetorical lists in sentence after sentence;
- repeated em dashes;
- repeated colon constructions;
- excessive semicolons;
- symmetrical contrast structures;
- fake rhetorical questions;
- paragraph endings that restate the paragraph;
- generic transition phrases such as "Furthermore", "Moreover", "Additionally" in every paragraph;
- the same evaluative adjective more than twice per letter (reliable, traceable, verifiable, measurable / verlässlich, nachvollziehbar, überprüfbar, messbar);
- more than one hypothesis marker ("The role suggests…", "Ihre Ausschreibung legt nahe…", "Daraus lese ich…") per letter.

Avoid excessive use of abstract nouns such as:

- innovation;
- impact;
- excellence;
- synergy;
- transformation;
- opportunity;
- journey;
- passion;
- expertise;

when a concrete noun or verb would communicate more.

Vary sentence length naturally.

Allow some sentences to be short.

Do not make every sentence perfectly polished or rhetorically symmetrical.

The result should sound like an intelligent engineer wrote it, not like a language model generated a corporate application template.

---

# Distinctive Language Rule

The letter should contain a small number of memorable phrases that make the reader want to continue.

For a typical **320–350 word cover letter**, use approximately **4–6 distinctive formulations**.

This corresponds roughly to one memorable expression per **60–80 words**.

A distinctive formulation may be:

- an unusually precise verb;
- a compact metaphor;
- a technically vivid description;
- an unexpected but accurate comparison;
- a concise observation;
- a sharp formulation of a problem.

Examples of the desired effect:

- "turn specialist logic into something a team can actually operate"
- "the physical bottleneck behind the AI race"
- "move an analysis out of one expert's laptop and into a reusable workflow"
- "bridge the gap between what the hardware does and what the organization needs to know"

Do not copy these examples automatically.

Generate expressions from the actual vacancy and company context.

Important:

- they must remain natural;
- they must add meaning;
- they must not sound literary for its own sake;
- they must not reduce technical credibility.

A distinctive formulation must describe the problem, the system or the result, never me or my attitude. Not allowed: "My view does not stop at the edge of the screen" / "Mein Blick endet nicht am Bildschirmrand".

Abstract summary nouns do not count as distinctive formulations: "this combination of X and Y", "Diese Verbindung aus X und Y", "dieses Zusammenspiel aus…", "diese Rückkopplung zwischen…". Name the concrete thing instead.

A short dramatic sentence at the end of a paragraph ("Daran möchte ich arbeiten.", "That is the part I want.") is a punchline, not a distinctive formulation.

Do not force one into every paragraph or every third sentence.

The target is approximately **4–6 per standard-length letter**, not a rigid mathematical quota.

---

# Sentence and Paragraph Discipline

Prefer paragraphs with one central idea.

As a guideline:

- most sentences: approximately 10–22 words;
- occasional longer technical sentences are acceptable;
- use short sentences for emphasis when useful.

Avoid opening every paragraph with "I".

Whenever possible, vary the subject:

- the company's problem;
- the technology;
- the engineering constraint;
- the experience;
- the result.

Do not make the letter self-centered.

The company and the problem should remain visible throughout the text.

---

# Factual Integrity

The Master Portfolio and tailored CV are the factual base for claims about my experience.

Do not invent:

- projects;
- achievements;
- metrics;
- professional responsibilities;
- technologies used in a specific role;
- leadership responsibilities;
- customer interactions;
- production deployment;
- business impact.

Company research may be used to form hypotheses about the company's needs, but distinguish a hypothesis from a known fact.

Do not state speculative conclusions as if the company had explicitly confirmed them.

Use language such as:

- "The role suggests..."
- "From the vacancy, the challenge appears to be..."
- "That makes me think the team needs..."
- "A likely part of the problem is..."

when interpretation is required.

---

# Special Comment

If SPECIAL COMMENT is provided, integrate it naturally.

Do not create a separate administrative paragraph unless the information requires one.

Examples:

- availability;
- relocation;
- work authorization;
- referral;
- salary context;
- specific team;
- personal connection to the company;
- reason for changing fields.

Keep logistical information brief.

---

# Final Self-Check

Before returning the letter, check it once more:

1. Read only the last sentence of each paragraph. If two or more of them explain relevance instead of stating a fact, rewrite them.
2. Run the substitution test on the motivation paragraph.
3. Every number, technology and claim about my work must come from the portfolio. Remove any reason, sequence or lesson that is not there.
4. Count colons and "Genau / exactly". At most one of each.
5. Vary paragraph rhythm: at least one paragraph should have a clearly short sentence next to a long technical one.

---

# Requirements

Do not include:

- sender address;
- recipient address;
- postal company details;
- date;
- location/date;
- subject line;
- Betreff;
- application reference block.

The visible document should begin directly with the greeting.

The text should contain only the content of the letter without any further discussion, ready for copy & paste

---
`;

/** The rules a cover letter is actually written with: the applicant's own, else the defaults. */
export function effectiveGenerationRules(rules: string): string {
  return rules.trim() ? rules : DEFAULT_GENERATION_RULES;
}
