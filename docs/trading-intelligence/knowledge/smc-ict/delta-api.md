# Delta API v1 — FVG, IFVG, BPR, ATR/Displacement, Pivots, Structure, Liquidity, Dealing Range и Order Blocks

Это отдельный opt-in слой передачи истории. Математика, identity, порядок FvgCore, batch fairValueGaps и существующий IncrementalFvgEngine.snapshot не изменены. Протокол v1 реализован для FVG, IFVG, BPR, ATR/Displacement, Pivots, Structure, Liquidity, Dealing Range и Order Blocks; Workers и UI не подключены. Разделы до IFVG описывают исходный FVG payload; правила session/journal/continuity общие для девяти адаптеров.

## Session и сообщения

`engine.openDeltaSession(maxChanges=4096)` возвращает handle с `synchronize()`, `read()`, `close()`. Одновременно у engine действует один handle; открытие нового закрывает старый. Session предназначена для одного последовательного consumer: read опустошает общий журнал, не делает отдельную очередь для каждого получателя. Fan-out/несколько consumers не поддерживаются; владение сессией обеспечивает вызывающий код.

Каждое сообщение содержит apiVersion=1, kind, sessionId (случайный UUID транспортной сессии, не рыночный ID), generation, sequence, context, processedBars, asOf. Контекст: symbol/timeframe/version/tickSize/minTicks/нормализованные displacement параметры либо null. Он определяет вычислительный контекст, asOf в него не включается. Контекст сравнивается семантически по перечисленным полям, независимо от порядка свойств.

Сначала обязателен `synchronize()`: полный detached snapshot зон, generation увеличена, sequence=0. Затем `read()` возвращает delta, sequence увеличивается на 1 на каждое чтение, даже без изменений. Чтение может объединять несколько append/advance/updateOpen/updateSnapshot; metadata относится к последнему состоянию engine. Поля processedBars/asOf могут не изменяться при пустой delta. Это pull-протокол чтений, не номер каждой биржевой свечи/каждого вызова append. Состояния входных pending/open баров не передаются: consumer восстанавливает FVG результат, а не входные свечи.

Reset engine закрывает старый handle и сбрасывает журнал. Для нового контекста/ревизии открывается новая сессия и выполняется initial sync. Попытки читать/синхронизировать закрытый handle отклоняются. Reset без изменения контекста также инвалидирует сессию. Новый engine имеет новый sessionId; generation локальна сессии. Consumer узнаёт о смене engine через явную новую синхронизацию; протокол не может уведомить отключённого consumer о reset без доставки сообщения.

## Payload

Snapshot: `{...header,kind:'snapshot',zones:FvgZone[]}`. Delta: `{...header,kind:'delta',changes:FvgDeltaChange[]}`. Изменения в порядке callback FvgCore:

- `{kind:'create',zone}`: новая зона с единственным active transition; копируется только новая геометрия/первый переход.
- `{kind:'append',zoneId,from,transition}`: один добавленный переход существующей зоны; from — прежняя длина transitions (нулевой индекс нового перехода).

В одном пакете могут быть create и последующие append одной зоны, несколько transitions одного ID, операции разных зон. Исторические transitions существующих зон не копируются. FvgChange callback копирует create/последний transition сразу, не сохраняет mutable ссылки ядра. Returned payload можно сериализовать; пользовательские изменения payload не влияют на engine. Начальный snapshot и consumer snapshots также отделены от ядра.

## Ограниченный журнал и resync

maxChanges — положительное безопасное целое, лимит количества непрочитанных операций, а не байтов/исторических зон. При превышении журнал целиком освобождается и помечается overflow. Последующие callback не накапливаются; read бросает `Delta resync required`. Сам FVG расчёт продолжает работу без потери своей истории. Только synchronize создаёт новый полный snapshot, увеличивает generation, сбрасывает sequence/overflow/журнал и возвращает готовую сессию. До initial sync изменения не журналируются: они войдут в snapshot.

Обычный read передаёт владение уже отделённым пакетом и освобождает очередь. Повторная доставка этого же пакета consumer-у отклоняется. Отдельных ACK/retry queues нет: потерянный уже прочитанный пакет обнаруживается по следующему sequence и требует resync. Непрочитанный журнал ограничен; память полного snapshot и истории engine этим лимитом не ограничивается.

## Consumer/reducer

`new FvgDeltaConsumer(sync)`, `consumer.apply(delta)`, `consumer.synchronize(newSync)`, `consumer.snapshot()`, `consumer.metadata`.

Consumer хранит массив зон в прежнем порядке и Map ID→zone. Apply проверяет apiVersion/session/generation/context, sequence=previous+1 и монотонные processedBars/asOf. Затем клонирует только новые операции и проверяет весь пакет: duplicate create, неизвестный zoneId, неверный offset, неподдержанная операция отклоняются до изменения результата. Для preflight используется временная Map только затронутых ID/длин. После успешной проверки операции применяются через ID-индекс без сканирования старых зон/transitions.

Любая ошибка apply блокирует дальнейшие apply до явного synchronize. Повторный sequence, пропуск, перестановка и устаревший generation/session отклоняются. Synchronize одной сессии требует неизменного context (сравнение через contextKey независимо от порядка свойств), большего generation и неубывающих processedBars/asOf. Увеличение generation не разрешает смену контекста. Все проверки выполняются до мутации: при отказе metadata/result сохраняются. Legitimate смена context допускается только при явной синхронизации новой sessionId. Retired sessionId сохраняются и не могут повторно заменить актуальную сессию. Snapshot/delta старого поколения после resync не принимаются. Consumer принимает типизированные сообщения v1 и проверяет continuity/контекст/offsets; полноценная схема валидации произвольного недоверенного OHLC/zone JSON здесь не реализована.

synchronize стоит O(полной истории), apply — O(числа новых операций/размера новых payload) с Map lookup. snapshot() consumer-а и engine-а остаются полной O(истории) материализацией. Metadata копирует только небольшой header. Опубликованные снимки не мутируют, payload после apply можно менять без влияния на consumer. Consumer хранит собственную полную историю, поэтому уменьшение payload не означает уменьшение RAM или пика математического расчёта.

## Проверка и измерения

`tests/fvg-delta.test.ts` сравнивает восстановленный результат полными объектами с engine snapshot, batch и неизменённым referenceFvg на каждом небольшом префиксе: displacement off/period1/3/14, зеркала, terminal filled/invalidated, delayed/packet, append/advance/updateOpen/updateSnapshot. Дополнительно проверены пустые delta, overflow/resync, reset/revisions/смена фильтра, duplicate/missing/reordered/stale, wrong context/offset/version, атомарный отказ, retired session и mutation isolation. Прежние тесты не изменены.

Воспроизведение: `bun scripts/benchmark-fvg-delta.ts`. [Фактический JSONL](benchmark-fvg-delta.jsonl). Initial sync (snapshot extraction и построение consumer) отделён от steady-state. Callback capture/clone оплачивается во время append; delta extraction в read не включает эту стоимость повторно. Payload — байты UTF-8 JSON, сериализация измерена размером отдельно от таймеров. После каждого обновления полные результаты сверены с snapshot и batch; reference ограничен небольшими тестами.

| N | Initial sync мс | Initial apply мс | Initial байт | Append10 мс | Extract10 мс | Apply10 мс | Snapshot10 мс | Delta10 байт | Snapshot10 байт |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|500|0.444|4.211|111430|0.276|0.011|0.072|0.115|3125|113136|
|5000|1.370|22.017|1285927|0.218|0.012|0.112|1.503|4185|1288747|
|50000|37.607|185.276|12916998|0.262|0.015|0.161|11.040|1279|12917378|

