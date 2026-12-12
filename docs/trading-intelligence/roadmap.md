# Roadmap

This roadmap is a proposal for staged expert-system adoption. It does not authorize production-code changes on its own.

## Stage 1 — Knowledge and standards

- Establish the project skill, specialist references, conventions, source register, mathematical and validation standards, and preliminary inventory.
- Keep external-source status honest; verify authoritative sources on the relevant implementation task.
- Preserve this knowledge base as internal project infrastructure.

## Stage 2 — Close the most consequential evidence gaps

1. Verify current MOEX ISS field, timeframe, calendar, and tape semantics from current official documentation and measured snapshots.
2. Obtain the exact Pine source and library contracts for Wolfe Waves, then create same-input comparison fixtures.
3. Compare Elder's screen calculations with actual aggregated higher-timeframe series and determine which rule is intended.
4. Specify level and strength semantics for the Gerchik module against attributable source material.
5. Quantify footprint coverage and trade-side interpretation before making order-flow claims.
6. Add independent formula vectors for base indicators and measure sequential/historical consistency.

## Stage 3 — Shared calculation and replay primitives

After specifications and evidence exist, consider shared typed primitives for:
- bar validation and timeframe metadata;
- warmup/readiness;
- event timestamps and confirmation states;
- deterministic batch/sequential calculations;
- causal replay and configurable execution assumptions;
- stable cache keys tied to symbol, timeframe, config and data version.

Avoid building generic abstractions until multiple real modules need the same contract. Migrate one narrow indicator as a proven example before broad refactoring.

## Stage 4 — Evidence-driven indicator work

For each proposed new indicator:
1. complete a specification and source review;
2. choose category and validation status;
3. implement calculation separately from rendering;
4. compare on deterministic fixtures;
5. test real chart behavior and mobile controls;
6. record remaining evidence and limitations.

## Stage 5 — Statistical strategy validation

Only after signal timing and fill behavior are specified:
- add fees, spread, slippage and roll effects;
- separate strategy samples chronologically;
- report uncertainty and sample selection;
- compare regimes and instruments;
- reserve a holdout for final evaluation.

A better backtest does not make the underlying method profitable; a profitable sample does not establish a correct indicator port.

## Дальнейшая проверка Indicator Engine

Проверить конечность и уникальность временных меток на всех входах, полноценность OHLC-инвариантов, историческую стабильность на каждом префиксе, независимое побарное сравнение с внешними эталонами и контракт подтверждения фракталов и дивергенций. Это задачи последующего аудита, а не результаты текущего исследования.

Для будущей работы с рыночной структурой использовать [SMC/ICT](knowledge/smc-ict/README.md), сначала подтвердив определения и источники.

## Этап 6 — независимое ядро потенциальной ликвидности

На основе проверенных Pivot/ATR/EventTime добавлен [Liquidity Engine](knowledge/smc-ict/liquidity-engine.md): BSL/SSL, EQH/EQL, относительные группы, sweep/run/retest, активации и неизменяемая история. Он остаётся отдельным вычислителем без подключения к UI, стратегиям и рыночному адаптеру. [Проверка этапа](knowledge/smc-ict/liquidity-validation.md) содержит независимые OHLC, причинность, численные границы и воспроизводимый бенчмарк. Приёмка PR требует отдельного аудита до слияния.

Следующие зависимости: [версионированный биржевой календарь и полнота периодов](knowledge/smc-ict/liquidity-deferred.md), Dealing Range с подтверждёнными границами и отдельная спецификация Inducement. До них PDH/PDL, PWH/PWL, Session High/Low и IRL/ERL не реализуются через предположения. Order Block, IFVG, BPR и торговые модели ICT остаются следующими независимыми этапами; наличие Liquidity Engine не разрешает их автоматическое добавление.

### Обязательные проверки перед подключением Liquidity Engine к UI

- Специфицировать и проверить инкрементальный пересчёт: append, изменение открытой свечи, задержанные данные, ревизии, смена tickSize/параметров и полное совпадение истории с batch-эталоном.
- Проверить выполнение через Web Workers: передачу данных/результатов, отмену устаревших заданий, смену инструмента/таймфрейма и детерминированность ID. Не предполагать, что текущий синхронный batch-расчёт подходит главному потоку.
- Измерить потребление памяти и сборку мусора на длинных историях, большом числе живых/перекрывающихся зон, геометрий, активаций и строковых ID; отдельно оценить стоимость передачи/копирования между потоками без удаления необходимой истории.
- Измерить реальную производительность смартфона/PWA: время расчёта, задержку касаний, прокрутку графика и длинные задачи на целевых устройствах. Облачные замеры этапа 6 не заменяют эту проверку.

Это задачи до UI-интеграции. В исправлении идентичности PR82 инкрементальный механизм, Web Workers и интерфейс не реализуются.

## Этап 7 — Order Block Engine

