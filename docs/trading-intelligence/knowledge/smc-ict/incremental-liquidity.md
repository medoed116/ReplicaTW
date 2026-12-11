# Incremental Liquidity — 11.2.6.3

`IncrementalLiquidityEngine(input, options?, stats?)` предоставляет reset(input,options?,stats?), append(bars,asOf), advance(asOf), updateOpen(index,bar,asOf), updateSnapshot(input), snapshot() и processedBars. Reset без параметров сохраняет нормализованные options и статистический объект. Параметры и tickSize входят в прежнюю identity; asOf не входит. Batch `liquidity(input,options?,stats?)` сохраняет сигнатуру и использует общее createLiquidityCore.

Внутреннее ядро сохраняет ценовые индексы, группы и их tie-break, runtimes, contacts, expirations/groupDeadlines/resets, geometry revisions, activations, histories и статистические счётчики. Фазы в push строго прежние: expiry → group deadlines → reset timers → contacts → price interactions → reactivation → новые confirmed pivots. Никаких новых торговых определений не добавлено; исходные правила изложены в [Liquidity Engine](liquidity-engine.md).

Для каждого настроенного потока создаётся PivotConfirmationCore. Он получает только очередной известный закрытый бар и возвращает новые confirmed pivots. Общий список текущего шага сортируется по confirmationIndex/id с localeCompare('en'), как прежде. Preliminary исключены. Pivot snapshot и полный поиск истории в append не вызываются.

ATR tolerance использует IncrementalAtrCore с прежними TR/SMA seed/Wilder операциями. Перед push текущей свечи сохраняется ATR.value предыдущей свечи; этот baseline передаётся Liquidity Core для всех подтверждений текущего бара. Это ATR перед подтверждением pivot, а не перед историческим центром. Неготовый baseline запрещает только создание группы; одиночные уровни сохраняются. Нулевой ATR остаётся допустимым.

Wrapper соблюдает closedPrefix и cumulative availableAt: первый открытый/ещё не доступный бар останавливает drain. confirmedAt/occurredAt берутся с текущего подтверждающего бара; availableAt — максимум получений обработанного префикса. Поздняя пакетная загрузка не раскрывает будущие pivots. updateSnapshot полностью валидирует вход и сравнивает обработанные бары; изменения требуют reset. При коррекции старой истории вызывающий код должен обновить version. updateOpen меняет только необработанный открытый бар. Регресс asOf запрещён.

Fast append валидирует новые K баров и последнюю границу, обрабатывает только новые подтверждения и реально затронутые объекты. Стоимость pivot окон зависит от left/right и числа потоков. Обход contacts и реальные массовые пересечения сохраняют прежнюю стоимость; универсальное O(1) для Liquidity Engine не заявляется. История не удаляется. Raw bars, потоки pivot и история удерживаются в памяти. updateSnapshot — намеренный O(N) путь. snapshot — structuredClone полного LiquidityResult за O(истории), сохраняющий aliases событий events/history внутри снимка. Последующие обновления не мутируют опубликованные снимки. Переданный stats обновляется по мере расчёта, как накопительный объект, и не является immutable snapshot.

Проверки: tests/incremental-liquidity.test.ts сравнивает каждый небольшой префикс полными объектами с batch и неизменённым tests/helpers/liquidity-reference.ts, а статистику — с batch. Эталон остаётся отдельным последовательным алгоритмом; его прежние зависимости на batch pivots/ATR сохранены. Прежние ручные expectedLifecycle/expectedGroup проверяются напрямую. Покрыты multi-stream, asymmetric/internal/swing, ticks/percent/ATR1/3/14, EQH/EQL и relative geometry, expansion, sealing, sweep/run/retest/reset/expiry, mirrors, epsilon, tickSize, warmup/zero ATR, delayed/open/packet/asOf, revisions/reset/options, aliases и неизменность снимков.

Замеры: `bun scripts/benchmark-incremental-liquidity.ts`. Каждый scenario/размер запускается отдельным процессом. [Фактический JSONL](benchmark-incremental-liquidity.jsonl) содержит initialization, append1/10, snapshot/batch после каждого добавления, число зон/событий и оставшихся наблюдаемых зон. Каждое из 12 результатов полностью сравнено с batch. Проверяется ненулевая нагрузка; long-lived требует ≥20% числа баров наблюдаемых зон. Параметры и генераторы — существующие performanceInput ordinary/long-lived.

| Сценарий | N | Init мс | Append1 | Append10 | Snapshot1 | Batch1 | Наблюдаемых зон после append1 |
|---|---:|---:|---:|---:|---:|---:|---:|
| ordinary |500|12.19|0.248|0.196|13.98|5.11|4|
| ordinary |5000|32.56|0.408|0.197|115.02|36.33|6|
| ordinary |50000|199.95|0.712|0.137|1079.37|162.11|5|
| long-lived |500|8.03|0.123|0.152|9.45|10.58|499|
| long-lived |5000|60.94|0.278|0.247|114.00|51.52|4999|
| long-lived |50000|488.06|1.924|0.196|1237.42|435.30|49999|

Одиночные облачные наблюдения Bun1.4.5, не устойчивые медианы; GC/JIT влияют на различия append1/10. Snapshot может стоить дороже batch. RAM и смартфон не измерялись. Изоляция сценариев не является измерением памяти ядра. UI, Workers, публичный Delta API, новые торговые методики и другие incremental-модули не входят.
