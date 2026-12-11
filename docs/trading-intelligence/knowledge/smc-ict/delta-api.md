# Delta API v1 — FVG и IFVG (11.3.1.1–11.3.1.2)

Это отдельный opt-in слой передачи истории. Математика, identity, порядок FvgCore, batch fairValueGaps и существующий IncrementalFvgEngine.snapshot не изменены. Протокол v1 реализован для FVG и IFVG; BPR, Workers и UI не подключены. Разделы до IFVG описывают исходный FVG payload; правила session/journal/continuity общие для обоих адаптеров.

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