Добавляется отдельное вычислительное [ядро OB/Breaker](knowledge/smc-ict/order-block-engine.md) поверх проверенных structure/displacement/FVG/liquidity. [Независимая проверка](knowledge/smc-ict/order-block-validation.md) включает ручные OHLC, события зависимостей, зеркала, каждый префикс, отдельный простой эталон, идентичность и раздельные замеры prepare/replay/end-to-end с оценкой памяти. До слияния нужен независимый аудит PR.

Mitigation обычного OB реализуется как геометрическая глубина; самостоятельные Mitigation Block, Rejection Block и Propulsion Block остаются [исследованными отложенными контрактами](knowledge/smc-ict/order-blocks.md). Их неоднозначные определения не подменяются эвристикой без отдельной спецификации/приёмки. Авторская эквивалентность по [прочитанным источникам](knowledge/smc-ict/order-block-sources.md) не установлена.

Перед будущим UI-подключением по-прежнему обязательны инкрементальная проверка, Web Workers, память и реальные смартфоны из предыдущего раздела. Этот этап не реализует их, Dealing Range/MTF, IFVG/BPR и торговые модели ICT.

## Подэтап 8.2 — IFVG

Реализован [отдельный наблюдатель и IFVG](knowledge/smc-ict/ifvg-engine.md), включая инверсию после filled, последующий ретест и независимые префиксные тесты. BPR, расширенные источники и комплексные бенчмарки/изолированная память оставлены следующим подэтапам по указанию пользователя. UI, Workers и persistent incremental engine не подключены. [Фактические результаты](knowledge/smc-ict/imbalance-validation.md); draft PR84 не является приёмкой всего этапа8.


## Подэтап 8.3 — BPR

Реализован [строгий нейтральный BPR Engine](knowledge/smc-ict/bpr-engine.md): все допустимые пары одновременно активных противоположных FVG, независимая геометрия и история взаимодействий, сроки, канонический контекст с tickSize, линейный эталон и каждый исторический префикс. Принятые FVG/IFVG не менялись. [Валидация](knowledge/smc-ict/imbalance-validation.md).

Следующий подэтап8.4: комплексные воспроизводимые бенчмарки, раздельная память исходных данных/зависимостей/production/эталона/сериализации в независимых процессах, расширенное содержательное исследование источников. До интеграции с UI остаются обязательными проверки инкрементального пересчёта, Web Workers, памяти и реальной производительности смартфона. Эти механизмы сейчас не реализованы. PR84 остаётся draft для независимого аудита; весь этап8 пока не объявляется завершённым.

## Подэтап8.4 — итоговые измерения и передача на аудит

Завершена запрошенная область: [воспроизводимый benchmark и фактические JSONL](knowledge/smc-ict/benchmark-imbalance.jsonl), изолированные процессы памяти и [содержательное исследование источников](knowledge/smc-ict/imbalance-sources.md). [Полный отчёт с пределами](knowledge/smc-ict/imbalance-validation.md):54 production-замера на500/5000/50000,38 равных полных дифференциальных хешей,16 явно непроведённых сравнений на50000. Подтверждённая повторная работа IFVG при постоянных контактах устранена отдельными фронтами без изменения определений/истории; FVG и BPR не изменялись.

Обычный расчёт50000: FVG53.66мс, IFVG567.17мс, BPR243.48мс. Тяжёлый смешанный IFVG с429734 реальными событиями:72.94с; большие истории и ID остаются существенным ресурсным ограничением. Это не критерий пригодности телефона. Результаты прежних разделов8.2/8.3 являются историей подэтапов, а не текущим перечнем невыполненных работ8.4.

Следующее действие — итоговый независимый аудит существующего PR84 (Ready for review, без слияния). После итоговой приёмки и отдельного задания пользователя: этап9 Dealing Range, Premium/Discount, Equilibrium, OTE. Сейчас этап9 не реализуется. Перед подключением к UI по-прежнему обязательны инкрементальная проверка, Web Workers, память и замеры на реальном смартфоне. Персистентная/инкрементальная архитектура, календарные концепции и новые стратегии сейчас не добавлены.

## Этап9 — Dealing Range

От базы main4c1f21a добавлен независимый [Dealing Range Engine](knowledge/smc-ict/dealing-range-engine.md): два последних подтверждённых swing pivot, явная политика однотипных замен и неоднозначных dual pivot, версии/close-пробой, Premium/Discount/EQ/цены вне диапазона, Fibonacci и проектная OTE. [Ручные проверки и простой benchmark](knowledge/smc-ict/dealing-range-validation.md). Предыдущие вычислители не изменены.

Результат передаётся отдельным PR для независимого аудита, без слияния. MTF, календарная ликвидность, стратегии, Workers и UI в эту реализацию не входят. Перед будущим подключением к UI сохраняются проверки инкрементального пересчёта, памяти и физического смартфона. Наличие OTE не означает готовности торговой модели.