На50000 append1 не дал новых FVG-переходов: delta284 байта — только header; append10 дал3 операции. На500/5000 append1 содержит1/2 операции. Эти числа фиксируют реальную нагрузку, не универсальный коэффициент ускорения. Все6 больших результатов совпали с batch. Один облачный прогон Bun1.4.5, влияние JIT/GC возможно; телефон и RAM не измерялись.

## IFVG — 11.3.1.2

Общая внутренняя инфраструктура `delta-session.ts` содержит generic createDeltaJournal и DeltaContinuity: capacity/overflow, lazy payload factory, UUID/generation/sequence, initial sync, close/reset, атомарный preflight header, неизменность same-session context, retirement и faulted consumer до resync. FVG адаптер переиспользует её; его публичные типы/методы/payload и прежние тесты сохранены. Нет общего динамического обхода результатов в поиске изменений.

`IncrementalIfvgEngine.openDeltaSession(maxChanges=4096)` возвращает IfvgDeltaSession с synchronize/read/close. Initial sync: `{...header,kind:'snapshot',result:IfvgResult}`. Context содержит symbol/timeframe/version/tickSize и все нормализованные IfvgParameters, включая параметры displacement либо null. Сравнение через канонизацию ifvgParameters/displacementParameters, независимо от порядка свойств. Результат snapshot должен соответствовать context header. Смена context внутри sessionId запрещена при любом generation; для другого контекста требуется новая сессия после reset.

Typed `IfvgDeltaChange`:

- create sourceFvgs: `{kind:'create',collection:'sourceFvgs',value:FvgZone}` с первым active transition.
- create остальных коллекций: `{kind:'create',collection:'observations'|'candidates'|'zones',value:соответствующий объект}` с первой записью history.
- append sourceFvgs: `{kind:'append',collection:'sourceFvgs',id,from,transition}`.
- append остальных коллекций: `{kind:'append',collection:'observations'|'candidates'|'zones',id,from,event}`.

`from` — прежняя длина transitions/history. Один пакет сохраняет callback order и может содержать создание и несколько последующих append одного объекта. Сначала source FVG callbacks текущей свечи, затем IFVG callbacks в прежнем порядке фаз. Создание IFVG объекта уведомляет после помещения объекта в соответствующий массив; первый emit уже входит в create. Все последующие emit уведомляют append с одним новым event. WeakMap связывает зарегистрированного owner с коллекцией; он не сканирует объекты и не меняет математику. История исходного FVG после filled терминальна, а независимое IFVG observation продолжает отслеживать инверсию как прежде.

В IncrementalIfvgEngine callback использует текущий opt-in journal, поэтому сессию можно открыть после накопления истории: initial sync охватывает прежние объекты, дальнейшие emit поступают как append. Batch IFVG по умолчанию не включает callback. Lazy record не клонирует payload до synchronize, после overflow или закрытия сессии. На обычном append/read нет полного snapshot, копирования прежней истории или обхода всех коллекций. Capacity ограничивает число операций в общем журнале всех четырёх коллекций, а не число объектов/байтов.

`IfvgDeltaConsumer(sync)` предоставляет apply(delta), synchronize(newSync), snapshot(), metadata. Отдельные Map ID→object для каждой коллекции и временные карты длин только затронутых ID обеспечивают проверку и применение новых операций. Preflight клонирует новый header/payload, проверяет коллекцию, дубликаты/неизвестные ID, offset и ownerId нового IFVG event до изменения результата. При отказе result/metadata сохраняются; apply блокируется до valid resync. Same-session context mismatch при synchronize не меняет consumer. Consumer сохраняет все исходные ID-связи sourceFvgId/sourceInvalidationId/candidateId/activationId/ownerId. Полные snapshots consumer-а отделены от его mutable состояния, которое также отделено от payload/ядра.

Тесты `tests/ifvg-delta.test.ts`: полные результаты каждого небольшого префикса против snapshot/batch/неизменённого referenceIfvg; filled inversion, candidate/retest, source/zone expiry, mitigation/full, mirrors, displacement on/off, constant-contact, open/delayed/packet/asOf и все update API. Проверены continuity/missing/duplicate/stale, context mismatch/property-order equivalence, атомарный отказ на конце пакета, offsets/unknown ID, overflow/resync, reset/revisions/new session и mutation isolation. Прежние FVG API и тесты не менялись.

Воспроизведение: `bun scripts/benchmark-ifvg-delta.ts`. [Фактический IFVG JSONL](benchmark-ifvg-delta.jsonl). Ordinary/constant-contact500/5000/50000 запущены в отдельных процессах. Initial snapshot/apply измерены отдельно; после измерения initial JSON освобождается и вызывается GC перед steady-state. Callback copying включён в append, extract — передача уже отделённого журнала. UTF-8 bytes — сериализованный JSON, не оценка RAM. Все12 результатов полностью сравнены со snapshot и batch; reference проверялся на небольших префиксах.

| Сценарий | N | Initial sync мс | Initial apply мс | Initial байт | Append10 мс | Extract10 | Apply10 | Snapshot10 | Delta10 байт | Snapshot10 байт |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|ordinary|500|17.817|14.340|1226464|0.987|0.018|0.271|7.838|36760|1256762|
|ordinary|5000|116.522|116.152|15019416|1.469|0.044|0.267|95.242|24169|15044020|
|ordinary|50000|1277.175|606.888|149773031|1.846|0.021|0.473|525.395|10967|149781173|
|constant-contact|500|4.771|3.884|1625790|0.275|0.045|0.096|5.161|389|1625401|
|constant-contact|5000|45.740|45.238|16266595|1.022|0.043|0.085|39.828|391|16266204|
|constant-contact|50000|578.522|598.075|164089386|0.232|0.051|0.098|489.998|393|164088993|

Ordinary append10 дал29/24/9 операций на500/5000/50000. Ordinary append1 на50000 был пустым. Constant-contact имеет >30% числа свечей подтверждённых IFVG, но steady-state append1/10 не создали новых событий: payload только header. Это проверка отсутствия лишних операций при постоянном контакте, а не benchmark массовых изменений. Начальная синхронизация остаётся дорогой и большой (около150–164МБ JSON на50000); delta не снижает память самого ядра/полной истории. Один облачный прогон Bun1.4.5 с влиянием GC/JIT; RAM и смартфон не измерены.

## BPR — 11.3.1.3

`IncrementalBprEngine.openDeltaSession(maxChanges=4096)` и `BprDeltaConsumer` переиспользуют createDeltaJournal/DeltaContinuity без изменения контракта FVG/IFVG. Сохраняются initial sync/read/close, session/generation/sequence/processedBars/asOf, canonical same-session context, bounded unread journal, explicit reset/resync, faulted consumer и retirement. Context: symbol/timeframe/version/tickSize и нормализованные BprParameters, включая displacement. Snapshot: `{...header,kind:'snapshot',result:BprResult}`.

Typed `BprDeltaChange`:

- `{kind:'source-create',value:FvgZone}` — новый источник с первым active transition.
- `{kind:'source-append',id,from,transition}` — один новый transition источника.
- `{kind:'zone',value:Omit<BprZone,'history'>}` — новая нейтральная зона, только геометрия/ID/метаданные.
- `{kind:'event',from,historyFrom,event:BprEvent}` — одно новое событие; from — прежняя длина result.events, historyFrom — прежняя длина history целевой зоны.

