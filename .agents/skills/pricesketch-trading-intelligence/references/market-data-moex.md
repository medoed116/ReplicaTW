# MOEX market data

## Role

Treat exchange data fields, calendars, and publication mechanics as part of the calculation specification.

## Source and data contract

Read the application's current MOEX ISS adapter and collection scripts before relying on an old note. Record board, engine, security identifier, interval parameter, response columns, timestamp timezone, paging, retry behavior, data-quality filter, and fallback policy. Validate OHLC invariants, finite values, volume domain, monotonic timestamps, duplicates, and gaps.

Do not assume all instruments share a board, volume unit, session calendar, or trading schedule. Record instrument metadata and distinguish security IDs from user-facing continuous tickers.

## Time and aggregation

- Declare timezone and bar timestamp convention (open time or close time).
- Test interval boundaries, session breaks, weekends, shortened sessions, month/year transitions, timezone assumptions, and partial bars.
- Aggregation must preserve first open, maximum high, minimum low, final close, and summed volume. Explain how missing source bars affect completeness.
- A daily/weekly/monthly candle may be exchange-defined or locally aggregated; document which. Avoid mixing exchange session definitions with UTC-day assumptions.
- Do not call a derived or emulated higher timeframe a true higher-timeframe series.
- Confirm whether the source includes the active unfinished candle.

## Trades and order flow

- A trade tape is only as complete as its requested range, page limits, permissions, and source retention. Record actual rows, first/last trade time, gaps, and whether all sides are classified.
- State what BUYSELL side means in the specific exchange feed. Unclassified rows must remain unknown, not be forced into buyer/seller aggressor flow.
- QUANTITY may be lots or contracts, not base units or notional. Never compare raw amounts across instruments without normalization.
- A finite recent tape sample must not be presented as complete historical footprint or full order flow.
- A candle-derived profile allocates volume by an explicit model and is not real transaction-at-price data.

## Current project evidence

Current code inspection shows periodic static snapshots, not a continuous market stream. The production data build uses MOEX ISS, local aggregation, quality checks, and a prior-snapshot fallback. The trade-tape collector requests reversed pages with a configured ceiling; current live completeness and retention were not measured in this audit. See `../../../../docs/trading-intelligence/market-data-limitations.md` from this reference file.
