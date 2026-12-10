# Engineering conventions

## Project identity and product scope

The official application and repository name is pricesketch, lowercase. Trading Intelligence Toolkit is internal engineering infrastructure; it is not a product rename, UI name, or persistence namespace. Preserve published routes, application identity, local data, drawings, and settings unless a task specifically authorizes a compatible migration.

## Code quality

- Do not set artificial limits on lines in files, classes, functions, or modules.
- Let code size follow problem complexity, implementation completeness, and architectural need.
- Never weaken mathematical, trading, or software logic to reduce code size.
- Do not remove validation, comments, types, exception handling, or tests just to make a file smaller.
- Split modules when separation improves cohesion, readability, testability, performance, or long-term maintenance.
- Avoid both unjustified fragmentation and unrelated components combined into one module.
- Prefer complete, clear, professional implementations over compressed code.
- Prioritize mathematical correctness, functional completeness, reliability, performance, readability, and long-term maintainability.
- Keep dependencies minimal and justified; preserve strict TypeScript types and current project conventions.

## Data and time

- Preserve the existing MoexCandle contract unless a migration is explicitly designed.
- Treat timestamps and bar-boundary conventions as part of the algorithm input.
- State whether values use open time, close time, Moscow time, exchange session date, or UTC.
- Use documented instrument tick sizes for execution-price rounding. Do not conflate display precision with tick size.
- Track ticker, timeframe, data version, source and update time in reproducible outputs when applicable.
- Treat missing, stale, partial and provisional inputs explicitly.

## Signal contracts

For each event, identify instrument, timeframe, side/direction where applicable, event type, observation bar, confirmation bar, status, and reason. Do not compress “no signal”, “not warmed up”, “filtered”, “data unavailable”, and “pending” into one status.

## Reproducibility

Use deterministic fixtures and explicit configuration. Freeze source versions and settings for reference comparisons. Keep expected outputs independent of the implementation under test. Include units in names or documentation where ambiguity is possible.

## Language and interface

Repository comments and commit messages are in Russian. User reports should use the user's language and clearly distinguish implementation evidence from uncertainty. Keep touch interaction and dark mobile-first presentation in scope when changing UI; this toolkit itself does not add a user interface by default.

## Persistence

Version new settings and validate parsed values. If keys or IndexedDB stores change, implement migration or preserve the old schema; do not strand drawings or user preferences. Never store secrets in fixtures or reports.