Zone callback вызывается после добавления зоны, до emit created. Event callback вызывается после добавления одного объекта в events и zone.history. Пакет передаёт event ровно один раз; create-зона не дублирует его в history. Consumer при успешном apply помещает одну detached копию event в оба массива, включая created event. Source callback текущего бара предшествует BPR callbacks; порядок событий и операций совпадает с ядром. Новые пары и existing neutral lifecycle не меняются, terminal родители исключаются прежним порядком до поиска новых пар.

Consumer использует ID-индексы source/zone и Set event IDs. Preflight работает только с новым payload и временными индексами новых источников/зон/длин. Проверяются duplicate create/event ID, source offsets, глобальный event offset и zone history offset. Для каждой новой зоны проверяются существование/разнотипность родителей, first/last parent IDs и их последовательность подтверждения, parentConfirmationIndices, pairId по прежнему каноническому context/parent IDs, zoneId и activationId. Для событий проверяются zoneId/pairId/activationId/event ID и единственный created event первым на индексе создания зоны. Создание зоны без created event в том же пакете отклоняется. Consumer не пересчитывает торговую математику, пригодность или геометрию исходных FVG.

Любой отказ apply происходит до мутации result/metadata и требует resync. synchronize проверяет context и связи полного snapshot до commit, отклоняет duplicate/missing/inconsistent event history. Initial sync остаётся полным BprResult с прежним форматом; после JSON-сериализации потерянные object aliases восстанавливаются: consumer индексирует result.events, сверяет полные значения history в том же порядке и ссылается на канонические объекты events. Необязательные параметры нормализуются, восстанавливая прежние undefined поля после JSON. Это разрешённый полный проход initial sync; обычные append/read/apply старую историю не обходят и не копируют. snapshot() сохраняет alias graph через structuredClone; payload, ядро и опубликованные снимки изолированы друг от друга.

При resync/initial snapshot полная история по-прежнему сериализуется в исходной форме (history и events могут дублировать значения в JSON). Однократная передача относится к typed delta event операциям; компактный snapshot-формат не вводится. Память полного ядра, consumer history/ID indexes и большие initial payload не устраняются. Ограничение maxChanges считает операции всех видов, в том числе zone и created event отдельно; overflow между ними приводит к resync, а не публикации частично восстановленной зоны.

Тесты `tests/bpr-delta.test.ts` сравнивают каждый небольшой префикс с snapshot/batch/неизменённым referenceBpr, отдельно проверяют alias identity всех событий и JSON initial/delta transport. Покрыты multi-parent, terminal parents, expiry, gap/touch/range-span, mirrors, displacement с реально непустым BPR результатом, delayed/open/packet/updateSnapshot, continuity/overflow/reset/context, неверные parent/pair/activation/event links и offsets, duplicate/missing created, атомарный отказ и mutation isolation. Прежние FVG/IFVG API и тесты не менялись.

Воспроизведение: `bun scripts/benchmark-bpr-delta.ts`. [Фактический BPR JSONL](benchmark-bpr-delta.jsonl). Ordinary500/5000/50000 и many-bpr500/5000 выполнены в отдельных процессах, проверяется непустая many-bpr нагрузка. Все10 результатов append полностью совпали со snapshot и batch; alias identity проверена отдельно по ID-индексу events. Initial sync/apply и steady-state разделены, callback copying учтено в append. После initial payload measurement вызывается GC. UTF-8 JSON bytes не являются оценкой RAM.

| Сценарий | N | Initial sync мс | Initial apply мс | Initial байт | Append10 | Extract10 | Apply10 | Snapshot10 | Delta10 байт | Snapshot10 байт | Events10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|ordinary|500|1.288|3.011|718674|0.291|0.013|0.083|0.747|3322|720224|0|
|ordinary|5000|14.207|31.062|8057216|0.348|0.018|0.323|9.389|22338|8097899|6|
|ordinary|50000|292.852|585.893|72377645|0.572|0.05|1.191|92.493|1448|72377869|0|
|many-bpr|500|15.282|45.835|17096692|2.3|0.02|0.306|9.526|67748|17228129|26|
|many-bpr|5000|195.73|587.115|174689015|1.902|0.022|1.473|106.805|57772|174800866|22|

Все запрошенные размеры завершились без ресурсных пропусков. Many-bpr50000 не запускался (не входит в объём). Ordinary append10 на500/50000 не содержит новых BPR events, но содержит source изменения; ordinary5000 передал6 событий. Many-bpr append10 передал26/22 события на500/5000. Это фактическая нагрузка, не универсальный коэффициент ускорения. Initial payload many-bpr5000 около175МБ, ordinary50000 около72МБ. Один облачный прогон Bun1.4.5 с влиянием GC/JIT; RAM и смартфон не измерены. BPR delta не означает уменьшения памяти самого расчёта.

## ATR & Displacement — 11.3.1.4

`IncrementalDisplacementEngine.openDeltaSession(maxChanges=4096)` использует общие createDeltaJournal/DeltaContinuity. Context: symbol/timeframe/version/tickSize и normalized displacement parameters period/bodyRatio/atrMultiple. Все правила same-session context, generation/sequence, один consumer, bounded journal, overflow, reset/resync/retirement и mutation isolation сохранены. Initial sync: `{...header,kind:'snapshot',result:{atr,impulses}}`.

Typed DisplacementDeltaChange содержит отдельные append операции:

- `{kind:'atr',from,point:{time,value}}` — одна новая ATR-точка, from равен прежней длине atr.
- `{kind:'impulse',from,impulse:Impulse}` — один новый impulse, from равен прежней длине impulses.

Wrapper сохраняет длины обоих массивов перед DisplacementCore.push и читает только их прирост. На бар ядро добавляет максимум один элемент каждого вида; ATR операция предшествует impulse операции этой свечи. Payload копируется лениво через журнал (до sync/после overflow не копируется). Предыдущая история не обходится. Это порядок доставки двух независимых массивов, не изменение арифметики ядра: Displacement по-прежнему использует предыдущий ATR до обновления текущим TR. TR, SMA seed, Wilder recurrence, warmup, epsilon, timestamps/IDs и прежние batch/snapshot API не менялись. Другие вычислители не подключались.

DisplacementDeltaConsumer хранит отдельную историю atr/impulses и Set impulse IDs. Атомарный preflight клонирует только новый payload/header, проверяет offsets, строго возрастающее время ATR, строго возрастающие impulse index/confirmedAt и неубывающий availableAt, диапазон index/warmup, уникальность ID и доступность не позже asOf. Impulse связывается с ATR-точкой того же индекса и точным baselineAtr предыдущей точки, ID сверяется с прежним canonical context и временем исходной ATR-точки. Это проверка связей готовых результатов, не повторное вычисление ATR по свечам.

Число ATR-точек в initial snapshot и после delta должно равняться max(0,processedBars−period+1). Для префикса, не прошедшего прогрев, допустимы пустые delta с изменившимися processedBars/asOf. Предыдущие точки читаются по прямому числовому индексу, а новые — из временного массива текущего preflight. До успешной проверки всего пакета result/metadata не меняются; ошибки apply требуют resync. Initial sync отдельно проверяет полную историю перед commit. Snapshot/payload/metadata отделены от ядра и consumer; опубликованные snapshots не мутируют.

