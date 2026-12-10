# Market-data limitations in pricesketch

## Observed collection path

Source code uses MOEX ISS. The GitHub Pages workflow is scheduled every ten minutes at UTC minutes 03, 13, 23, 33, 43, and 53, and can also be manually dispatched. A browser tab polls the published snapshot on a shorter interval; this is not a WebSocket market stream or a guaranteed real-time feed.

The current build requests base frames 1m, 10m, 1h, and D. The collection windows are approximately 38 calendar days for 1m/10m, 240 days for 1h, and 1830 days for D. The output is paged in 500-candle files; tail.json stores 16 newest candles. The client validates a dataVersion and caches history in IndexedDB.

Derived frames in src/data/aggregate.ts:
- 5m, 15m, and 30m are assembled from 1m data.
- 3h and 4h are assembled from 1h data on an MSK midnight grid.
- W and M are assembled from D candles.
- 10m and 1h are loaded from MOEX rather than derived in the client.

MOEX daily bars are consumed as source data. Weekly/monthly and intraday grouping semantics are therefore not interchangeable across instruments or venues. Current support is for six coded MOEX instruments, not an unrestricted symbol universe.

## Validation and fallback

The data builder checks finite prices/volume, OHLC ordering, timestamp grid for selected base frames, and records rejected candles. A failed or incomplete fetch may preserve a previous published snapshot. The report has stale/incomplete information, but the UI's selected data may still be older than a reader expects. Check updatedAt, lastMinute and stale indicators before interpreting recent signals.

The client validates sorted unique timestamps and finite values, but additional domain invariants may be enforced by the build-time filter rather than every client code path. A snapshot timestamp is a publication timestamp, not the exchange event time.

## MOEX trade tape and Footprint

scripts/market-trades.ts requests reversed trades pages with limit 5000 and start offsets from 0 while start < 20000. It stops on an empty page or when a page adds no new trade identifiers. Thus the configured ceiling is at most four pages/20,000 raw rows; the observed unique count may be lower. The collector writes a recent tape snapshot, not a historical tick database or guaranteed complete coverage of a whole candle/session. Live source retention, actual page counts, session coverage and gaps were not measured in this audit.

Trades are deduplicated by TRADENO, timestamped from TRADEDATE/TRADETIME or SYSTIME fallback, and grouped by minute and price. BUYSELL B and S are put in separate buckets; any other value remains unknown. The project has not verified from external MOEX documentation whether BUYSELL denotes aggressor direction for every board. Therefore the display should not automatically be called buyer/seller aggressor delta or full order flow.

QUANTITY is treated in code as lots/contracts. It is not normalized across securities. The index ticker IRUS is excluded from tape publication by the collector; tape publication is attempted for other securities when security metadata is available. Futures resolve to a selected active contract for current tape, while historical candles for continuous tickers combine contract histories.

## Two different volume profiles

1. The chart indicator in src/chart/indicators.ts uses 24 fixed bins over the selected recent bars' low-high range. Each bar contributes its entire volume to one bin based on typical price (H+L+C)/3. This is a candle-based proxy, not transaction-at-price.
2. The drawing tool in src/drawings/volume-profile.ts selects bars between two chart times and distributes each candle's volume across price bins in proportion to OHLC range overlap. It calculates a peak bin and expands a 70% value area. This is also an estimate, and the uniform-within-range assumption is not observed trade distribution.

The footprint is the only one of these three displays derived from trade rows, and it is still limited by the recent tape sample and classification gaps. The three outputs must not be conflated.

## Futures and continuous contracts

GD1 and NG1 histories are formed by loading contract-specific candles across contract expiry intervals and concatenating chronological results. The inspected code does not show back-adjustment of prices at roll boundaries. A discontinuity can therefore affect moving averages, ATR, swing detection, ratios and historical strategy levels. Current tape is associated with an active contract rather than an adjusted continuous history.

Before using these series for long-horizon comparison or normalized signals, verify contract boundaries and decide whether raw splice, ratio adjustment, difference adjustment, or individual-contract analysis matches the intended method. Do not silently adjust prices.

## What remains unknown

- Current live snapshot freshness and actual MOEX coverage.
- Whether every archived source page is retained and complete.
- Exact exchange interpretation of BUYSELL and all volume units across listed boards.
- Intraday tape coverage fraction for each footprint candle.
- MOEX API retention, rate-limit and pagination guarantees at current date.
- Corporate actions/continuous future adjustments beyond what the inspected code implements.

These require current MOEX documentation or measurements from actual published data. Do not state them as verified facts.
