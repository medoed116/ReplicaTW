# Validation standard

## Algorithm categories

Assign a category to the implemented behavior, not merely to its name:

- **Canonical indicator** — exact published definition, parameters, initialization and timing are specified and faithfully implemented from authoritative evidence.
- **Reference-compatible** — deliberately matches a named implementation/version on a defined input contract, with documented tolerances.
- **Author modification** — a named/base indicator with one or more explicit changes.
- **Approximation** — substitutes missing data, a dependency, or a required calculation with a documented proxy.
- **Heuristic** — operational rule or threshold chosen by the project where the source provides no unique formal algorithm.
- **Experimental** — proposal whose behavior and limitations remain under active investigation.

These categories are not quality rankings. A heuristic can be useful while not canonical.

## Verification statuses

- **Not checked** — code or source not sufficiently inspected.
- **Specified** — formula, inputs, timing and edge behavior are written down.
- **Mathematically tested** — meaningful independent expected-value and boundary tests pass.
- **Reference-compared** — outputs compared with a named independent implementation on identical data/settings and tolerances recorded.
- **Historical and sequentially tested** — causal replay, open/closed bar behavior and history stability have been checked.
- **Comprehensively audited** — prior levels of evidence, data assumptions, integration, performance and review of unresolved risks are documented.

Report the highest level supported by recorded evidence, but also report important dimensions separately. A completed build or test suite alone never advances an algorithm to reference-compared or comprehensive.

## Evidence matrix

For each indicator, strategy or scanner record:

| Dimension | Evidence |
|---|---|
| Source fidelity | Authoritative source, exact version, license, formula comparison |
| Mathematical correctness | Independent vectors, invariants, boundary and numerical-safety checks |
| Temporal correctness | Closed/open candle semantics, causal replay, pivot confirmation, no lookahead |
| Data correctness | Feed fields, units, coverage, sessions, roll behavior and quality |
| Execution validity | Order type, timing, tick rounding, fees, slippage and ambiguous bars |
| Integration | Ticker/timeframe changes, visibility, disposal, persistence and mobile UI |
| Statistical evidence | Sample, out-of-sample method, uncertainty, costs, regimes and selection controls |

## Required adversarial checks

Include flat and monotonic data, zero range, equal/plateau pivots, gaps, missing bars, duplicate times, invalid OHLC, boundary prices, inadequate history, open candle updates, future bars appended after confirmation, ticker changes, timeframe changes, correction of a prior candle, and a bar touching both stop and target where applicable.

## Claim language

Use precise phrasing: “unit tests cover these cases”, “matched this named oracle within this tolerance”, or “not checked against the source”. Do not say “accurate”, “confirmed”, “canonical”, “non-repainting”, “profitable”, or “works in real time” without defining and presenting relevant evidence.
