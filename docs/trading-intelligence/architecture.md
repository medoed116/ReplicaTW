# Application architecture and integration boundary

## Observed stack

- TypeScript with strict compiler options and Vite.
- TradingView Lightweight Charts 5.3.x is the chart and interaction renderer; it does not execute Pine Script.
- Bun is the configured package manager and test runner.
- GitHub Actions builds, tests, gathers MOEX snapshots, and deploys GitHub Pages.
- Browser settings use LocalStorage; market-history and drawings use IndexedDB.
- The interface targets mobile screens and touch interaction.

These are code/configuration observations from the inspected checkout, not a production-runtime check.

## Current flow

1. scripts/fetch-market.ts and supporting scripts load and validate MOEX ISS data, aggregate selected frames, and write versioned JSON under the build output.
2. src/data/market.ts reads manifest and candle pages; src/data/market-storage.ts caches history; src/data/market-polling.ts checks for newer static snapshots.
3. src/ui/market-screen.ts selects instrument and timeframe, updates the mounted chart, and coordinates panels and data status.
4. src/chart/candlesticks.ts owns the Lightweight Charts instance, series, timeframe/ticker state, and state notifications to panels.
5. src/chart/indicators.ts currently combines several indicator calculations, control state, and chart-series rendering. Other modules contain parts of the indicator or strategy mathematics.
6. src/ui contains scanner and strategy panels; chart custom primitives and series overlays draw historical/current outputs.

## Integration recommendation

Add toolkit calculations as pure typed modules that consume existing candle and instrument contracts. Keep algorithms independent of chart state and browser storage. Integrate state through the existing market-state subscription, and render results through a separate Lightweight Charts adapter or panel component.

Recommended responsibilities:

- Domain: explicit typed inputs, configuration, event time, confirmation time, status, and units.
- Calculations: deterministic formulas with explicit initialization and warmup.
- Signals: rules and reasons, no DOM access.
- Historical replay: causal event sequence and declared fill assumptions.
- Data adapter: use existing market pages, timeframe definitions, cache/version metadata, and explicit availability.
- Chart adapter: marker/series/primitive lifecycle, coordinate transforms, visibility and cleanup.
- UI and persistence: controls, LocalStorage/IndexedDB schema version and migrations.
- Tests and fixtures: deterministic synthetic vectors plus recorded/licensed reference data when available.

The proposed src/trading-intelligence/ structure is a future integration option, not a required refactor of the existing modules. Reuse existing functionality where its contracts fit. Do not duplicate candle aggregation, price-step rules, or chart state.

## Current design constraints

The codebase separates some calculations but indicator rendering and math still share modules. Signals are consumed by mobile panels and chart overlays. Market data is a periodically published snapshot, so algorithms cannot assume a broker stream or tick-by-tick delivery. Multi-timeframe logic must use the application's actual source frames and distinguish them from emulation.

## Evidence required for an integration design

Before implementation, trace one complete path from the relevant UI setting to configuration, input data, output calculation, rendering, persistence, and tests. Record the exact files and call order. Verify whether changes to a chart state trigger recalculation and cleanup. Do not infer runtime event ordering only from file names.
