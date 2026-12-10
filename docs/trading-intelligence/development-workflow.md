# Development workflow

## 1. Scope and baseline

- Confirm the requested scope, allowed paths, current branch, HEAD and dirty state.
- Read relevant AGENTS.md and the toolkit skill; inspect the current implementation before editing.
- Record which validation commands are available. Do not install tools unless specifically authorized.
- Run existing checks before changes when possible; record exact commands, outcomes and environment limitations.
- Keep unrelated working-tree changes intact.

### Baseline for this knowledge-base setup

- Checkout observed at `db942f2d3fa74c96834916bbfa714a196ad2ab08` on branch `codex/drawing-default-width-coordinates`, initially clean.
- `bun test` and `bun run build` could not run because Bun is not installed in this cloud environment. Bun was not installed as part of the audit.
- Equivalent configured production build command `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vite build` passed before documentation changes. The same command is rerun after this documentation-only change.
- No tests were added or run for the documentation-only change. Existing test files were inspected as part of the indicator inventory.

## 2. Research and specification

- Identify original sources and license before implementing a named method or port.
- Record source version and distinguish canonical rules from site-specific modifications and heuristics.
- Use templates/indicator-specification.md. State data requirements, units, timeframe boundaries, formulas, initialization, warmup, missing-data policy, timing, status transitions and outputs.
- Review the actual market data contract and session model. Do not assume streaming trades, complete footprint, or true higher-timeframe data.

## 3. Design and implementation

- Keep calculation, orchestration, rendering and persistence responsibilities explicit.
- Prefer pure deterministic calculations with typed inputs and outputs.
- Define batch and incremental update semantics and how a revised source candle invalidates prior output.
- Use existing chart state, ticker/timeframe selection, tick metadata, visibility controls and data-version rules where applicable.
- Make provisional and confirmed output distinguishable.
- Avoid production-code changes during a requested audit-only task.

## 4. Verification

- Add or update fixtures for formula examples, initialization, boundaries, degenerate data, invalid inputs, and signal timing.
- Test sequential replay and future-bar append invariance for confirmed history.
- Differential-test against an independent implementation where available; align seeds, inputs, versions and tolerances.
- For strategies, state fill timing, price gaps, costs and same-bar ambiguity. Separate mathematical validation from profitability evidence.
- Run relevant tests, type-check and build when the environment permits. If a tool is unavailable, do not install it silently; use only equivalent already-installed checks and report the gap.
- Review the final diff and verify that files outside the authorized scope remain unchanged.

## 5. Reporting and handoff

Report changed files, formula/source provenance, tests actually run, outcomes, browser/mobile checks not performed, approximations, unresolved issues, and Git branch state. Do not claim an automatic merge or push unless one actually occurred. For a phone workflow, explain which branch/PR action remains and what the user can review.

## Cloud and scheduled data

Market snapshot collection/deployment is separate from indicator calculation. Do not start publication or alter GitHub Actions unless requested. Protect GitHub tokens and never echo their values.
