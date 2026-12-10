# Pine Script and TradingView semantics

## Role

Audit an original Pine script and translate its behavior without claiming that Lightweight Charts reproduces Pine.

## Source examination

- Obtain the complete script, version, authorship/license header, imported library names and versions, and each dependency's source or published contract.
- Map each Pine series expression, var state, bar-state branch, history reference, input, plot, drawing, and alert to a TypeScript equivalent.
- If imported source is unavailable, isolate the unknown behavior behind a clearly named approximation and list what cannot be verified. Do not invent library internals.
- Keep original formula behavior separate from site extensions and expose intentional extensions as options or documented divergences.

## Temporal model

- Pine runs calculations in an execution model tied to bars and realtime updates. Determine whether a value executes intrabar, rolls back, commits at close, or is gated by a bar-state condition.
- Track bar index, pivot location, right-side confirmation, and order-fill time separately.
- Understand request.security timeframe and merge/lookahead behavior before porting multi-timeframe values. A longer period on lower-timeframe bars is not generally identical to evaluating an indicator on actual higher-timeframe bars.
- Do not use future higher-timeframe values before the corresponding higher-timeframe bar is confirmed.
- Test realtime/open-bar behavior and historical behavior separately. Identify repainting in the original instead of silently removing or recreating it.

## Drawing and strategy translation

- Preserve line anchors, extension, gaps, deletion, object quotas, overlap rules, and cleanup conditions where specified.
- Separate a plotted theoretical level from an executable order or a backtested fill.
- Pine strategy fills depend on strategy settings, broker emulator rules, calc-on-order-fill, process-orders-on-close, slippage, commission, and intrabar assumptions. Reproduce only the documented contract.
- Compare identical OHLCV data and exact parameter settings against Pine outputs at each bar. Report mismatches, unavailable dependencies, and chosen tolerances.