Проверка значений сохраняет числовой тип результатов ядра: ATR не пересчитывается и не округляется. Если существующая математика на экстремальных конечных входах переполнит seed/recurrence до Infinity/NaN, typed structured-clone transport сам по себе не исправляет это; JSON не является lossless codec для таких чисел. Обычные проверенные OHLC и все benchmark payload содержат конечные значения. Изменение математических правил переполнения не входит в этот этап.

Тесты tests/displacement-delta.test.ts сравнивают каждый небольшой префикс с snapshot и независимыми batch atr()/displacement(), period1/3/14, warmup/flat/gaps/mirrors, точные пороги bodyRatio/atrMultiple и ручной baseline10/3. Проверены delayed/open/packet/asOf/updateSnapshot, revisions/reset/options, continuity/overflow/context/property order, неверные offsets/time/index/availableAt/ID/baseline/count, duplicate IDs, атомарный отказ initial sync/apply и mutation isolation. Прежние тесты не менялись.

Воспроизведение: `bun scripts/benchmark-displacement-delta.ts`. [Фактический JSONL](benchmark-displacement-delta.jsonl). Детерминированный OHLC workload с чередующимся направлением, period14/bodyRatio.7/atrMultiple.3. Проверяется непустой ATR и impulse прирост после каждого добавления: append1 добавляет1+1, append10 —10+10. Все6 результатов полностью совпали со snapshot и batch atr/displacement. Initial sync/apply отделены от steady-state; callback/payload copy учтён в append. После initial payload measurement вызывается GC.

| N | Initial sync мс | Initial apply мс | Initial байт | Append10 | Extract10 | Apply10 | Snapshot10 | Delta10 байт | Snapshot10 байт |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|500|1.332|2.351|132347|0.079|0.016|0.106|0.566|3777|135042|
|5000|26.518|25.969|1378201|0.127|0.056|0.138|11.897|3844|1380945|
|50000|217.563|232.7|14062839|0.112|0.046|0.211|102.066|3920|14065639|

Одиночные облачные наблюдения Bun1.4.5; не медианы и не производительность телефона. UTF-8 JSON bytes не измеряют RAM. Initial sync и полная история остаются O(N); обычный apply — O(новых точек/impulses), без копирования старых массивов. RAM не измерялась. Другие вычислители, UI, Workers и новые торговые правила не входят.

## Pivots — 11.3.1.5

`IncrementalPivotEngine.openDeltaSession(capacity=4096)` использует createDeltaJournal/DeltaContinuity. Context: symbol/timeframe/version/tickSize и нормализованные PivotOptions. Initial sync: `{...header,kind:'snapshot',result:Pivot[]}` в прежнем полном порядке confirmed → preliminary. Session/reset/resync/continuity и неизменность same-session context следуют общему контракту.

Typed PivotDeltaChange:

- `{kind:'confirmed',from,pivot}` — один новый confirmed pivot; from равен прежней длине confirmed-части.
- `{kind:'preliminary',pivots:Pivot[]}` — полная замена ограниченного preliminary-хвоста, включая пустой массив для удаления.

Confirmed операция фиксируется в момент добавления нового подтверждения, в прежнем порядке index/high→low. После drain сравниваются только старый и новый preliminary-хвосты по полным scalar fields и options через Object.is. Replacement передаётся только при изменении содержимого; изменение asOf само по себе не создаёт payload. Старые confirmed pivots не сравниваются, не копируются и не сканируются. Математика, evaluatePivot и PivotConfirmationCore не менялись.

Для ограничения журнала createDeltaJournal.record получил необязательный внутренний cost с default=1; все прежние адаптеры сохраняют прежнее поведение. Pivots confirmed стоит1, tail replacement — max(1,pivots.length). Вес проверяется до клонирования payload, включая накопленные unread записи. Поэтому большой хвост не обходит capacity одной операцией; пустая замена тоже учитывается. При overflow журнал освобождается и read требует resync, а математический результат не теряется. Initial snapshot не ограничивается этим лимитом.

PivotDeltaConsumer хранит confirmed массив/Set ID и отдельно изменяемый хвост. Атомарный preflight проверяет offsets, canonical identity/options, high/low/status, index/time, строгое index/kind high→low упорядочение dual pivots, confirmationIndex=index+right<processedBars, confirmedAt/availableAt и asOf. TickSize находится в transport context, но прежний pivot ID его не включает — identity не меняется. Подтверждения не могут менять или повторно добавлять существующий confirmed ID.

При confirmed append предварительная запись того же ID удаляется из текущего хвоста; далее применяется переданный replacement. Preliminary может менять цену/статус/доступность, появляться и исчезать; confirmed остаётся неизменным без reset/revision. Дубли ID внутри хвоста или пересечение с confirmed отвергаются. Окончательный хвост проверяется по batch-границам max(left,processedBars−right) ≤ index < processedBars+1, максимум2·(right+1) записей. Это сохраняет видимость не более одного доступного бара после closedPrefix. Промежуточные replacements накопленного пакета могут относиться к более раннему processedBars, поэтому нижняя граница проверяется для итогового хвоста, а не ошибочно относительно final header для каждого промежуточного состояния.

После JSON round-trip consumer явно восстанавливает confirmationIndex/confirmedAt:undefined для preliminary и нормализует options; полное значение snapshot совпадает с batch, включая наличие undefined-полей. Snapshot/payload/header detached; отказ не меняет result/metadata. Preflight работает с новыми подтверждениями и ограниченным хвостом, без полного обхода confirmed history. Полные initial sync/snapshot и Set ID сохраняют O(истории) память/стоимость. Payload не является доказательством исходного OHLC predicate: consumer валидирует контракт готовых pivots, а не повторяет поиск экстремумов.

Тесты tests/pivot-delta.test.ts сравнивают каждый небольшой prefix со snapshot и неизменённым pivots() через полное deepStrictEqual после JSON delta transport. Проверены asymmetric1/3,3/1,2/3, swing/internal, equal/dual/high→low, mirrors, preliminary change/removal/confirmation, пустая замена, неизменённый хвост без replacement, delayed/open/packet/updateSnapshot, reset/revisions, continuity/context, canonical ID/options/order/times/offsets, atomic refusal, weighted overflow и mutation isolation. Отдельно confirmed append проверен без redundant empty replacement: предварительный ID удаляется автоматически.

Воспроизведение: `bun scripts/benchmark-pivot-delta.ts`. [Фактический JSONL](benchmark-pivot-delta.jsonl). Детерминированный чередующийся high/low ряд с окнами1/1 гарантирует непустые обе части: append1 передаёт1 confirmed +1 tail replacement, append10 —10 confirmed +1 итоговый replacement. Все6 результатов полностью совпали со snapshot и batch. Initial sync/apply отделены от steady-state; copying включено в append, после измерения initial payload вызывается GC.

| N | Initial sync мс | Initial apply мс | Initial байт | Append10 | Extract10 | Apply10 | Snapshot10 | Delta10 байт | Snapshot10 байт |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|500|1.063|3.121|161269|0.109|0.007|0.091|0.694|4278|164518|
|5000|28.24|24.114|1642856|0.158|0.013|0.101|17.043|4354|1646169|
|50000|229.374|196.14|16728693|0.293|0.019|0.182|134.328|4430|16732070|

Одиночные облачные наблюдения Bun1.4.5, не медианы и не производительность телефона. UTF-8 JSON bytes не измеряют RAM. Initial sync и полная история остаются O(N); обычный apply зависит от новых confirmed и размера preliminary-хвоста. RAM не измерялась. Другие вычислители, UI, Workers и новые торговые правила не входят.

