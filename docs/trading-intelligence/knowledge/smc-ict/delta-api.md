# Delta API v1 — первый адаптер FVG (11.3.1.1)

Это отдельный opt-in слой передачи истории. Математика, identity, порядок FvgCore, batch fairValueGaps и существующий IncrementalFvgEngine.snapshot не изменены. Протокол v1 реализован только для FVG; другие вычислители, Workers и UI не подключены.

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
