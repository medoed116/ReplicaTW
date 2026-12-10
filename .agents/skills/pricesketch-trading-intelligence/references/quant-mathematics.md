# Quantitative mathematics

## Role

Specify and independently reason about numerical calculations used by indicators, filters, trade sizing, and signal evaluation.

## Required specification

For each calculation declare:
- input series and price field (close, midpoint, typical price, OHLC, volume);
- units, scale, currency, and instrument tick;
- window convention, indexing, and whether the current candle is included;
- initial seed, warmup length, missing-value behavior, and reset conditions;
- recurrence, rounding point, and comparison tolerance;
- output alignment to source bars and when a value is final.

Do not use a formula name as a substitute for these details. EMA, ATR, RSI, and volume profile each have multiple valid initialization and sampling conventions.

## Numerical controls

- Validate finite inputs and domain constraints before calculations. Handle zero denominators, zero range, empty windows, constant series, overflow, and near-zero risk explicitly.
- Preserve calculation precision internally. Round for display or exchange-price execution only at a documented boundary using the symbol's tick size and a specified tie rule.
- Avoid binary floating-point equality for prices where tick arithmetic is available. Convert to integer ticks only when the instrument's price grid is known and stable.
- Separate economic rounding to ticks from UI formatting to decimal places. Display rounding must not alter signal evaluation.
- State whether an average is arithmetic, weighted, exponentially smoothed, or robust; define weights and normalization.
- For rolling statistics, state whether the window is full, partial, or invalid during warmup.
- For recursive calculations, test batch computation against a one-observation-at-a-time implementation.

## Common calculations to specify

- SMA: arithmetic average over a stated number of observations.
- EMA: recurrence with alpha and an explicitly defined seed.
- Wilder smoothing: recurrence distinct from common EMA alpha.
- RSI: smoothed gains/losses and a declared output for zero average loss and a flat series.
- MACD: fast and slow averages, signal average, histogram, and alignment.
- ATR: true range versus high-low range, smoothing method, and treatment of gaps/sessions.
- Volume profile: price allocation model for each observation; candle-volume distribution is an estimate unless actual transactions at price are used.

## Verification

Use hand-calculated vectors for short series, constant and monotonic vectors, step response, gaps, repeated prices, and large/small magnitudes. Compare against a named independent implementation with matching initialization. Set absolute and relative tolerances from instrument scale and reference implementation, not visual similarity. Record tolerances and floating-point differences.