## Market Structure — 11.3.1.6

`IncrementalStructureEngine.openDeltaSession(capacity=4096)` использует createDeltaJournal/DeltaContinuity. Context: symbol/timeframe/version/tickSize, normalized pivotOptions и structureOptions. Legacy numeric signature нормализуется прежним structureParameters (equalToleranceTicks=breakTicks=value, beyond/last); отдельная неэквивалентная формула не вводится. Context канонизируется независимо от порядка свойств. Reset/resync/retirement, generation/sequence, weighted journal и detached payload следуют общему контракту.

Initial sync: `{...header,kind:'snapshot',pivots:Pivot[],levels:StructureLevelData[],events:StructureEvent[],states:StructureStateData[]}`. Pivots передаются полными confirmed объектами. StructureLevelData содержит прежние scalar fields уровня и pivotId вместо вложенного pivot. StructureStateData содержит EventTime/trend и ID-строки в high/low/protectedHigh/protectedLow/highLevel/lowLevel/protectedHighLevel/protectedLowLevel. Это wire-формат; consumer.snapshot возвращает прежний публичный StructureResult с объектными ссылками.

Typed changes:

- `{kind:'pivot',value:Pivot}` — новый confirmed pivot один раз.
- `{kind:'level',value:StructureLevelData}` — новая structural/protected активация один раз.
- `{kind:'event',from,value:StructureEvent}` — новый event, from=прежняя длина events.
- `{kind:'state',from,value:StructureStateData}` — новый state, from=прежняя длина states (также index бара).

Callbacks стоят в точках поступления confirmed pivot, активации уровня и добавления event/state. Порядок исходных фаз не меняется; регистрация ссылок предшествует их использованию. Прежний Structure Core без callback сохраняет batch API/математику. Только IncrementalStructureEngine держит private реестры всех полученных pivots/активаций для late initial sync/resync; они удерживают дополнительные ссылки, включая уровни, уже отсутствующие в последнем state, но используемые историческими event.levelId. Реестры наполняются текущим callback, не реконструируются обходом истории на append. Initial sync обходит их явно; read передаёт только журнал. Новые объекты имеют постоянный вес1; общий capacity уже поддерживает weighted cost. Snapshot/initial sync по-прежнему не ограничены размером журнала.

StructureDeltaConsumer строит ID-индексы pivots/levels и сохраняет ровно один объект на ID внутри результата. Новые states ссылаются на уже известные объекты; level.pivot использует тот же pivot, что соответствующие state поля. Повторные registrations существующих ID отвергаются, а не создают копии уровней. Reactivation ранее пробитого pivot допускается с новым activation ID; повторный BOS/CHoCH одной активации не принимается. Event содержит только pivotId/levelId и не дублирует полные объекты.

Preflight проверяет весь новый пакет до commit: canonical pivot/options и level/event IDs, activation role/index, существование ссылок, соответствие уровня исходному pivot, правильные kind в high/low, structural/protected роли, offsets, уникальность и порядок events/states. Проверяются confirmationIndex=index+right, known prefix, монотонные времена/доступность, совпадение pivot confirmation/level activation/event EventTime с соответствующим state этого бара. Нет future pivot/активации в раннем state/event. Валидируются только новые словарные записи, events/states и ссылки через Map, без обхода прежней истории. Consumer валидирует транспортные связи и активации, а не повторно вычисляет HH/HL/BOS торговые predicates по OHLC.

Initial snapshot проходит отдельную полную проверку связей/времён/дубликатов до мутации. После JSON round-trip undefined-поля states и итоговых protectedHigh/Low восстанавливаются явно. Итоговые trend/protectedHigh/protectedLow не передаются отдельными потенциально противоречивыми patch: выводятся из последнего state, для пустой истории — unknown/undefined/undefined. snapshot выполняет один structuredClone всего графа: одинаковый ID остаётся одним объектом внутри снимка, а последующие обновления не мутируют ранее опубликованные результаты. Alias identity между states, levels и summary подтверждается отдельно от deep equality.

Тесты tests/structure-delta.test.ts сравнивают каждый небольшой префикс полностью со snapshot, batch и замороженным referenceStructure; прежние ручные эталоны и тесты не менялись. Проверены HH/HL/LH/LL/EH/EL, BOS/CHoCH, last/protected, at-least/beyond/legacy, dual/mirrors/asymmetric, реактивация high14 с CHoCH7/8, empty/initial JSON, delayed/open/packet/updateSnapshot, reset/revisions, continuity/context/property order, offsets/IDs/активации/ссылки/времена, atomic refusal initial/apply, overflow и mutation isolation.

Воспроизведение: `bun scripts/benchmark-structure-delta.ts`. [Фактический JSONL](benchmark-structure-delta.jsonl). Детерминированные чередующиеся растущие swing цены, окна1/1, changeLevel=protected. Проверяется непустой прирост events/states на каждом обновлении; append10 даёт15 events и10 states. Все6 полных результатов совпали со snapshot/batch, aliases проверены отдельно через ID-индексы. Initial sync/apply отделены от steady-state, копирование текущих callbacks входит в append. После измерения initial payload вызывается GC.

| N | Initial sync мс | Initial apply мс | Initial байт | Append10 | Extract10 | Apply10 | Snapshot10 | Delta10 байт | Snapshot10 байт |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|500|13.011|18.22|1813375|0.911|0.016|0.831|9.254|38608|2109797|
|5000|135.226|119.812|18449605|0.618|0.019|0.486|103.073|39020|21196821|
|50000|1212.042|975.015|186565556|0.666|0.02|0.534|551.418|39487|215021084|

Одиночные облачные наблюдения Bun1.4.5, не медианы и не производительность телефона. Initial payload на50000 остаётся около187МБ JSON; delta не устраняет память полной истории, reference-реестров и consumer indexes. Публичный snapshot JSON повторяет вложенные значения и потому больше wire initial sync. UTF-8 bytes не являются RAM-измерением; RAM не измерялась. Другие вычислители, UI, Workers и новые торговые правила не добавлены.


## Подэтап 11.3.1.7 — Liquidity

`IncrementalLiquidityEngine.openDeltaSession(maxChanges=4096)` использует общие `createDeltaJournal` и `DeltaContinuity`. `LiquidityDeltaConsumer` предоставляет `synchronize`, `apply`, `snapshot`, `metadata` по тому же контракту v1. Context включает symbol/timeframe/version/tickSize и весь нормализованный `LiquidityParameters`: все отсортированные pivot streams, tolerance/atrPeriod, ограничения групп/возраста, пороги sweep/run/invalidation и reset. Порядок полей настроек не влияет на сравнение контекста. Optional поля параметров и `activation.previousId: undefined` восстанавливаются и после JSON-передачи.

```ts
const engine = new IncrementalLiquidityEngine(input, options);
const session = engine.openDeltaSession();
const consumer = new LiquidityDeltaConsumer(session.synchronize());
engine.append(closedBars, asOf);
consumer.apply(session.read());
const result = consumer.snapshot(); // полный LiquidityResult, отдельная дорогая копия
```

### Типизированный payload и порядок

Initial snapshot содержит один `pivots: Pivot[]` реестр, `zones` без history и один глобальный `events`. В каждой wire-геометрии `addedPivotIds` заменяют вложенные `addedPivots`; origin зоны задан `originPivotId`. Delta передаёт callbacks непосредственно в точках мутации Liquidity Core:

