# Mathematical standards

## Specification format

Every calculation spec identifies:
- mathematical object and purpose;
- input fields and their units;
- instrument/tick assumptions;
- window length and indexing rule;
- formula and intermediate definitions;
- seed/initial state and warmup;
- recurrence versus batch definition;
- output timestamp and confirmation rule;
- rounding and tolerance;
- behavior for empty, incomplete, missing, invalid, constant, and extreme input;
- independent reference and version, if any.

## Indicator initialization

A recurrence is not fully specified by its update equation. State its seed and first valid output. For an EMA, record alpha and seed (for example, first observation or an initial SMA). For Wilder-style smoothing, record its initial arithmetic average and recurrence separately. For RSI, specify flat-series behavior and the zero-loss case. For MACD, specify fast/slow/signal parameters and how alignment begins when component averages have different valid ranges.

Warmup should be determined by the algorithm's dependency and convergence needs, not an arbitrary display convention. Return an explicit readiness state if values are unavailable. If a finite seed causes startup bias, measure or document it.

## Price and volume units

- Prices and OHLC use the source's quoted units per instrument.
- Volume units are source-specific (shares, lots, contracts, or another field convention); record the feed field and whether it is comparable.
- Return percentages, absolute points, ticks, currency P&L, and R multiples are distinct units.
- ATR must say whether it is true range or high-low range, the lookback and smoother, and its treatment of overnight/session gaps.
- A target or stop rounded to the instrument tick is an execution-level output. Unrounded analytical values may be retained separately.
- A chart label formatted to two decimals is only presentation.

## Numerical safety

Check finite input, valid period, sorted unique times, nonnegative volume where required, price ordering, positive risk, and valid denominators. Handle zero-range windows, zero losses, flat series, and missing predecessor bars explicitly. Avoid silently substituting zero for “not calculable”.

Use tolerance where floating-point operations demand it; document whether tolerance is absolute, relative, or tick-based. Compare quantities only when dimensions match. Avoid overflow-prone intermediate products when a stable equivalent exists.

## Statistical calculations

State the population and sample definition, weighting, missing observation behavior, degrees-of-freedom convention, and estimation window. Report uncertainty for estimated performance. Never select thresholds using the evaluation holdout and then report the same sample as independent evidence.

## Verification

Use hand-checkable examples, property/invariant tests, adversarial inputs, and differential comparisons. Expected values should be derived independently. Check batch versus incremental equality under the same data and initialization. A chart visual match is not a numerical reference.