## Этап10 — Multi-Timeframe Engine

Добавлена независимая [синхронизация LTF/HTF](knowledge/smc-ict/multi-timeframe-engine.md) с двумя временными ограничениями, фиксированным decisionAt, snapshot timeline и source provenance. [Ручные проверки/линейный reference/сквозной пример/JSONL](knowledge/smc-ict/multi-timeframe-validation.md). Используются независимые уже сформированные ряды, существующие вычислители не дублируются. Есть missing/known/stale, canonical контексты обеих версий/tickSize, отсутствие lookahead на пакетных данных.

Работа передаётся отдельным PR без слияния. Календарная агрегация/полнота D/W/M, календарная ликвидность, SMT, стратегии, Workers, persistent incremental engine и UI остаются вне этапа. Реальный журнал получения нельзя заменить архивной загрузкой; перед будущей UI-интеграцией необходимы проверки доступности данных, памяти и физического смартфона.

## Подэтап11.1 — Compact History

Добавлен отдельный [storage/transport codec](knowledge/smc-ict/compact-history.md): словарь точных ID-строк, локальные числовые ссылки, таблица объектов/массивов, восстановление alias/undefined/порядка историй. Identity, публичные контракты прежних вычислителей и их математика не изменены. Полный round-trip проверен для FVG/IFVG/BPR/Liquidity/OB/Dealing Range. Малый benchmark500/5000 сохранён в JSONL: compact JSON около24% исходного BPR JSON. Это не доказательство снижения RAM; изолированная RAM не измерена. UI, глобальная замена ID, Workers и инкрементальность не реализованы; PR оставляется для аудита без слияния.

## Подэтап11.2.1 — Incremental FVG

Добавлен [stateful FVG Engine](knowledge/smc-ict/incremental-fvg.md) с общим FvgCore для batch и append-only обработки. Displacement filter подключён в подэтапе11.2.5 через stateful ядро; batch fallback удалён. Очереди/истории/received prefix, immutable snapshots и reset при revision/context сохранены.

## Подэтап11.2.2 — Incremental IFVG

Добавлен [IncrementalIfvgEngine](knowledge/smc-ict/incremental-ifvg.md), общее stateful ядро batch/incremental и последовательный FvgCore. Регистрация новых источников остаётся после обработки текущих IFVG; source observer после filled сохранён. Displacement подключён incremental ядром, batch fallback удалён. Полная материализация результата и safe snapshot-update остаются O(истории)/O(N).

## Подэтап11.2.3 — Incremental BPR

Добавлены [IncrementalBprEngine и общее BPR-ядро](knowledge/smc-ict/incremental-bpr.md). FvgCore сообщает только текущие переходы; displacement подключён incremental ядром без полного пересчёта. Порядок expiry→terminal parents→old BPR→new pairs, snapshots/aliases и explicit reset сохранены.

## Подэтап11.2.4 — Incremental ATR/Displacement

Добавлены отдельные [stateful ATR/Displacement Core](knowledge/smc-ict/incremental-displacement.md) и incremental wrapper с O(1) арифметическим обновлением. Displacement использует previous ATR до обновления текущим TR; seed/Wilder операции совпадают с batch. Ядро подключено к FVG/IFVG/BPR в подэтапе11.2.5. Масштабные замеры, UI и Workers не выполнялись.

## Подэтап11.2.5 — Stateful Displacement для FVG/IFVG/BPR

FVG/IFVG/BPR используют единый DisplacementCore в последовательном append. FVG на i зависит от impulse i−1; текущее событие сохраняется для следующей свечи. Включённый фильтр не запускает полный batch расчёт; прежние batch API, source phase, параметры identity и снимки сохраняются. Prefix/reference проверки для period1/3/14; PR отдельный, без автоматического слияния.

## Подэтап11.2.6.1 — Incremental Pivots

Добавлен [IncrementalPivotEngine](knowledge/smc-ict/incremental-pivots.md): подтверждённые pivots сохраняются, пересчитывается окно нового подтверждения и preliminary tail. Batch pivots и ID сохранены; preliminary видит максимум один доступный бар за closedPrefix. Полные prefix-сравнения, asymmetric/equal/dual/open/delayed/reset проверки. Market Structure/Liquidity/OB, UI, Workers и масштабные бенчмарки не входят.

## Подэтап11.2.6.2 — Incremental Market Structure

Добавлены [Structure Core и IncrementalStructureEngine](knowledge/smc-ict/incremental-structure.md). Batch и incremental используют общую математику; внутренний PivotConfirmationCore передаёт только текущие confirmed pivots. Сохранены activation lifecycle, CHoCH priority, legacy signature, immutable snapshots/aliases и reset/revisions. Полные prefix/original-oracle проверки и малые 500/5000/50000 замеры сохранены в JSONL. До интеграции остаются реальные мобильные замеры и оценка памяти; Liquidity/OB/Dealing Range, UI, Workers и публичный Delta API не подключены.

