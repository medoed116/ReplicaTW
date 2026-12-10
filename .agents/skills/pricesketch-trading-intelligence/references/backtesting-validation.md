# Backtesting and validation

## Role

Build causal historical tests that model when data and orders are actually available. A backtest is an execution model, not simply a scan for later target/stop touches.

## Event timeline

For every setup define signal observation, signal confirmation, order submission/activation, entry fill, exit trigger, fill price, and cancellation/expiry. State whether entry is on close, next open, limit touch, stop trigger, or another order type. Do not count a setup using a bar before its signal was knowable.

## OHLC ambiguity

When a bar reaches entry and both stop and target, OHLC alone does not reveal intrabar order. Choose a conservative rule (often stop first), lower-timeframe reconstruction, or tick replay and label it. Document gaps through stops/limits, partial fills, spread, slippage, queue position, session closures, and halts.

## Costs and metrics

State commission, fees, spread, slippage, funding/roll costs, and contract multipliers. Report sample size, exposure, expectancy in R and currency, drawdown, tail loss, profit factor with caveats, win rate with uncertainty, and stratification by instrument/regime/timeframe. Do not select only completed winners or hide pending/censored trades.

Avoid data leakage from parameter selection. Use chronological train/validation/test splits, walk-forward evaluation, multiple-testing awareness, and a frozen final holdout. A risk/reward ratio is not expected value.

## Validation ladder

- Unit vectors: exact formula, boundaries, warmup, initialization.
- Differential: independent implementation on identical inputs.
- Sequential: replay one bar at a time, compare snapshots and open/closed behavior.
- Causality: truncate at each event, append later bars, verify confirmed history stays fixed except documented source revisions.
- Execution: explicit fill/cost/ambiguity assumptions.
- Statistical: out-of-sample and regime robustness.
- Product: current mobile chart, touch controls, rendering and stale-data states.

Record every stage actually completed. Build success validates neither signal correctness nor profitability.