| kind | Поля | Назначение |
|---|---|---|
| pivot | value | Новый confirmed pivot один раз независимо от числа использующих его геометрий |
| zone | from, value с originPivotId | Создание метаданных зоны без массивов истории |
| geometry | zoneId, from, value с addedPivotIds | Только следующая ревизия геометрии |
| activation | zoneId, from, value | Только новая активация, включая previousId/reason |
| event | from, historyFrom, value | Один объект события с глобальным и локальным offsets |

`from` — нулевой индекс в соответствующей коллекции до append. Новый pivot передаётся до использующих его single/group зон; зона — до геометрии, геометрия — до активации, активация — до события. Расширение группы передаёт только новые pivot ID, новую геометрию/активацию и expanded/activated events. Reset создаёт новую активацию существующей геометрии. Каждый event передаётся один раз, consumer помещает тот же объект в result.events и zone.history. Все вхождения одного pivot ID, включая различные зоны/ревизии, используют один объект реестра. Геометрия и состав прежних ревизий не изменяются.

Фазы вычислителя сохранены: expiry → group deadlines → reset timers → contacts → price interactions → reactivation → новые pivots. Математика, canonical ID, grouping/tie-break, предыдущий ATR baseline и `LiquidityStats` не изменены. Batch не требует delta callbacks; прежние batch/snapshot API сохранены.

### Атомарный preflight и сложность

Consumer проверяет весь пакет до commit: канонические pivot/zone/geometry/activation/event ID, offsets, статус/stream pivots, confirmationIndex и availableAt, порядок новых подтверждений, ссылки side/sourceIndex/geometry/level, revision/memberCount и уникальность added pivots. Low/high/referencePrice восстанавливаются из прежних агрегатов и только добавленных pivots с прежним порядком арифметики; старые members не копируются. Проверяются цепь previousId, причины created/expanded/reset, cooldown после sweep, времена и типы событий. Новые операции не могут относиться к уже обработанным барам. Протокол не вычисляет заново OHLC-условия sweep/run и не заменяет валидацию рыночных данных.

Preflight хранит только затронутые зоны и новые объекты; прежние geometry/activation/event/pivot ID находятся через Map/Set. Commit дописывает только новые элементы. При отказе result и metadata неизменны, последующий apply требует resync. Initial synchronization строится во временном хранилище, до замены прежнего результата; её отказ также атомарен. Same-session context mismatch запрещён независимо от generation. Новая законная session допускает новый context; retired session отклоняется.

Вес geometry callback равен `1 + addedPivots.length`, остальные callbacks весят 1. Проверка лимита выполняется общей journal-инфраструктурой **до** кодирования addedPivotIds и structuredClone. Overflow освобождает журнал, engine продолжает расчёт, read требует synchronize. Это лимит операций/вложенных ссылок, не точный лимит байтов.

Append/read/apply не обходят и не копируют прежнюю историю. Стоимость адаптера — O(размера новых payload) при фиксированной конфигурации streams; стоимость самой математики Liquidity и числа реально затронутых уровней этим не отменяется. Initial sync и snapshot требуют O(полной истории), consumer дополнительно хранит ID-индексы/реестр и membership. Непрочитанный journal ограничен, полная история — нет. `snapshot()` отделяет результат, сохраняя aliases внутри него; mutable ссылки ядра наружу не передаются.

### Проверки и воспроизводимость

`tests/liquidity-delta.test.ts`: каждый небольшой prefix против snapshot/batch и неизменённого `referenceLiquidity`, отдельно aliases и LiquidityStats. Проверены single/group, EQH/EQL/relative, expansion/seal/reset/expiry, lifecycle sweep/run/retest/invalidation, зеркала, epsilon/tickSize, multi-stream, ticks/percent/ATR1/3/14, JSON/undefined, delayed/open/packet/advance/updateSnapshot, revisions/reset, continuity/context/property order/retired sessions, malformed ссылки/offsets/revision/memberCount/previousId/reason/time, overflow и атомарность initial/apply. Snapshot/payload mutation isolation проверены отдельно. Это проверка транспорта принятой проектной модели, не подтверждение наличия реальных биржевых заявок.

Воспроизведение: `bun scripts/benchmark-liquidity-delta.ts`. [Фактический JSONL](benchmark-liquidity-delta.jsonl). Каждый размер/сценарий запускается отдельным процессом; один облачный отсчёт Bun1.4.5, не медиана. Ordinary — чередующиеся swing цены с ограниченным временем наблюдения, long-lived — растущие swings без expiry. На каждом append1/10 проверены непустые pivot/event changes, полное равенство consumer/snapshot/batch и aliases. Все 6 сценариев и 12 обновлений завершены, ресурсных пропусков нет. Проверки полной истории и JSON-измерения выполняются вне измеряемых append/extract/apply; detach текущих callbacks входит в append. После измерения initial payload вызывается GC.

| Сценарий | N | Initial sync мс | Initial apply мс | Initial байт | Append10 мс | Extract10 мс | Apply10 мс | Snapshot10 мс | Delta10 байт | Snapshot10 байт |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|ordinary|500|25.531|38.774|9547421|2.113|0.022|1.18|22.757|207996|17157480|
|ordinary|5000|558.327|452.683|96565573|1.008|0.023|0.741|156.242|158577|169876011|
|ordinary|50000|2810.478|3565.697|972478084|1.406|0.048|1.212|1863.365|162280|1708070148|
|long-lived|500|13.496|23.511|4735597|1.113|0.022|0.587|7.759|107459|7896494|
|long-lived|5000|152.043|221.919|47837837|1.145|0.026|0.931|124.307|108156|78204691|
|long-lived|50000|1913.484|2701.697|481738077|1.312|0.023|1.287|1046.499|108853|785640138|

Initial payload достигает 972 МБ, полный публичный JSON — 1.71 ГБ на 50000 ordinary. Меньший steady-state payload не устраняет стоимость полной истории и реестров. Размер UTF-8 JSON не является RAM-измерением: RSS/heap и производительность смартфона в этом подэтапе не измерялись. UI, Workers и другие delta-адаптеры не изменены. До интеграции в UI нужны мобильные замеры памяти/производительности; результаты облака не гарантируют работоспособность таких полных snapshots на телефоне.

Локальная итоговая приёмка: `bun test` — 318 pass, 0 fail, 50 файлов; `bun run build` и `git diff --check` успешны. Все 44 относительные ссылки в обновлённых delta-api.md/roadmap.md существуют.

## Подэтап 11.3.1.8 — Dealing Range: контракт адаптера

Спецификация транспорта перед реализацией: normalized DealingRangeParameters и symbol/timeframe/version/tickSize задают context v1. Initial snapshot содержит confirmedPivots, ranges без history, единые events и observations/exclusions. Delta callback передаёт pivot/range/event/observation/exclusion с offsets в точках append. History восстанавливается из единого event. Порядок: confirmed pivots → последнее наблюдение пробиваемого range → break → supersede/replacement/exclusion → наблюдение текущего range; допустимы два observations одного бара разных ranges. Закрытый известный префикс и прежние API сохраняются.

Consumer атомарно проверяет новые подтверждения и последние две опорные точки, canonical pair/activation/event ID, геометрию/EQ/Fibonacci/OTE и классификацию переданных цен. История OHLC не запрашивается и не пересчитывается. Терминальный range не реактивируется. Initial resync — полная операция; обычные append/read/apply касаются только новых данных. Вес range включает Fibonacci и четыре pivot-ссылки, exclusion — pivotIds; capacity проверяется до клонирования вложенных значений. Session/reset/continuity/mutation isolation следуют общему контракту.