## Подэтап11.2.6.3 — Incremental Liquidity

Добавлены [Liquidity Core и IncrementalLiquidityEngine](knowledge/smc-ict/incremental-liquidity.md): прежние grouping/geometry/activation/lifecycle и статистика сохранены. Настроенные PivotConfirmationCore передают только новые confirmed pivots; ATR tolerance получает previous ATR от IncrementalAtrCore. Prefix/reference проверки и isolated ordinary/long-lived500/5000/50000 замеры сохранены в JSONL. Snapshot остаётся полной дорогой копией; до UI нужны реальные мобильные проверки и оценка памяти. UI/Workers/публичный Delta API и новые методики не добавлены.

## Подэтап11.2.6.4 — Incremental Dealing Range

Добавлены [DealingRange Core и IncrementalDealingRangeEngine](knowledge/smc-ict/incremental-dealing-range.md). Batch и incremental используют общую логику; только новые confirmed pivots поступают из PivotConfirmationCore. Порядок break→pivots→observe, dual exclusion, replacement/superseded, Fibonacci/OTE и история сохранены. Полные prefix-сверки с frozen main и замеры500/5000/50000 сохранены в JSONL. Snapshot остаётся полной копией; мобильная производительность и память требуют отдельной проверки. UI, Workers, Delta API и новые методики не добавлены.

## Подэтап11.2.6.5 — Incremental Order Blocks & Breakers

Добавлены [OrderBlock Core и IncrementalOrderBlockEngine](knowledge/smc-ict/incremental-order-blocks.md). Structure/PivotConfirmation/Displacement/FVG/Liquidity обновляются последовательно без batch fallback. Сохранены public prepare/replay, evidence causality, lifecycle и snapshots. Полные prefix/reference/statistics проверки и isolated ordinary/sticky500/5000/50000 замеры сохранены в JSONL; все размеры завершены. Sticky сохраняет142 живых блока на50000, а не50000 зон. До UI остаются мобильные замеры и оценка памяти; Workers, Delta API и новые методики не добавлены.

## Подэтап11.3.1.1 — Delta API / FVG

Добавлен [версионированный Delta API v1](knowledge/smc-ict/delta-api.md) для IncrementalFvgEngine: initial snapshot, session/generation/sequence, ограниченный журнал FvgChange и explicit resync. Consumer индексирует ID, применяет только новые зоны/transitions и отклоняет нарушения continuity. Prefix/reference/mutation проверки и500/5000/50000 initial/steady-state замеры сохранены в JSONL. Полные snapshots и история остаются дорогими; меньший payload не доказывает снижения RAM. Только FVG, без Workers/UI и новых торговых правил.

## Обязательный Pre-merge CI

Добавлен workflow `CI / test-and-build`: pull_request opened/synchronize/reopened в main и workflow_dispatch, Ubuntu/Node24/Bun1.4.5, frozen install → test → build. Перед слиянием обязателен успешный результат актуального PR HEAD; новый push требует новой успешной проверки. Отсутствующие/отменённые/pending проверки не подходят. [Настройка required status check владельцем](pre-merge-ci.md) описана отдельно; наличие workflow не включает branch protection автоматически. Pages workflow не изменён.

## Подэтап11.3.1.2 — Delta API / IFVG

[Delta API v1](knowledge/smc-ict/delta-api.md) расширен на IFVG: общая session/journal/continuity инфраструктура сохраняет контракт FVG, typed callbacks передают новые sourceFvgs/observations/candidates/zones и append transitions/history. ID-индексы consumer обеспечивают атомарный preflight, reset/resync/context hardening и mutation isolation. Полные prefix/reference проверки и ordinary/constant-contact500/5000/50000 initial/steady-state JSONL сохранены. Initial sync остаётся большим; constant-contact steady-state пакеты пусты и это явно отмечено. BPR, UI, Workers и новые методики не добавлены. Перед слиянием обязателен успешный CI актуального PR HEAD.

## Подэтап11.3.1.3 — Delta API / BPR

[Delta API v1](knowledge/smc-ict/delta-api.md) расширен на BPR через общую session/journal/continuity инфраструктуру. Зона передаётся без history, каждое новое событие — один раз с глобальным и локальным offsets; consumer восстанавливает events/history aliases и проверяет parent/pair/activation links до мутации. Prefix/reference/JSON/alias проверки и ordinary500/5000/50000, many-bpr500/5000 замеры сохранены в JSONL; ресурсных пропусков нет. Initial sync остаётся большим. Другие вычислители, UI, Workers и новые методики не добавлены. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.3.1.4 — Delta API / ATR & Displacement

