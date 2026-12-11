# Incremental Market Structure — 11.2.6.2

`IncrementalStructureEngine(input,pivotOptions,supplied={})` поддерживает reset(input,pivotOptions?,supplied?), append(bars,asOf), advance(asOf), updateOpen(index,bar,asOf), updateSnapshot(input), snapshot() и processedBars. Reset без параметров сохраняет конфигурацию; объект или legacy number нормализуются прежним правилом structure(). TickSize, окна и все structure options входят в прежний вычислительный контекст. Batch structure() сохраняет сигнатуру и использует то же createStructureCore.

Внутренний PivotConfirmationCore переиспользует evaluatePivot из IncrementalPivotEngine. На закрытом известном баре i проверяется только центр i−right; возвращаются новые confirmed high/low текущего шага в прежнем порядке. Preliminary не передаются. Старые pivots не сканируются и snapshot Pivot Engine не вызывается. Сам IncrementalPivotEngine сохраняет preliminary-семантику; его evaluator вынесен без изменения predicates.

StructureCore сохраняет high/low, HH/HL/LH/LL/EH/EL, trend, structural/protected активации, broken activation IDs, states/events. Порядок прежний: принять новые подтверждённые pivots → классифицировать/активировать → определить оба пробоя на одном состоянии → выбрать CHoCH с приоритетом → расходовать пересечённые обычные и защищённые активации → опубликовать выбранное событие и обновлённую защиту → записать state. Повторная защита ранее пробитого pivot получает отдельную активацию. Одновременные OHLC не задают вымышленный внутрисвечной порядок.

Времена: index — подтверждающий бар; confirmedAt — его closeTime; availableAt — cumulative max полученных закрытых баров до него. Доступность/closedPrefix/asOf проверяются wrapper перед push. Сохраняются все исходные pivot времена и ссылки. Коррекция истории/смена symbol/timeframe/version/tickSize требует reset; новая version при ревизии — обязанность вызывающего кода. updateSnapshot намеренно O(N) валидирует обработанный префикс. updateOpen меняет только ещё не обработанный открытый бар.

Append валидирует K новых баров и последнюю границу. Арифметика StructureCore постоянная на бар плюс число новых pivots; pivot окно требует O(left+right). История не копируется при append, но raw bars, pivot buffers, states/events и broken activations удерживаются в памяти. Snapshot делает structuredClone всего результата, сохраняет aliases pivot/level/state и не мутирует при последующих обновлениях. Это O(истории), а не O(1).

Проверки: tests/incremental-structure.test.ts сравнивает каждый небольшой префикс с batch и замороженной дорефакторинговой structure() в tests/helpers/structure-reference.ts. Этот эталон независим от нового stateful ядра, но переиспользует принятый batch pivots; это граница независимости. Прежние ручные structureEvents/protectedEvents и существующие тесты не изменены. Покрыты last/protected, beyond/at-least, legacy numeric, asymmetric/internal/swing, dual, equal labels, зеркала, границы, open/delayed/packet, reset/revisions/options и snapshots. Регрессия [10,12,8,14,10,13,14.1] плюс OHLC [14.1,15,9.9,9.9] и [14.2,15,14.2,14.2] даёт CHoCH на 7 и 8, включая mirror.

Воспроизведение: `bun scripts/benchmark-incremental-structure.ts`. [Фактический JSONL](benchmark-incremental-structure.jsonl). Детерминированный колеблющийся point-OHLC ряд; проверяется ненулевое число событий и полное равенство каждого результата batch. Один облачный прогон Bun1.4.5, не медианы и не замеры телефона; RAM не изолирована.

| Свечей | Init мс | Append1 мс | Append10 мс | Snapshot1 мс | Batch1 мс | Событий после append1 |
|---:|---:|---:|---:|---:|---:|---:|
|500|2.85|0.114|0.122|1.45|1.52|139|
|5000|8.40|0.029|0.073|13.26|7.65|1424|
|50000|103.87|0.199|0.088|376.95|94.84|14269|

Snapshot может стоить дороже batch; ускорение append не означает ускорения материализации. Интеграции Liquidity/OB/Dealing Range, UI, Workers и публичный Delta API в этот этап не входят.