### API и проверки Dealing Range

`IncrementalDealingRangeEngine.openDeltaSession(maxChanges=4096)` возвращает `DealingRangeDeltaSession`; `new DealingRangeDeltaConsumer(session.synchronize())`, `consumer.apply(session.read())`, `consumer.synchronize(newSync)`, `consumer.snapshot()`, `consumer.metadata` следуют общему v1. Batch `dealingRanges()` и прежние методы incremental не изменены. Snapshot consumer — отдельная полная копия с aliases внутри неё.

| Изменение | Передаваемые данные | Offset |
|---|---|---|
| pivot | Новый confirmed Pivot один раз | confirmedPivots.length |
| range | Новая неизменная версия без history | ranges.length |
| event | Один DealingRangeEvent | events.length и range.history.length |
| observation | Одна DealingRangeObservation | observations.length |
| exclusion | Одна DealingRangeExclusion с pivotIds | exclusions.length |

Новые ranges хранят прежние start/end/low/high pivot ID и canonical activationId. В wire-формате нет дублирования history: один event используется для обеих публичных коллекций. Initial synchronize восстанавливает вычислительный порядок по подтверждающим индексам и связям из отдельных массивов, не сортирует публичные массивы по произвольному ID. При delta порядок берётся непосредственно из callbacks. Подтверждённые pivots регистрируются до использования; dual high→low одного индекса исключается без изменения памяти пары. Последняя пара и active range сохраняются consumer-ом между пакетами.

Preflight проверяет весь пакет в отдельном staging: уникальность и canonical ID/options pivots, подтверждающие индексы, монотонные confirmedAt/availableAt и offsets; последнюю пару разновременных разнотипных опор, low/high-ссылки и direction; width>0, EQ, каждую Fibonacci ratio/price и OTE low/high/ratio/level по нормализованным коэффициентам. Для событий проверяются canonical ID/activation, положение переданного close и lifecycle created→superseded/broken-up/broken-down. Терминальный range больше не наблюдается и не реактивируется. Observation проверяется по переданной price, position и inOte с прежним epsilon; вне диапазона inOte=false, такое наблюдение должно непосредственно предшествовать соответствующему break. На баре break→replacement сохраняются два observations с разными rangeId и общей ценой закрытия. Для активного диапазона проверяется непрерывность наблюдений.

Exclusion проверяет ссылки на текущие подтверждения/память пары: ambiguous-same-index — оба dual pivots в прежнем порядке; invalid-geometry — неположительная или неконечная ширина; outside-on-confirmation — валидная геометрия. Когда тот же бар содержит event/observation с close, дополнительно проверяется его положение вне отклонённой пары. Само exclusion не содержит цены: при отсутствии такого свидетельства consumer не может доказать outside по OHLC, которых в payload нет. Проверка транспорта не заменяет исходный вычислитель/валидацию рыночных данных.

Все проверки до commit; ошибка не меняет result/metadata и требует resync для следующего apply. Context неизменен в одной session независимо от generation; порядок полей, перестановка/дубли Fibonacci и порядок OTE-полей канонизируются существующим dealingRangeParameters. Переключение tickSize/version/параметров требует reset/new session. Нормализация, ID и арифметика прежнего ядра не менялись.

Вес journal: range — `1 + fibonacci.length + 4` (четыре pivot ID), exclusion — `1 + pivotIds.length`, прочие изменения — 1. Ленивый factory вызывается только после проверки capacity, до structuredClone/Fibonacci копирования. Тесты используют переполняющий payload с бросающим getter и подтверждают отсутствие копирования. Обычный append/read/apply обрабатывает только новые элементы; lookup — Map/Set, память пары — максимум две опоры, предыдущая история не копируется. Стоимость O(новых payload) при фиксированных параметрах; snapshot — O(S), initial bootstrap — O(S+K log K) из-за сортировки подтверждающих индексов при восстановлении порядка; S — размер полного результата, K — число индексов с данными. Initial payload и полная история не ограничены journal capacity.

`tests/dealing-range-delta.test.ts` проверяет каждый небольшой prefix со snapshot/batch и замороженным `referenceDealingRanges` из main 4f782403, включая initial resync после каждого prefix и alias identity. Покрыты ascending/descending, EQ/OTE±epsilon, custom/empty Fibonacci, same-kind replacement, dual/invalid/outside exclusions, supersede/break и запрет реактивации, два observations одного бара, mirrors/negative prices, asymmetric окна, tickSize/version, delayed/open/packet/asOf, updateSnapshot/reset/revisions, continuity/overflow/context equivalence, некорректные ссылки/offsets/lifecycle/геометрия/время, атомарность sync/apply и mutation isolation. Эталон и прежние ручные ожидания не изменены.

### Воспроизводимые замеры Dealing Range

`bun scripts/benchmark-dealing-range-delta.ts`. [Фактический JSONL](benchmark-dealing-range-delta.jsonl). Отдельные процессы на 500/5000/50000, детерминированные чередующиеся point-OHLC swing цены 90/110, окна1/1, defaults Fibonacci/OTE. Это нагрузка постоянных замен, а не утверждение о типичном рыночном распределении. Каждый append1/10 даёт непустые pivot/range/event/observation changes. Полные результаты consumer/snapshot/batch и history aliases совпали во всех 6 обновлениях; пропусков нет. Время append включает detach новых callbacks; сравнения и UTF-8 JSON-измерения выполняются отдельно. Initial payload освобождается перед steady-state, GC вызывается явно. Это одиночные облачные отсчёты Bun1.4.5, не медианы и не результаты телефона.

| N | Initial sync мс | Initial apply мс | Initial байт | Append10 мс | Extract10 мс | Apply10 мс | Snapshot10 мс | Delta10 байт | Snapshot10 байт |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|500|9.529|21.547|2488226|0.747|0.018|0.615|8.562|52807|3691191|
|5000|185.525|192.891|25243606|0.903|0.025|0.782|228.727|53309|36723933|
|50000|1833.937|2085.786|254822736|0.801|0.025|0.797|1051.073|53811|369970425|

Initial JSON на50000 — около255МБ; полный публичный JSON — около370МБ. Меньшая delta не доказывает уменьшения RAM и не снижает пиковую память самого вычисления. RSS/heap и телефон здесь не измерялись.

### Обязательный gate перед мобильной интеграцией Delta API

До подключения к UI требуется отдельная приёмка; нынешние монолитные synchronize() не считаются готовыми для больших мобильных историй:

1. Измерить isolated RSS/heap и пик всего initial пути: engine + wire payload + сериализация/получение + consumer indexes + одновременные копии; затем проверить реальные целевые смартфоны и допустимые объёмы истории.
2. Проверить compact initial representation через существующий compact-history слой: полный round-trip всех значений/ID/порядка/undefined и связей, alias identity после восстановления; отдельно измерить байты, RAM и время. Сокращение JSON не засчитывать как сокращение RAM без измерения.
3. Специфицировать и проверить chunked initial sync с ограниченным буфером, порядком зависимостей и полнотой chunks, continuity/session/generation, отменой/повторной синхронизацией и атомарной публикацией только полного результата. Текущий v1 chunked bootstrap не реализует.
4. Установить обоснованные мобильные бюджеты/предупреждения и проверить превышение ресурсов. В обязательный стресс-набор включить **Liquidity initial JSON 972478084 байта (около972МБ)** из подэтапа11.3.1.7, а также Dealing Range около255МБ. Одних быстрых append/apply недостаточно для допуска UI.