[Delta API v1](knowledge/smc-ict/delta-api.md) подключён к IncrementalDisplacementEngine через прирост массивов ATR/impulses. Общие session/journal/continuity, typed offsets, атомарный consumer, время/index/ID и точный previous-ATR baseline сохранены. Prefix проверки с batch atr/displacement,500/5000/50000 initial/steady-state JSONL и непустые workloads выполнены. Математика и другие вычислители не менялись; UI/Workers не добавлены. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.3.1.5 — Delta API / Pivots

[Delta API v1](knowledge/smc-ict/delta-api.md) подключён к IncrementalPivotEngine: append confirmed с offsets и preliminary replacement только при изменении содержимого. Журнал учитывает вес всего хвоста; consumer проверяет canonical IDs/options, порядок и времена без обхода confirmed history. Сохраняются undefined-поля, dual high→low и переход preliminary→confirmed. Prefix/batch/JSON проверки и500/5000/50000 initial/steady-state JSONL выполнены с непустыми confirmed/tail изменениями. Математика и PivotConfirmationCore не менялись; другие вычислители, UI и Workers не добавлены. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.3.1.6 — Delta API / Market Structure

[Delta API v1](knowledge/smc-ict/delta-api.md) подключён к IncrementalStructureEngine: новые pivots/активации передаются один раз, events/states append используют offsets и ID-ссылки. Consumer атомарно проверяет canonical IDs, references/activation/causality и восстанавливает alias identity/undefined/summary из последнего state. Prefix/batch/frozen reference проверки и500/5000/50000 initial/steady-state JSONL с непустыми events/states выполнены. Математика/фазы и прежние API сохранены; дополнительная память реестров и большой initial sync явно описаны. Другие вычислители, UI/Workers не подключены. Перед слиянием обязателен CI актуального HEAD.


## Подэтап11.3.1.7 — Delta API / Liquidity

[Delta API v1](knowledge/smc-ict/delta-api.md) подключён к IncrementalLiquidityEngine: pivot registry, новые зоны, append geometry/activation и однократные events. ID-индексы consumer восстанавливают addedPivots/history aliases, проверяют canonical links/revisions/memberCount/activation/causality до атомарного commit. Взвешенный journal учитывает вложенные pivot-ссылки до копирования. Прежние формулы, previous ATR baseline, порядок фаз, статистика и API сохранены. Полные prefix/batch/reference проверки и ordinary/long-lived500/5000/50000 initial/steady-state JSONL выполнены с непустыми изменениями и без ресурсных пропусков. Initial payload до972МБ остаётся дорогим; RAM и смартфон не измерялись, до UI они требуют отдельной проверки. UI/Workers и другие вычислители не изменены. Перед слиянием обязателен успешный CI актуального PR HEAD.


## Подэтап11.3.1.8 — Delta API / Dealing Range & OTE

[Delta API v1](knowledge/smc-ict/delta-api.md) подключён к IncrementalDealingRangeEngine: confirmed pivots, ranges без history и единые events/observations/exclusions с offsets. Атомарный consumer сохраняет history aliases, последние опоры/active lifecycle, проверяет canonical pair/activation ID, геометрию/EQ/Fibonacci/OTE, классификацию и exclusions refs без OHLC replay. Порядок break→replacement→observation и два observations одного бара сохранены. Weighted journal учитывает Fibonacci/pivotIds до копирования. Prefix/batch/frozen reference проверки и500/5000/50000 initial/steady-state JSONL с непустыми изменениями выполнены без ресурсных пропусков. Математика, ID и прежние API сохранены; UI/Workers и другие вычислители не менялись. Перед слиянием обязателен CI актуального HEAD.

**Обязательный gate до мобильного UI:** isolated и реальные мобильные замеры RAM/пиков initial sync; проверка compact round-trip и aliases; проектирование/валидация bounded chunked initial sync с атомарной публикацией и continuity. Включить Liquidity initial JSON972478084 байта (~972МБ) и Dealing Range ~255МБ в стресс-приёмку. Эти проверки ещё не выполнены; compact/chunked транспорт здесь не реализован, текущий монолитный initial sync не сертифицирован для больших мобильных историй.

## Подэтап11.3.1.9 — Delta API / Order Blocks & Breakers

[Delta API v1](knowledge/smc-ict/delta-api.md) расширен на IncrementalOrderBlockEngine: typed create/append, offsets и реестр фактической identity evidence/source объектов, включая undefined/отсутствующие поля. Атомарный consumer сохраняет history/events aliases и проверяет candidate→OB→invalidation→breaker candidate→breaker, запрещая chained breakers. Формулы, ID, stats и dependency streams сохранены. Prefix/batch/reference/alias проверки и ordinary/sticky-contact500/5000/50000 JSONL выполнены; пустые sticky steady-state updates явно отделены от непустой formation-пробы.

