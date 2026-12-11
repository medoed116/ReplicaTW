# 11.4.3.2 — Business validation всех девяти адаптеров

[Staging API](bounded-staging.md) и [producer format/budgets](bounded-sync.md) сохранены. Все девять projections проходят business validation перед atomic commit. FVG/Liquidity сохраняют прежний compatibility label `business-pilot`; остальные семь публикуют `business-validated`. Structural-only публикаций больше нет.

## Реализация

Существующие Delta snapshot validators переиспользованы через borrowed validation: временные ID maps и replay metadata ссылаются на staging nodes. Полный `structuredClone` графа не создаётся; legacy synchronize по-прежнему отделяет mutable payload. BPR требует исходную alias identity histories/events вместо исправления повреждённого графа. OB валидирует непосредственно decoded graph, не создавая полный legacy numeric registry.

| Адаптер | Business checks |
| --- | --- |
| FVG | прежний canonical context, IDs, geometry, времена, lifecycle/depth/flags, dense collections |
| Liquidity | прежний replay геометрий/активаций/events, pivot links, stats, dense обязательные collections |
| IFVG | исходные FVG и independent observer после filled, inversion/candidate/zone coverage, direction/CE, deadlines, retest links, mitigation/lifecycle |
| BPR | opposite parent IDs, точное пересечение/CE/min width, историческая совместная активность, formation distance, neutral lifecycle, event/history aliases |
| Displacement | normalized context, ATR warmup/count/numeric points, impulse IDs/order, previous ATR baseline |
| Pivots | canonical options/IDs, strict metadata order, high→low, confirmation/preliminary chronology |
| Structure | pivot/level registries, activation links, HH/HL/LH/LL/EH/EL geometry, state trend и latest pivots, BOS/CHoCH priority, retired activations |
| Dealing Range | pair/activation IDs, pivot links, geometry/EQ/Fibonacci/OTE, exclusions, observations, break/supersede lifecycle |
| Order Blocks | source/evidence graph, canonical candidate/zone/activation IDs, candidate outcomes, expiry, mitigation, invalidation, breaker parent/retest и запрет chained breakers |

Все business arrays должны быть плотными. Generic structural codec по-прежнему сохраняет sparse arrays, own undefined, special numbers и различные объекты с одинаковым market ID. Эти возможности формата не делают некорректный business payload допустимым. Проверки плотности и сроков выполняются до publication. Дополнительные maps/sets имеют линейную стоимость в пределах прежних node/edge/time budgets.

Финальный validator не получает OHLC. Он проверяет самосогласованность доступной evidence, времён, ID, геометрии и lifecycle, а не заново доказывает математическое обнаружение экстремумов, ATR или свечных условий. Сквозные тесты с OHLC проверяют совпадение с batch/независимыми эталонами; это отдельный уровень проверки.

## Atomic refusal и continuity

Любой отказ final validation очищает staging/timer; `current()` недоступен, прежний `lastKnown()` остаётся тем же immutable graph. Commit замораживает nodes на месте, без второго полного графа. Ownership/dispose и budgets не изменены.

OB bootstrap остаётся `order-block-graph-v1`: distinct same-ID source/evidence objects и aliases сохраняются, но bootstrap node numbers **не являются** legacy Delta registry numbers. `deltaContinuity: requires-legacy-resync` сохраняется. Следующему этапу нужен явный object-identity bridge с проверкой последующих registry references либо согласованный legacy resync. Business validation не устанавливает транспортную continuity и не включает Worker интеграцию.

## Проверка

`tests/bounded-all-business.test.ts`: все9 каждый небольшой prefix, mirrors/delayed/open/packet, golden IFVG/BPR/OB lifecycle; resealed faults с корректными hash/totals ломают geometry/links/IDs/depth/aliases/density. Проверяется отказ до publication и неизменность lastKnown. Pivots сверяются с принятым batch; Displacement — с batch и atr(); остальные — с существующими независимыми reference, без их изменения. Независимость reference ограничена прежними проверенными зависимыми ядрами.

[Воспроизводимые измерения](benchmark-bounded-all-business.jsonl): `bun scripts/benchmark-bounded-all-business.ts`. Отдельный процесс для adapter/size/workload/mode; 500/5000, raw/staging/old+staging, 512MiB RSS/60s process guards. Producer/apply/validation/commit и verification учитываются отдельно. Verification может удерживать дополнительный raw graph только в отдельной помеченной фазе. `budget-refusal` и `incomplete` не являются завершённым round-trip. Sampled RSS не равен точному peak или RAM конкретного ядра; запрос GC не гарантирует освобождения RSS.

Математика, Worker/Delta payload API, защитные лимиты и UI не менялись. Мобильная готовность не заявляется: memory/compact/chunked initial-sync gate (Liquidity972МБ, Dealing Range255МБ, OB285МБ legacy JSON на50k) остаётся обязательным. Персональное назначение pricesketch и приоритеты Classic Price Action/Profitunity сохранены.

Фактическая приёмка: 444 теста / 0 ошибок, build и isolated smoke build успешны; внутренние ссылки и git diff --check чистые. Из102 изолированных процессов все завершены без process errors; 20 budget refusals и 10 пропусков второго old+staging прохода сохранены отдельно. Успешных publication (включая initial-old): 72. Максимальный sampled RSS всего дочернего процесса: 470.3 MiB; это не память исключительно validator и не мобильный замер.

11.4.4: [Worker handoff и OB identity bridge](worker-bounded-sync.md) подключены opt-in. ATR overflow policy согласована с прежним Delta контрактом; standalone immutable commit и прежние API сохранены.
