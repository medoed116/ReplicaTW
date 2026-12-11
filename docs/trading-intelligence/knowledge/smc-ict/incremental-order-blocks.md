# Incremental Order Blocks & Breakers — 11.2.6.5

`IncrementalOrderBlockEngine(input, options?, stats?)` предоставляет reset(input,options?,stats?), append(bars,asOf), advance(asOf), updateOpen(index,bar,asOf), updateSnapshot(input), snapshot() и processedBars. Reset без options сохраняет настройки; reset(input,{}) возвращает defaults. Настройки копируются и нормализуются normalizeOrderBlockOptions; прежняя проверка численных контекстов вынесена в общий внутренний helper. Stats — накопительный изменяемый объект, сбрасываемый при reset; это не immutable snapshot.

Batch orderBlocks/prepareOrderBlocks/replayOrderBlocks сохраняют публичные сигнатуры. Prepare вычисляет зависимости один раз; replay подаёт текущие события в общее createOrderBlockCore. Ядро хранит pending OB, awaiting breakers, live zones, отдельные ценовые фронты depth/invalidation/contact, expiry queue, byZoneId, evidence indexes, исходные бары/arrivals и полную выходную историю. Формулы и ID перенесены из прежнего replay.

Внутренний createOrderBlockStreams обновляет каждый настроенный Structure Core и его PivotConfirmationCore на новом известном закрытом баре. Читается только новая часть events, сортируется по index/id. Preliminary не поступают. DisplacementCore сохраняет Wilder ATR и выдаёт только текущие impulses. Если FVG фильтр включён, FvgCore обновляется без displacement-фильтра; новый источник связывается по direction/impulse.index+1. Изменения ранее существующих FVG видны через сохраняемые ссылки на зоны; при решении используется lastKnown(transitions,i), а не итоговое terminal-состояние. Поздний FVG не подтверждает OB раньше своего появления. Времена FVG evidence берутся с исходного подтверждающего бара и его cumulative availableAt.

При sweep-фильтре Liquidity Core получает новые confirmed pivots всех настроенных потоков, отсортированные по confirmationIndex/id; ATR tolerance использует previous ATR от IncrementalAtrCore. В evidence поступают только текущие sweep events с прежними scale/source фильтрами и сортировкой index/id. Zone metadata индексируется при создании зоны без сканирования старой истории. Возраст sweep и допустимый порядок source→sweep→impulse проверяются прежним OB predicate. Общая последовательность dependency updates завершена до OB фаз текущего бара.

Фазы OB: expiry → old zones (контакты/depth/invalidation) → breaker candidates → pending OB → новые structure events. Новый breaker создаётся при инвалидации старого OB, но createdIndex>=i исключает его подтверждение в тот же бар. Дополнительная структура breaker берётся только из известного текущего префикса и с прежним allowChoch. Родительские блоки остаются в истории; бесконечная цепочка автоматических инверсий не добавляется.

Source search ограничен searchBars перед последним допустимым impulse. Возраст, противоположная свеча, geometry full-range/body, минимальная ширина и проверка нарушения до подтверждения сохранены. Кандидат с source старше maxSourceAgeBars завершается до проверки промежуточных баров. Evidence, pending expiry/confirmation, max depth, overlap/gap, close/wick invalidation и пороги epsilon — прежние правила [Order Block Engine](order-block-engine.md).

Wrapper обрабатывает closedPrefix ровно один раз. cumulative availableAt — максимум получений префикса; confirmedAt и index относятся к подтверждающему бару. Открытый/недоступный бар не создаёт события. asOf монотонен. updateSnapshot полностью проверяет историю/контекст за O(N), revisions требуют reset и новой version со стороны вызывающего кода. updateOpen меняет только необработанный открытый бар. Snapshot делает structuredClone OrderBlockResult, сохраняя aliases events/history и общие evidence-ссылки внутри снимка; обновления не мутируют опубликованные результаты.

Fast append не вызывает batch зависимости, полные snapshots или обход прежней истории. Обрабатываются новые бары и новые события; source search ограничен параметрами, evidence lookup использует прежние временные индексы. Перебор текущих pending/breaker candidates и реально затронутых уровней сохранён: O(1) для всего расчёта не заявляется. Raw bars, зависимые histories/индексы и выход сохраняются. Snapshot стоит O(выхода); постоянная RAM не обещается. Workers/persistent cache/публичный Delta API не добавлены.

Проверки: tests/incremental-order-block.test.ts сравнивает каждый небольшой префикс полными объектами с batch и неизменённым referenceOrderBlocks(prepareOrderBlocks(...)). Эталон не использует новое OrderBlockCore; он переиспользует принятые batch зависимости — граница независимости. Статистика сравнивается с batch отдельно. Прежние ручные тесты/фикстуры не изменены. Покрыты optional FVG/sweep, ATR tolerance, multi-stream и BOS/CHoCH, full-range/body, close/wick, зеркала, epsilon/tickSize, source selection, несколько импульсов, pending/expiry, gap, breaker retest/cancel/expiry/requireStructure, delayed/open/packet/asOf/reset/revisions/aliases и неизменность снимков.

Воспроизведение: `bun scripts/benchmark-incremental-order-block.ts`. Каждый сценарий/размер работает в отдельном процессе, без больших reference прогонов. Все 12 результатов append полностью сравнены с batch. Проверяется ненулевое число блоков; sticky дополнительно требует живые зоны. [Фактический JSONL](benchmark-incremental-order-block.jsonl) содержит оба snapshot/batch измерения и числа candidates/zones/breakerCandidates/events/living.

| Сценарий | N | Init мс | Append1 | Append10 | Snapshot1 | Batch1 | Живых блоков после append1 |
|---|---:|---:|---:|---:|---:|---:|---:|
|ordinary|500|51.64|0.361|0.727|26.53|29.12|0|
|ordinary|5000|241.52|0.606|0.627|238.37|181.93|0|
|ordinary|50000|1597.43|3.993|0.516|718.38|1211.90|0|
|sticky-contact|500|16.92|0.133|0.191|6.59|11.29|36|
|sticky-contact|5000|190.73|0.263|0.136|57.15|129.19|142|
|sticky-contact|50000|270.38|0.361|0.138|72.28|222.86|142|

Sticky — существующая фикстура с ограниченной фазой формирования min(N/2,1000), затем постоянным контактом. Это 142 живых блока на 50000, не 50000 живых зон. Ordinary включает обязательные FVG/sweep и TTL. Все запрошенные размеры завершились; ресурсных пропусков нет. Это одиночные облачные наблюдения Bun1.4.5, не медианы; GC/JIT влияют на различия append1/10. RAM и смартфон не измерялись. Изоляция сценариев не является измерением памяти ядра.

Новые торговые методики, UI, Workers и публичный Delta API в этап не входят.