Все9 Delta-адаптеров реализованы; готовность UI не заявляется. Обязательны отдельные mobile RAM/peak/compact/chunked initial-sync проверки, включая Liquidity JSON972МБ. Chunked bootstrap, UI и Workers не реализованы. Перед слиянием обязателен успешный CI актуального HEAD.

## Подэтап11.3.2.1 — Worker Foundation / FVG pilot

Добавлены [Worker Protocol v1, dispatcher/client и FVG browser entrypoint](knowledge/smc-ict/worker-protocol.md). Один in-flight, explicit backpressure/resync, structured errors, epoch/identity, timeout/termination cleanup; защитные limits6000/512/20000. Реальный Chromium smoke выполнен в отдельном Vite build/preview с /pricesketch/ base,500/5000 browser JSONL сохранён. Simulated fault/prefix тесты отделены от browser init/append smoke. Остальные8 адаптеров и production UI не подключены. Обязательный mobile RAM/compact/chunked initial-sync gate сохранён; готовность мобильного UI не заявляется. Перед слиянием обязателен CI актуального HEAD.

PR108 hardening: expected response kinds, fresh/same-session/context checks до mutation, явные состояния и запрет snapshot вне ready, cleanup consumer/session/pending/listeners. Malformed dispatcher envelope возвращает structured error. CI проверяет isolated smoke build; реальный Chromium smoke повторён локально и отделён от simulated fault tests. Мобильный memory/compact/chunked gate остаётся обязательным.

## Назначение проекта и приоритет после11.5

pricesketch — персональный mobile-first инструмент технического анализа и мониторинга цены для владельца. Приоритеты: быстрый график и ручная разметка; линии/каналы/поддержка/сопротивление/уровни; структура/ликвидность/SMC/ICT; индикаторы с проверенной математикой; MTF; сохранение настроек и разметки. После11.5 приоритет — интеграция аналитики в график, ручная разметка и мобильное удобство. Отдельное направление — собственный индикатор/авторская аналитическая система по будущей спецификации владельца, без придуманных торговых правил. [Отложено](deferred.md): Footprint, Order Flow, брокерская интеграция, заявки, автоматическая торговля, роботы, backtesting; возвращаться только по отдельному решению владельца, не удалять навсегда.

## Подэтап11.3.2.2 — IFVG/BPR Workers

Общая инфраструктура SmcWorkerClient/dispatcher расширена descriptors IFVG/BPR, FvgWorkerClient совместим. Нормализованные options/context и Delta consumers переиспользуют принятые вычислители. Защитные payload node/character budgets и отдельный BPR history limit1000 исключают большие snapshots; ресурсные пропуски честно отражаются в browser JSONL. Реальный Vite/Chromium smoke и simulated fault/prefix/reference тесты разделены. Остальные6 адаптеров и production UI не подключены. Обязательный CI smoke build и mobile memory/compact/chunked initial-sync gate сохранены.

## Подэтап11.3.2.3 — ATR/Displacement и Pivots Workers

Добавлены два descriptors в общую Worker инфраструктуру: прежние displacementParameters/defaultDisplacement и pivotParameters обеспечивают atomic local preflight; Delta consumers сохраняют ATR baseline/warmup и confirmed/preliminary pivots, включая dual high→low и undefined. Новые бюджеты6000 history/512 packet/20000 payload objects/8M characters. CI smoke build сохранён; реальный Chromium smoke выполнен для всех5 адаптеров с прежними IFVG/BPR budget skips. Остальные4 адаптера и production UI не подключены. Обязательный mobile memory/compact/chunked initial-sync gate сохраняется.

## Приоритетная база знаний: Classic Price Action и Profitunity

Два самостоятельных приоритетных направления: **Classic Price Action Expert** (Pin Bar, Inside Bar, Outside Bar, Railroad Tracks, Reversal Bar, Engulfing, ложные пробои, комбинации в контексте тренда/поддержки/сопротивления/уровней) и **Bill Williams / Profitunity Expert** (Bullish/Bearish Divergent Bar, ангуляция, три мудреца, фрактальные пробои, Alligator, AO, AC, пять измерений рынка). [План исследований](priority-experts.md): отдельные первоисточники/версии, формальные OHLC-условия, причинность, ручные примеры. Авторские определения не смешивать с общими свечными моделями, пороги не выдумывать. Это планирование, не реализация; в deferred.md направления не переносить. Персональное mobile-first назначение и приоритет графика/разметки после11.5 сохраняются.

## Подэтап11.3.2.4 — Structure / Liquidity Workers

