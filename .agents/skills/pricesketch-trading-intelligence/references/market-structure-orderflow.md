# Market structure and order flow

## Role

Translate chart-reading concepts into testable events while preserving the distinction between published methodology and discretionary labels.

## Structure primitives

A pivot definition must include left/right bars, tie and plateau behavior, minimum distance, volatility normalization, and confirmation delay. A level definition must include price or zone representation, clustering tolerance, update/expiry rules, touch counting, breaks, mirror behavior, and whether wick or close confirms a break.

A trend, BOS, CHoCH, liquidity sweep, imbalance/FVG, order block, compression, and retest each admit multiple definitions. Name the exact chosen definition, timeframe, session, and candle-close policy. Avoid claiming a universal meaning where literature does not specify one.

## Volume and transactions

- Volume Profile can use transaction-at-price, trade prints, tick data, or estimates spread over OHLC bars. Identify the source and allocation rule.
- Footprint cells should state aggregation timeframe, price tick/bin width, source tape interval, classified/unknown volume, and coverage.
- Delta is buy-classified minus sell-classified quantity under an explicit aggressor-side convention. If the feed's side is not verified, label the series as exchange-side classified quantity, not necessarily aggressor delta.
- CVD accumulation needs a reset/session convention and a policy for missing/incomplete tape.
- Never imply that a rendered cell establishes queue depth or resting liquidity unless order-book data supports that claim.

## Author-defined methods

For systems attributed to named authors, consult original material and define whether the code is canonical, adapted, approximate, or heuristic. A project score or filter is not an author's published rule just because it uses the same label. Attribute source code and preserve license conditions.

## Required tests

Include equal highs/lows, plateaus, gaps, session transitions, repeated touches, wick-only and close-through breaks, data corrections, incomplete bars, and exact tick-boundary cases. Test when an event first becomes knowable, not only where it is drawn.
