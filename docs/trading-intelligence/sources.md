# Source register

## Verification policy

A listed URL is a pointer, not evidence that its content was read. This audit inspected the repository's own code, AGENTS.md, README, package/configuration, tests, and workflow. External sites were not opened in this task. Therefore the external entries below are authoritative-source candidates with status “not yet checked here”. Before relying on a formula, record the exact version, section, access date, relevant statement, and license.

Do not quote or paraphrase an inaccessible page as verified. Prefer the author or maintainer's source. Record secondary sources separately.

## Primary documentation candidates — not yet checked in this audit

| Source | Link | Intended use | Status |
|---|---|---|---|
| Pine Script documentation | [TradingView Pine Script Docs](https://www.tradingview.com/pine-script-docs/) | Language, runtime, types, execution and scripts | Link recorded; content/version not checked |
| Pine Script reference | [TradingView Pine Script Reference](https://www.tradingview.com/pine-script-reference/) | Exact built-in function signatures and semantics | Link recorded; content/version not checked |
| Execution model | [TradingView execution model](https://www.tradingview.com/pine-script-docs/language/execution-model/) | Historical/realtime executions, rollback and confirmation | Link recorded; content/version not checked |
| Repainting | [TradingView repainting](https://www.tradingview.com/pine-script-docs/concepts/repainting/) | Realtime changes, pivots and historical stability | Link recorded; content/version not checked |
| Lightweight Charts | [TradingView Lightweight Charts documentation](https://tradingview.github.io/lightweight-charts/docs) | Chart API, primitives, series, markers and lifecycle | Link recorded; installed version 5.3.x seen in package config; docs not checked |
| TA-Lib | [TA-Lib site](https://ta-lib.org/) and [source repository](https://github.com/TA-Lib/ta-lib) | Comparative formulas, lookback and initialization | Links recorded; version and source not checked |
| QuantConnect LEAN indicators | [LEAN repository](https://github.com/QuantConnect/Lean) and [indicator concepts](https://www.quantconnect.com/docs/v2/writing-algorithms/indicators/key-concepts) | Independent indicator implementations and tests | Links recorded; source/tests not checked |
| MOEX ISS | [MOEX ISS overview](https://www.moex.com/a2193) and [ISS API root](https://iss.moex.com/iss/) | Exchange API fields, calendars, trades and candle semantics | Links recorded; current API documentation not checked |
| Author publications | Find the original publication or licensed source for each named method | Definitions, authorship, formulas and permitted adaptation | Must be located per method; not yet checked |
| Professional literature | Use identifiable editions of technical-analysis, statistics, numerical-analysis and quantitative-finance books | Context, derivations and limitations | No particular title/edition verified in this audit |

Reference URLs can change. Revalidate them when used. Never imply that a method's author endorses this implementation.

## Secondary materials

Secondary material may help discover alternate definitions or terminology. It must be labeled as secondary and must not override a contradictory primary source without explicit rationale. Trading blogs, forum posts, videos, chart screenshots, and generated summaries are not sufficient to establish canonical formulas.

## Sources actually inspected for this baseline

These are project artifacts, not independent external references:

- Repository AGENTS.md, README.md, package.json, vite.config.ts, tsconfig.json.
- src/data market adapter, aggregation, timeframe, MOEX, storage, session and trade-tape code.
- scripts for MOEX candle collection, data quality, tape collection, roll-series handling and GitHub Pages workflow.
- Indicator/strategy source modules and corresponding tests listed in existing-indicators-audit.md.
- public/data/market/manifest.json as checked into the current checkout.

This confirms what the project code does; it does not validate that code against exchange documentation or an independent numerical oracle.

## License and attribution

Before copying or porting source code, inspect its license and preserve required notices. A method name is not a license to copy its implementation. For Pine imports, record library path and version, obtain the dependency source or explicitly mark its behavior as unknown, and keep independent project extensions distinguishable from the upstream algorithm.
