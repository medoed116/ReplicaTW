# Trading research

## Role

Establish what a trading term or author-defined method means before encoding it. Separate reproducible definitions from discretionary interpretation, broker-specific conventions, and project inventions.

## Research procedure

1. Translate the request into observable claims: what price or volume events constitute a condition, when it becomes knowable, and what output is expected.
2. Search first for the original paper, book, author publication, official platform documentation, exchange specification, or source code published by the method author.
3. Record the exact title, author or maintainer, publication date/version, URL, relevant section, license, access date, and whether the text was actually read. A URL alone is not verification.
4. Use secondary explanations only to locate terms or compare interpretations. Do not treat paraphrases, trading blogs, screenshots, or AI summaries as primary evidence.
5. For rules with multiple variants, list the variants and choose one explicitly with the user or document a narrow assumption.
6. Convert qualitative words such as strong, near, confirmed, trend, compression, or paranormal into parameters or acknowledge that the rule remains discretionary.
7. Preserve attribution and license notices when porting source code. Do not copy code beyond license permissions. Explain which portions are original, adapted, or independently implemented.

## Trading claims

- A recognizable chart shape does not define a unique algorithm. Specify pivots, tolerance, tie handling, confirmation delay, invalidation, and whether later bars can revise the shape.
- Distinguish an author's terminology from a project's operational proxy. An internal level score is not automatically the author's canonical strength measure.
- Do not infer predictive power from a plausible chart, a small example, or a high in-sample win rate.
- Keep market mechanics distinct from signal rules: sessions, tick size, contract roll, fee schedule, and order type affect whether a setup can be executed.
- Treat risk-reward geometry as a planned ratio, not a probability or expected return.
- Record contradictions and unknowns rather than silently blending incompatible definitions.

## Deliverable

A research note should state: question; definition chosen; primary evidence; alternative definitions; assumptions; mathematical translation; timing; licensing; unresolved questions; and evidence still required. Include web citations only for sources actually opened and checked.