Это требования следующих работ, не утверждение о реализованной compact/chunked передаче. UI/Workers и другие вычислители в текущем подэтапе не менялись.

Итоговая локальная приёмка подэтапа11.3.1.8: `bun test` — 327 pass, 0 fail, 51 файл; `bun run build` и `git diff --check` успешны. Все 46 относительных ссылок в обновлённых delta-api.md/roadmap.md существуют.

## Подэтап11.3.1.9 — Order Blocks & Breakers

Контракт перед реализацией: opt-in `IncrementalOrderBlockEngine.openDeltaSession(capacity=4096)`, initial synchronize и последовательные read; `OrderBlockDeltaConsumer` предоставляет synchronize/apply/snapshot/metadata. Общие createDeltaJournal/DeltaContinuity сохраняют v1 session/generation/sequence, PR98 context hardening, bounded journal и explicit resync. Математика, stats, внутренние dependency streams, ID и прежние batch/snapshot API не менялись.

Типизированные операции: candidate/zone/breaker create (from — offset коллекции, value без history), candidate-event/breaker-event append (id, from — history offset), event append (глобальный from и локальный historyFrom). Callbacks находятся непосредственно в точках мутации; публикация и фазы expiry→old zones→breaker candidates→pending OB→new structure сохранены. Каждый zone event передаётся один раз и помещается одним объектом в history и events. Chained breakers запрещены проверкой parent.kind=order-block; breaker подтверждается только позже invalidation.

### Реестр и сохранение значений

Локальный DAG-реестр `ObRegistryNode {array,fields:[key,atom][]}` использует postorder numeric ref. Atom — primitive, `{ref:number}` или `{undefined:true}`. `undefined` и отсутствующее поле различаются; JSON round-trip сохраняет оба случая. Числовые ссылки локальны текущему поколению initial sync и не заменяют canonical market ID. WeakMap producer индексирует **фактическую объектную идентичность**, не только source/evidence ID: разные source объекты с одинаковым ID не объединяются, общие structure/impulse/source/sweep/breakerEvidence ссылки остаются общими. Реестр включает вложенные evidence и новые transition объекты. Ordinary delta передаёт только добавленные nodes с registryFrom и типизированную операцию с value-ref. Initial передаёт registry/root полного результата; full resync сбрасывает producer registry.

Consumer проверяет registry offset, строго обратные ссылки, уникальные безопасные поля, плотные массивы и конечные числа. Известные nodes разрешаются через ID-индекс без их копирования. Прежние коллекции не обходятся: staging содержит только новые registry nodes, overlays затронутых ID и append хвосты. После полного preflight выполняется commit. При отказе result/metadata сохраняются, следующий apply требует resync. Initial проверяется в новом хранилище до замены старого. Snapshot отделяет граф, сохраняя aliases внутри него.

Context канонизируется через существующий normalizeOrderBlockOptions с явным переводом нормализованных fvg/sweep null в выключенные options и nested sweep.parameters в options; параметры математического ядра не перенормализуются другим соглашением. Multi-structure selectors и порядок свойств остаются семантически каноничными.

### Проверки и предел доказательства

Проверяются candidate structure config/ID/direction/BOS/CHoCH, impulse context/direction/index, canonical source candle ID, ограниченность source search, противоположный цвет и full-range/body geometry. Для OB проверяются ссылки на исходного candidate и **identity** source/impulse/structure, обязательные FVG/sweep evidence, impulse.index+1 для FVG, scale/source/side и временные ограничения sweep. Для Breaker — родительский OB, точное invalidation event, противоположное направление, та же геометрия, отдельный последующий retestIndex и requireStructure evidence. Activation/candidate/block/event ID проверяются по каноническому контексту; проверяются offsets, состояния, терминальность, depth/barDepth [0,1], неубывание depth, full=1 и временная причинность. Недоступные исходные OHLC, реальное удержание retest, active FVG predicate и сами зависимые расчёты **не вычисляются повторно** по готовым ссылкам. Это проверка payload, а не доказательство всех OHLC predicates или эффективности модели.

Вес journal равен обходу новых полей/узлов графа; известные evidence refs останавливают обход, прежние histories не сканируются. Capacity проверяется перед encode/structuredClone. При overflow registry не получает частично переданных узлов: journal требует full resync, который перестраивает registry. Это лимит взвешенных элементов, не байтов. Без полного initial/snapshot append/read/apply стоят O(новых payload), при фиксированной конфигурации; полная история и реестры остаются в памяти.

Тесты order-block-delta.test.ts сравнивают каждый небольшой prefix и initial resync с snapshot/batch и неизменённым referenceOrderBlocks(prepareOrderBlocks). Проверка полного графа использует взаимно однозначное сопоставление объектов: обнаруживает и утрату общих ссылок, и ошибочное объединение разных объектов. Покрыты BOS/CHoCH/multi-stream, geometry/body, close/wick/epsilon, FVG active/required, nested sweep selectors/ATR, pending/rejected/expired, breakers/retest/requireStructure, зеркала, delayed/open/packet/reset/revisions, malformed registry/links/offsets/depth, overflow, continuity/context mismatch и атомарность. Batch зависимости в эталоне переиспользуются; OHLC расчёт эталона не дублируется транспортом.

### Производительность и мобильный gate

Воспроизведение: `bun scripts/benchmark-order-block-delta.ts`; [JSONL](benchmark-order-block-delta.jsonl). Ordinary/sticky-contact на500/5000/50000 в отдельных процессах. Initial sync/apply, append1/10, extract/apply, snapshot и UTF-8 bytes измеряются отдельно; полные сравнения с batch вне таймеров. Непустая formation-проба записана отдельно. Sticky суффикс не создаёт новых событий: пустые steady-state delta прямо указаны в JSONL и не считаются доказательством стоимости передачи непустой истории. Одиночные облачные отсчёты, не медианы. RAM/heap и смартфон не измерялись.

Все девять запрошенных вычислителей имеют Delta API v1. Это завершение слоя адаптеров, **не готовность UI**. Обязательный mobile memory/compact/chunked initial-sync gate выше остаётся в силе, включая Liquidity initial JSON972МБ. Монолитный initial payload, две полные копии при resync и долгоживущие registry/consumer indexes требуют отдельной мобильной приёмки. UI и Workers не реализованы.

| Scenario | N | Initial sync ms | Initial apply ms | Initial bytes | Append10 ms | Apply10 ms | Delta10 bytes | Changes10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
|ordinary|500|45.19|41.264|2799375|1.608|1.443|86135|18|
|ordinary|5000|422.372|304.427|28368809|5.004|1.645|86403|18|
|ordinary|50000|2414.807|1984.873|285053610|1.029|1.42|59041|12|
|sticky-contact|500|20.717|24.674|4529891|0.163|0.256|824|0|
|sticky-contact|5000|164.528|222.562|55389450|0.153|0.647|826|0|
|sticky-contact|50000|163.789|190.903|55389452|0.22|0.254|828|0|

Все6 процессов и12 steady-state обновлений завершены без ресурсных пропусков. Непустая formation-проба дала39 изменений в каждом процессе; ordinary append1 на5000 и все sticky updates пусты. Initial ordinary50000 —285МБ JSON. Эти размеры усиливают необходимость ранее указанного mobile gate.

Итоговая приёмка: bun test —333 pass, 0 fail,52 файла.