Общие typed adapters расширены на Structure/Liquidity с atomic pivot/structure/liquidity preflight и tick-products, legacy numeric semantics, нормализованным nested context, принятыми Delta consumers и graph aliases. Новые бюджеты: Structure6000/256/20000/4M characters, Liquidity1000/128/20000/4M. Prefix/batch/frozen reference и fault/recovery тесты выполнены. Реальный Chromium smoke всех7 адаптеров и JSONL сохранены: новые500 успешны; Structure5000 character skip и Liquidity5000 history skip, меньшие65 smoke отдельно. Лимиты ради benchmark не повышались. Остальные2 адаптера и UI не подключены, математика не менялась. Обязательные mobile RAM/compact/chunked initial-sync gate (включая Liquidity972МБ), персональное назначение и приоритетные Price Action/Profitunity направления сохраняются. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.3.2.5 — последние2 Worker adapters

Добавлены Dealing Range/Order Blocks с typed contracts, atomic normalization/context validation, Delta consumers и graph aliases. [Сводка всех9 контрактов/лимитов/проверок](knowledge/smc-ict/worker-protocol.md) обновлена. Новые H1000/P128/C4M; N20000 DR, N40000 OB. Реальный Chromium smoke всех9 выполнен: новые65/500 успешны и равны batch,5000 — history skips. Лимиты не повышались. Сохранены все прежние hardening tests и CI isolated smoke build.

Worker слой всех9 адаптеров не означает готовности UI: mobile memory/compact/chunked initial-sync gate включает Liquidity972МБ, DR255МБ и OB285МБ initial JSON на50k. Production UI/новые торговые правила не добавлены; математические engines не менялись. Персональное назначение и приоритеты Classic Price Action/Profitunity сохраняются. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.4.1 — Memory & Initial Sync Audit

[Аудит владения, памяти и initial sync](knowledge/smc-ict/memory-audit.md) и [фактические JSONL](knowledge/smc-ict/benchmark-memory.jsonl): все9 adapters500/5000, raw/compact и repeated reset/resync/dispose, отдельные процессы с RSS/time guard. Четыре тяжёлых случая остановлены по памяти; Worker-budget refusals и50k skips отмечены явно. Raw ordinary50k выполнены только для Displacement/Pivots. Compact v1 сохраняет граф, но не универсально уменьшает payload и не доказывает уменьшения RAM. Закрытые handles, registry и session UUID требуют управления lifetime. Production math/API/UI/limits не изменены.

План11.4.2–11.4.5: bounded producer chunks → staging consumer с atomic publication → Worker continuity/backpressure/cancel/failure cleanup → реальная mobile memory/latency приёмка. До реализации определить per-chunk/total budgets, frozen checkpoint и bounded bootstrap journal. Обязательные targets Liquidity972МБ, DR255МБ и OB285МБ сохраняются; нынешний аудит не сертифицирует большие мобильные истории. Персональное назначение pricesketch, приоритет ручной разметки/графика после11.5 и самостоятельные Classic Price Action/Profitunity направления сохранены. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.4.2.1 — Bounded Initial Sync Producer

[Opt-in producer v1](knowledge/smc-ict/bounded-sync.md) для FVG/Liquidity обходит live histories/registries лениво, без полного snapshot/synchronize/pack. Frozen checkpoint инвалидируется до engine mutation; один outstanding chunk/ACK, scoped node refs, incremental hash, per-chunk/total budgets и cleanup закрытых handles. Test-only assembler сверяет старый Delta graph/aliases. [Фактический JSONL](knowledge/smc-ict/benchmark-bounded-sync.jsonl):500/5000 и безопасная50k FVG-проба; cumulative refusals/50k skips явно отделены от полных round-trip. Record traversal медленнее raw sync, Compact/producer RAM-выигрыш не универсален.

Следующий этап — production staging consumer с atomic publication; transport и Worker API не подключены/не изменены. Текущие Worker limits, mobile gate Liquidity972МБ/DR255МБ/OB285МБ, персональное mobile-first назначение pricesketch и приоритеты Classic Price Action/Profitunity сохранены. Мобильная готовность не заявляется. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.4.2.2 — bounded producers всех9 адаптеров

[Сводная таблица и OB bootstrap version](knowledge/smc-ict/bounded-sync.md) расширяют producer на IFVG/BPR/Displacement/Pivots/Structure/Dealing Range/Order Blocks. Общие hardening/budgets PR114 сохранены; lazy histories/registries, checkpoint invalidation, aliases, cleanup и typed adapter contracts проверяются отдельно от математики. OB order-block-graph-v1 избегает полного промежуточного fields registry; совместимость — точный decoded result/alias graph, не равенство локальных registry numbers. [Новый JSONL](knowledge/smc-ict/benchmark-bounded-sync-all.jsonl) отделяет raw/producer/assembler, refusals и ресурсные пропуски. Следующий этап — production staging consumer; Worker transport/UI не подключены. Сохраняются mobile gate и персональные приоритеты Classic Price Action/Profitunity. Перед слиянием обязателен успешный CI актуального HEAD.

## Подэтап11.4.3.1 — Bounded Staging Consumer

