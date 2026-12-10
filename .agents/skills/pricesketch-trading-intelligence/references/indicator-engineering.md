# Indicator engineering

## Role

Design stable, deterministic calculation modules and integrate them with the chart without making chart rendering the source of truth.

## Architecture

- Keep domain input and output types explicit and strict. Public interfaces describe instrument, timeframe, bar time, units, configuration, and status.
- Put calculation in pure functions or a stateful calculation object with explicit reset/update semantics. Do not read the DOM, LocalStorage, global clock, or chart coordinates in the mathematical core.
- Let the UI own user controls and persistence. Let a chart adapter transform results into series, markers, primitives, and tooltips.
- Keep overlay lifecycle explicit: create, update, clear, hide, detach, and dispose. Avoid duplicate series or primitives on timeframe, symbol, and theme changes.
- Make signal and pattern identity stable across unchanged input snapshots. Define how corrected upstream bars invalidate cache and historical outputs.

## Streaming and history

- Implement one deterministic definition for batch history and sequential updates; test equivalence on identical closed bars.
- Treat the open bar as provisional unless a specification explicitly says otherwise. Recompute its preview without mutating confirmed history.
- For delayed pivots, preserve pivot time and confirmation time separately.
- Model warmup explicitly; expose readiness and reasons rather than manufacturing a neutral-looking numeric value.
- Bound CPU and memory by meaningful workload limits, cancellation, caches with invalidation, and visible-range rendering. Do not sacrifice correctness for arbitrary source-size constraints.

## Lightweight Charts

Lightweight Charts is a charting and interaction library, not an indicator formula engine or Pine runtime. Use the version pinned by the project and verify API semantics from its documentation and current type declarations. Put application calculations upstream of its series API.

Use native series where their semantics fit. Use custom primitives only for drawing that cannot be represented adequately by series or markers. Keep coordinate conversion inside the renderer, do not store screen coordinates as market data, and request redraws on data, scale, viewport, and visibility changes as required by the API.

## Mobile and state

- Keep tap targets, panel expansion, scrolling, orientation, and price-scale readability in scope.
- Namespace and version persisted settings; validate loaded JSON and migrate prior schemas.
- Preserve data and drawings when changing UI state.
- Make panel state communicate loading, stale data, no signal, filtered signal, and calculation-not-ready distinctly.

## Review checklist

Input contract; causality; initialization; lifecycle; performance; rendering ownership; persistence; accessibility/touch behavior; tests; errors; cleanup; compatibility with current state notifications.
