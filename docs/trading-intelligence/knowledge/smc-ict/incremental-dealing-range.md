# Incremental Dealing Range — 11.2.6.4

`IncrementalDealingRangeEngine(input,options?)` предоставляет reset(input,options?), append(bars,asOf), advance(asOf), updateOpen(index,bar,asOf), updateSnapshot(input), snapshot() и processedBars. Reset без options сохраняет настройки; reset(input,{}) возвращает defaults. Параметры нормализуются прежним dealingRangeParameters; ID, tickSize/version, Fibonacci/OTE и ценовые формулы сохранены. Batch dealingRanges() использует тот же createDealingRangeCore. Классификация цены и нормализация остаются в dealing-range.ts; ядро переиспользует их.

PivotConfirmationCore обрабатывает новые известные закрытые свечи, выдавая только новые confirmed high/low в прежнем порядке. Preliminary, полный pivot snapshot и сканирование подтверждённой истории в append не используются. Внутреннее ядро хранит пару последних разнотипных pivots, активную версию и полные confirmedPivots/ranges/events/observations/exclusions.

Порядок: пробой старого активного диапазона по close → новые pivots → наблюдение активного диапазона. При пробое сначала записывается последнее наблюдение старой версии, затем broken-up/down; active очищается. Dual high/low одного индекса исключаются вместе, без изменения пары. Однотипный pivot заменяет последний даже при меньшем экстремуме. Новая готовая пара завершает прежний active как superseded, затем проверяются положительная конечная геометрия и положение текущего close. Неверная пара даёт invalid-geometry/outside-on-confirmation; предыдущая версия не возобновляется. Новый диапазон требует нового подтверждённого pivot. На баре создания допустимо наблюдение нового диапазона. История и геометрия прежних версий не переписываются.

Формулы: width=high−low, EQ=low+width/2; ascending retracement(r)=high−width·r, descending=low+width·r. OTE границы — min/max проекций start/end; уровень level проецируется отдельно. Premium/discount/EQ, цены снаружи и inOte используют прежний epsilon. Численные примеры [100,200]: EQ150, ascending OTE[119,138]/129.5, descending OTE[162,181]/170.5. Проектное соглашение pricesketch, не авторская эквивалентность ICT и не готовый торговый сигнал.

Время и ревизии: wrapper открывает closedPrefix последовательно; confirmedAt=closeTime текущей подтверждающей свечи, availableAt=cumulative max доступности префикса, occurredAt=её time. Новые экстремумы не используются раньше confirmationIndex. Незакрытые/недоступные бары не создают событий. asOf монотонен. updateOpen меняет только необработанный открытый бар, updateSnapshot полностью проверяет обработанную историю и контекст. Ревизии требуют явного reset и новой version данных со стороны вызывающего кода. Бары/параметры копируются.

Snapshot делает structuredClone всего результата с сохранением aliases events/range.history внутри снимка. Последующие вызовы не изменяют ранее опубликованные snapshots. Append валидирует K новых баров и последнюю границу; обрабатывает только K окон подтверждения за O(K·(left+right)) плюс текущие события. Полный updateSnapshot намеренно O(N), snapshot O(размера результата). Raw bars, pivot buffers и полная история сохраняются; постоянная память не обещается.

Проверки tests/incremental-dealing-range.test.ts: каждый небольшой исторический префикс полностью сравнивается с batch и tests/helpers/dealing-range-reference.ts — замороженной реализацией из main4f782403ec363c51cfc19b494836d1e7271e6111. Эталон содержит прежние нормализацию/классификацию/вычислитель, использует прежний batch pivots и не использует новое ядро. Прежние ручные fixtures/тесты не менялись. Проверены направления, зеркала, asymmetric1/3,3/1,2/3, dual, replacement/supersede/break, invalid/outside, Fibonacci/OTE, epsilon/tickSize, отсутствие самопроизвольной реактивации, open/delayed/packet/asOf, reset/смена настроек/revisions и общие ссылки.

Воспроизведение: `bun scripts/benchmark-incremental-dealing-range.ts`. Детерминированный колеблющийся point-OHLC ряд, окна2/3; проверяется непустая нагрузка диапазонов/наблюдений. Все шесть результатов append полностью сверены с batch. [Фактический JSONL](benchmark-incremental-dealing-range.jsonl) содержит оба snapshot/batch измерения и числа ranges/events/observations.

| N | Init мс | Append1 | Append10 | Snapshot1 | Batch1 | Версий после append1 |
|---:|---:|---:|---:|---:|---:|---:|
|500|6.86|0.186|0.068|5.91|3.25|94|
|5000|15.94|0.112|0.504|50.91|11.32|953|
|50000|93.12|1.886|0.287|457.63|94.40|9548|

Одиночные облачные наблюдения Bun1.4.5; GC/JIT влияют на задержки. RAM и смартфон не измерены. Snapshot может быть дороже полного batch. Новые методики, UI, Workers, публичный Delta API и другие вычислители в этот подэтап не входят.
