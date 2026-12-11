# Smart Money Concepts и ICT

- [Рыночная структура](market-structure.md)
- [Ликвидность](liquidity.md)
- [Ордер-блоки](order-blocks.md)
- [Дисбалансы](imbalances.md)
- [Импульс](displacement.md)
- [Диапазон и зоны](premium-discount.md)
- [ICT модели](ict-models.md)
- [Мультитаймфреймность](multi-timeframe.md)
- [SMT divergence](smt.md)
- [Адаптация MOEX](moex.md)

- [Архитектура](architecture.md)
- [Источники и статусы](sources.md)

Формулы раздела — проверяемые проектные соглашения, а не заявление об идентичности методологии ICT. Сигналы после подтверждения закрытых свечей; нарисованный исторический pivot сам по себе не является доступным сигналом. Доказательность прибыльности не установлена.

- [Реализованные вычислители и автомат структуры](structure-engine.md)
- [Независимая валидация и оптимизация 5.1](validation-5.1.md)
- [Liquidity Engine: правила, состояния и API](liquidity-engine.md)
- [Независимая валидация и производительность этапа 6](liquidity-validation.md)
- [Отложенные календарные и диапазонные контракты](liquidity-deferred.md)
- [Order Block Engine и отдельная модель Breaker](order-block-engine.md)
- [Независимые тесты и измерения этапа 7](order-block-validation.md)
- [Исследованные источники и пределы авторской сверки OB](order-block-sources.md)

- [IFVG: модель, API и состояния подэтапа 8.2](ifvg-engine.md)
- [Этап 8: выполненные проверки и оставшаяся область](imbalance-validation.md)
- [BPR: строгая нейтральная модель и API](bpr-engine.md)
- [Источники дисбалансов: IFVG/BPR/VI/Void/NDOG/NWOG](imbalance-sources.md)
- [Воспроизводимые измерения этапа8.4](benchmark-imbalance.jsonl)
- [Dealing Range: пара pivot, версии, EQ/Fibonacci/OTE](dealing-range-engine.md)
- [Этап9: ручные тесты и простой benchmark](dealing-range-validation.md)
- [Multi-Timeframe: время решений, timeline и API](multi-timeframe-engine.md)
- [Этап10: независимая синхронизация и замеры](multi-timeframe-validation.md)
- [Compact History v1: обратимый словарь ID и объектный граф](compact-history.md)
- [Incremental FVG: append, safe snapshot, rebuild и замеры](incremental-fvg.md)
- [Incremental IFVG: общее ядро и сохранённые источники/истории](incremental-ifvg.md)
- [Incremental BPR: порядок фаз и малые замеры](incremental-bpr.md)
- [Incremental ATR/Displacement: арифметика и временной контракт](incremental-displacement.md)

- [Incremental Pivots](incremental-pivots.md) — сохранение подтверждений и изменяемый preliminary tail.

- [Incremental Market Structure](incremental-structure.md) — общее stateful ядро и поток новых confirmed pivots.

- [Incremental Liquidity](incremental-liquidity.md) — общее ядро, текущие confirmed pivots и previous ATR.

- [Incremental Dealing Range](incremental-dealing-range.md) — общее ядро, новые confirmed pivots и история версий.

- [Incremental Order Blocks & Breakers](incremental-order-blocks.md) — общее replay ядро и поток зависимостей текущего бара.

- [Delta API v1 / FVG](delta-api.md) — opt-in session, ограниченный журнал, resync и consumer.

- [Memory & Initial Sync Audit11.4.1](memory-audit.md) — владение, isolated RSS/heap, compact/raw, ресурсные ограничения и план bounded chunked sync.

- [Bounded Initial Sync Producer v1](bounded-sync.md) — FVG/Liquidity pilot, checkpoint, lazy chunks, budgets, integrity и test-only round-trip.

- [Bounded Staging Consumer](bounded-staging.md) — structural assembly всех9, атомарная publication, FVG/Liquidity business pilot и fault matrix.

- [Все9 bounded business validators](bounded-all-business.md) — borrowed Delta checks, atomic refusal и OB continuity boundary.

- [Bounded Worker Integration всех9](worker-bounded-sync.md) — chunk/ACK, staging handoff, OB registry identity bridge и live Delta.

- [11.4.5 — Итоговая приёмка](final-acceptance.md) — pre-clone limits, last-Delta watermark, raw/compact/bounded Chromium и on-demand mobile diagnostics.