[Production opt-in staging](knowledge/smc-ict/bounded-staging.md) для всех9 projections: независимый пересчёт cost/totals/hash/slots, preflight до allocations, reachable graph/depth, immutable atomic commit и explicit last-known/faulted ownership. FVG/Liquidity проходят pilot business checks; остальные7 отмечены structural-only до11.4.3.2. OB order-block-graph-v1 не получает ложной legacy registry continuity: нужен explicit identity bridge либо согласованный legacy resync. [Отдельный JSONL](knowledge/smc-ict/benchmark-bounded-staging.jsonl) разделяет raw/staging/old+staging, validation/commit, verification и budget refusals. Worker transport/UI/математика не менялись. Сохраняются mobile memory gate972/255/285МБ, персональное назначение pricesketch и Classic Price Action/Profitunity. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.4.3.2 — All Business Validators

[Все9 bounded projections](knowledge/smc-ict/bounded-all-business.md) проходят business validation перед atomic publication: Delta validators переиспользованы без полной копии staging graph. Dense collections, geometry/IDs/chronology/lifecycle/aliases проверяются resealed fault matrix и prefix/reference тестами. [Изолированный JSONL](knowledge/smc-ict/benchmark-bounded-all-business.jsonl) сохраняет raw/staging/old+staging измерения и честные refusals. OB graph-v1 пока требует legacy resync; identity bridge и проверка последующих registry references — следующий этап. Worker transport/UI/математика/лимиты не менялись. Mobile memory gate972/255/285МБ, персональное назначение и приоритеты Classic Price Action/Profitunity сохранены. Перед слиянием обязателен CI актуального HEAD.

## Подэтап11.4.4 — Worker Integration

[Opt-in bounded Worker transport всех9](knowledge/smc-ict/worker-bounded-sync.md): lazy chunk/ACK, independent staging validation, exclusive handoff, atomic ready publication и bootstrap→live Delta continuity. OB postorder object-identity bridge сохраняет distinct same-ID objects и legacy registry refs; математика и старые API не менялись. Overflow/cancel/reset/resync/timeout/dispose очищают временные графы/journals; metadata ограничена последним checkpoint. Browser Chromium base /pricesketch/ проверен отдельно от simulated memory measurements; JSONL содержит реальные refusals/skips, limits не повышены. Следующий этап — мобильная memory/latency приёмка и возможная compact оптимизация, без заявления готовности UI. Gate Liquidity972МБ/DR255МБ/OB285МБ, персональный mobile-first фокус и Classic Price Action/Profitunity сохранены. CI актуального HEAD обязателен перед слиянием.

## 11.4.5 — Final Acceptance

[Заключительный отчёт](knowledge/smc-ict/final-acceptance.md): input limits до structuredClone, resync watermark последнего принятого Delta, меньшие chunks и один validation replay, все9 correctness/continuity/aliases/cancellation/cleanup. Raw/compact/bounded Chromium JSONL и отдельные memory/refusal данные сохранены. Без повышения budgets, изменения математики, legacy API, настроек и разметки. Отдельная on-demand страница `/pricesketch/diagnostics/` позволяет владельцу выполнить и скопировать замеры на телефоне; автоматически ничего не запускает.

Инфраструктурная приёмка выполнена с явными ограничениями: физический телефон, длительный soak, точная Worker RAM и большие histories не подтверждены; gate972/255/285МБ не закрыт. Нельзя объявлять мобильную готовность по cloud Chromium. Новых подэтапов этим PR не создаётся; персональные приоритеты графика/ручной разметки после11.5 и самостоятельные Classic Price Action/Profitunity сохранены. Перед слиянием — успешный CI актуального HEAD; автоматическое слияние запрещено.


## Classic Price Action — персональный график

[Семь семейств](knowledge/classic-price-action.md): Pin Bar, Inside/Outside, Рельсы, Reversal Bar, Engulfing и односвечные ложные пробои подтверждённых S/R. Чистое ядро, прежние Pivot/Structure контракты, previous-bar context, отдельный bounded module Worker с lazy activation; включение/цвета/подписи/история/параметры сохраняются отдельно. Авторские объяснения и проектные правила разделены; неизвестные численные пороги Pin/Рельс требуют явного ввода владельца. Не является Profitunity, сигналом заявки или статистически проверенной стратегией.

[Приёмка](knowledge/classic-price-action-validation.md): ручные OHLC, зеркала/префиксы/задержки, Chromium Worker и 320–430px portrait/landscape. Рабочий предел PA 5000 баров и отдельный бюджет результата: отказ без усечения; прежние SMC budgets не меняются. Физический телефон не измерен, обязательный mobile memory/compact/chunked initial-sync gate остаётся (Liquidity972МБ, DR255МБ, OB285МБ на50k). Персональное назначение pricesketch, ручная разметка и приоритет Profitunity сохранены. Перед слиянием — успешный CI актуального HEAD, автоматическое слияние запрещено.
