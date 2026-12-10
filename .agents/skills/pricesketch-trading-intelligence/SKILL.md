---
name: pricesketch-trading-intelligence
description: Apply for research, design, implementation, testing, or review of trading indicators, strategies, scanners, chart patterns, market data, and quantitative calculations in pricesketch.
---

# pricesketch Trading Intelligence

Use this skill for any work involving trading logic, indicator calculations, strategy conditions, scanners, patterns, OHLCV or trade data, multi-timeframe calculations, signal history, or backtests.

## Mandatory workflow

1. Read repository instructions and inspect current code, tests, data contracts, timeframe model, and Git state before proposing or changing code.
2. Classify the request: mathematical indicator, authored trading method, data adapter, signal scanner, visualization, historical simulation, or a combination.
3. Read only the reference files needed for the request. Start from the selection map below; load the remaining knowledge base only when required.
4. Locate primary sources and record their exact version, formula, parameter convention, timing semantics, and license. If a source cannot be accessed, say so and do not reconstruct its contents from memory as verified fact.
5. Write a mathematical and behavioral specification before implementation. Define input fields, units, initial state, warmup, output timestamps, open-bar policy, confirmation policy, invalid-data handling, and relevant boundaries.
6. Keep pure calculations deterministic and independent of the DOM and Lightweight Charts. Use an adapter for rendering and existing application state.
7. Prevent future-data leakage. Distinguish pivot location from confirmation time, signal time from display time, and provisional from closed-bar output.
8. Add or update meaningful fixtures and tests for normal, boundary, degenerate, missing-data, sequential-update, and historical replay cases. Compare against an independent reference when one exists.
9. Review performance and memory on mobile-sized workloads. Decompose modules when cohesion, testability, or ownership boundaries justify it. Do not impose artificial limits on lines, file size, function size, or module size.
10. Report what changed, sources actually checked, tests actually run, unresolved assumptions, and limits. Never equate compilation or a plausible chart with mathematical equivalence or trading performance.

## Knowledge selection

- Research, definitions, source quality, and methodological claims: references/trading-research.md
- Formulas, smoothing, precision, warmup, and numerical behavior: references/quant-mathematics.md
- Module design, state, UI adapters, and Lightweight Charts: references/indicator-engineering.md
- TradingView Pine semantics and porting: references/pine-script-expert.md
- MOEX feed, sessions, timeframes, futures, and trade tape: references/market-data-moex.md
- Levels, pivots, footprint, and order-flow concepts: references/market-structure-orderflow.md
- Independent code and repaint/lookahead audit: references/indicator-auditor.md
- Replay, execution assumptions, metrics, and statistical validation: references/backtesting-validation.md
- Project standards, architecture facts, source register, and existing-indicator audit: `../../../docs/trading-intelligence/` from this skill directory.

## Evidence labels

Use the project categories and verification statuses in docs/trading-intelligence/validation-standard.md. Attach evidence to each claim. Keep these dimensions separate:
- source fidelity,
- mathematical correctness,
- causal/temporal correctness,
- implementation robustness,
- visual behavior,
- statistical strategy performance.

A component can pass one dimension and remain unverified in another. Mark project-specific heuristics and approximations explicitly.

## Scope and safety

Follow the user's requested scope. Do not silently change an indicator's logic while auditing or adding a different module. Preserve pricesketch naming, persistence, and data-version conventions. Keep comments and commit messages in Russian as required by repository instructions. Reports should identify mobile checks that remain to be done when relevant.

Для Smart Money Concepts, ICT и Price Action дополнительно применяй соседний навык `../pricesketch-smc-ict-expert/SKILL.md`.
