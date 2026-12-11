Текущее opt-in расширение11.4.4: [bounded transport всех9 адаптеров](worker-bounded-sync.md). Ниже сохранены исторические результаты этапов legacy Worker v1.

# Worker Protocol v1 — Foundation & FVG pilot

Отдельный транспорт поверх принятых IncrementalFvgEngine/FvgDeltaConsumer; торговая математика и прежние API не менялись. Применены проектные Trading Intelligence/SMC навыки. Production UI ничего не импортирует. Остальные8 адаптеров не подключены.

Protocol request: protocol=1, adapter=fvg (discriminant для будущих адаптеров), engineId (UUID клиента), epoch, requestId, typed command. Commands: init/reset(input,minTicks?,displacement?,journalCapacity?), append(bars,asOf), updateOpen(index,bar,asOf), advance(asOf), updateSnapshot(input), resync, dispose. Init/reset создают новую epoch и новый engine/delta session; generation/sequence/context передаются внутри неизменённого Delta v1 payload. Response либо ok с snapshot/delta/null, либо structured error {code:LIMIT|PROTOCOL|ENGINE,message,resyncRequired:true}. Runtime-invalid requests не запускают fallback.

Dispatcher не зависит от Worker API и вызывается последовательно. Browser entrypoint использует onmessage/postMessage; factory создаёт `new Worker(new URL('./fvg.worker.ts',import.meta.url),{type:'module'})`. Vite переписывает URL с base path. Стандартный транспорт — structured clone, без JSON stringify/parse. JSON используется только для сохранения benchmark и сравнения результатов в isolated harness.

Client: request(command):Promise<void>, snapshot(), terminate(), lastApplyMs. Один consumer и один in-flight, очереди нет: конкурентный запрос немедленно отклоняется backpressure. Reset не отменяет выполняющийся запрос: нужно дождаться его либо terminate и создать новый client. Старые epoch/engine responses игнорируются; неверный requestId/duplicate/current-epoch continuity fault требует resync. Consumer отказ также требует resync, без изменения ранее опубликованных снимков. Timeout и error/messageerror завершают Worker, отклоняют pending promise и удаляют listeners/timer. Dispose получает подтверждение и затем terminate. Ошибки команд требуют явного resync/reset; автоматического batch fallback нет.

Pilot limits: максимум6000 входных свечей, append packet512, максимум20000 исходящих snapshot zones+transitions или delta operations. Входной лимит проверяется клиентом до отправки и dispatcher до изменения engine. Output проверяется до postMessage; превышение требует меньшей истории/reset. Journal capacity default4096, overflow возвращает ENGINE error, затем explicit resync. Snapshot/полный результат и вычисление внутри Worker всё ещё требуют памяти; лимиты элементов не равны byte/RAM бюджету. Init может быть существенно дороже append. Это защитные ограничения пилота, не универсальные пределы SMC. Persistent cache/chunked bootstrap/compact transport не реализованы.

## Проверка

`bun test tests/worker-fvg.test.ts` — simulated EventTarget transport с настоящим structuredClone, prefix equality с batch, open/delayed/packet/context reset, updateSnapshot, resync/overflow, duplicate/wrong request, timeout/error/messageerror, terminate/dispose, backpressure и snapshots. Эти тесты **не браузерные**.

Реальный browser smoke: `bun x vite build --config tests/worker-smoke/vite.config.ts`, затем `bun x vite preview --config tests/worker-smoke/vite.config.ts --host 127.0.0.1 --port 4177`. Страница `/pricesketch/tests/worker-smoke/index.html`. Отдельная сборка в work/worker-smoke; production entrypoint/HTML не менялись. В Chromium headless через CDP дождались window.smoke Promise. Worker загружен из построенного Vite asset, base path /pricesketch/ проверен; это не утверждение о проверке опубликованного GitHub Pages deployment.

[Фактический browser JSONL](benchmark-worker-fvg.jsonl):500/5000 свечей с непустыми FVG, init43.8/67.1мс; append1 RTT1.2/0.9мс, append10 RTT0.8/1.5мс, consumer apply0–0.2мс. Все результаты равны batch, zones509/5009 после append10. Heartbeat max14.1/100.8мс, interval2мс; включены main-thread materialization/verification задачи harness, это не чистая стоимость Worker. Одиночные облачные наблюдения, не медианы и не измерение смартфона; грубое разрешение таймера может давать0мс. Начальная синхронизация и main-thread consumer могут блокировать event loop. Real Worker smoke проверяет только init/append; lifecycle/fault injections проверены simulated transport.

Обязательный mobile memory/compact/chunked initial-sync gate из delta-api.md остаётся, включая Liquidity JSON972МБ. Workers не делают такой initial snapshot безопасным автоматически. До мобильного UI нужны реальные RAM/peak/device проверки и отдельная приёмка компактного/chunked bootstrap. Production UI readiness не заявляется.

Приёмка: bun test —336 pass,0 fail,53 файла; bun run build и git diff --check успешны. Production build и isolated harness build проверены раздельно.


## Hardening PR108

Pending хранит ожидаемый ответ: init/reset/resync — snapshot; append/updateOpen/advance/updateSnapshot — delta; dispose — строго null. До consumer mutation проверяются envelope, boolean ok, отсутствие конфликтующих error/payload, structured error code/message/resyncRequired, обязательный payload и его kind. Snapshot проходит проверку ожидаемого normalized context; init/reset требуют ещё не использованную session, resync — прежнюю session с новым generation. Старые epoch/engine сообщения не публикуются. Ошибки не могут завершить request ложным success.

Client.state: uninitialized → in-flight → ready; любой отказ → faulted, terminate/dispose → disposed. snapshot() доступен **только в ready**. Во время in-flight, reset, faulted и disposed выдача запрещена. Последний consumer сохраняется приватно только для continuity/resync; публичного last-known API нет. Самостоятельный снимок, полученный ранее вызывающим кодом, остаётся immutable относительно дальнейших обновлений, но не заявляется актуальным. При fault восстановление — explicit resync/reset; failed reset с неподтверждённой новой epoch может требовать нового reset. Terminate/dispose удаляют consumer, session registry, listeners, timer и pending references; повторные ответы не публикуются.

Dispatcher возвращает structured error для malformed envelope, включая null/undefined, вместо исключения наружу. Session/context checks не заменяют торговую валидацию Delta consumer.

CI / test-and-build теперь отдельно выполняет `bun x vite build --config tests/worker-smoke/vite.config.ts`. Это **только воспроизводимая проверка сборки**, не browser CI. Настоящий Chromium smoke повторён локально через CDP на Vite preview с /pricesketch/, JSONL обновлён: init43.8/67.1мс, append10 RTT0.8/1.5мс; batch equality и непустые zones509/5009 подтверждены. Браузерные lifecycle/fault injection остаются simulated tests; реальные измерения не подменяются mock-результатами. Heartbeat включает проверки main thread. Прежние pilot limits и mobile gate не менялись.

Hardening приёмка:339 pass,0 fail,53 файла; production build, isolated harness build и git diff --check успешны. Heartbeat до100.8мс подчёркивает сохранение main-thread затрат в harness; мобильная готовность не подтверждена.

### Atomic local request preflight

До изменения epoch/sequence/status выполняются detached structuredClone команды, pilot input limits, валидация fresh input/minTicks и displacementParameters. Локальный отказ возвращает rejected Promise, не отправляет сообщение Worker и сохраняет прежние state/epoch/sequence/consumer/pending. Это исключение из правила transport/consumer fault: корректный ready-снимок остаётся актуальным, поскольку запрос не был начат. Invalid init оставляет uninitialized и допускает последующий valid init; invalid reset оставляет ready и допускает обычный append без resync. Регрессии проверяют period=0, отсутствие синхронного throw, identity consumer, отсутствие отправки/таймера и batch equality после восстановления. Торговые вычисления и лимиты не менялись.

## Подэтап11.3.2.2 — общие IFVG/BPR adapters

`SmcWorkerClient<A>` параметризуется adapter=fvg|ifvg|bpr; совместимый `FvgWorkerClient` сохраняет constructor(port,timeout?), request и snapshot. Добавлены IfvgWorkerClient/BprWorkerClient и browser factories. Общие client/dispatcher используют descriptors, не копируют торговую математику. На внутренней границе динамического выбора consumer используется type erasure; публичные WorkerCommand/Request/Response/Payload/Result зависят от adapter. Init/reset IFVG/BPR принимают options соответствующего вычислителя, FVG — прежние minTicks/displacement. После создания dispatcher фиксирует adapter и отвергает cross-adapter команды; client проверяет response.adapter до consumer mutation.

Нормализация ifvgParameters/bprParameters и displacementParameters переиспользуется и локальным atomic preflight, и engine. fvgDisplacement:null нормализованного контекста переводится обратно в undefined options при создании engine; result optional/undefined и aliases остаются контрактом Delta consumers. Semantic context comparison использует канонический нормализованный context; JSON здесь служит только ключом сравнения, не транспортной сериализацией. В штатном postMessage передаются объекты через structured clone.

Защитные бюджеты:

| adapter | history bars | packet bars | distinct payload objects/arrays | sum UTF-16 key/string characters |
|---|---:|---:|---:|---:|
| FVG |6000|512|20000|8000000|
| IFVG |6000|256|50000|8000000|
| BPR |1000|128|20000|4000000|

История/packet проверяются до отправки клиентом и до изменения engine dispatcher-ом. Перед postMessage bounded traversal считает вложенные histories/events, metadata, arrays и строки; aliases учитываются один раз через Set. Переполнение возвращает LIMIT без отправки большого snapshot. Это не точный byte/RAM лимит: UTF-8/structured clone/JS overhead различаются. Worker уже мог вычислить/материализовать результат до этой проверки; бюджет не решает пик RAM внутри Worker. BPR ограничен отдельно из-за количества пар. После ошибки — explicit resync или reset с меньшей историей; никакого fallback/тихого усечения результата. Main-thread consumer также требует памяти. Все прежние epoch/session/expected-payload/ready-only/backpressure/timeout/cleanup проверки сохранены; malformed и cross-adapter ответы проверяются до публикации.

### Валидация и фактические browser measurements

worker-imbalance.test.ts: каждый небольшой prefix сравнен с batch и неизменёнными referenceIfvg/referenceBpr, полная проверка графа aliases/undefined, structured clone, local atomic refusal, cross-adapter response, delayed/open/packet, reset/updateSnapshot, overflow/resync и cleanup. Общая инфраструктура также проходит неизменённые FVG hardening-тесты. Это simulated EventTarget transport, а не browser tests.

Реальный Chromium module Worker проверен отдельно в Vite build/preview с /pricesketch/ (порт4178); [новый JSONL](benchmark-workers-imbalance.jsonl). FVG500/5000, IFVG500 и BPR65 завершены с непустыми результатами и batch equality. IFVG5000 и BPR500 превысили character budget; BPR5000 исключён history limit. Это **resource skips, не успешные benchmark**. BPR65 — отдельный безопасный smoke, не замена замера500. Лимиты не ослаблялись ради красивых результатов.

IFVG500 init43.9мс, append10 RTT0.7мс/apply0.1мс,168 зон. BPR65 init47.4мс, append10 RTT4.3мс/apply1мс,71 зона. FVG500/5000 init28.3/92.6мс, append10 RTT0.9/1.8мс. Интервал heartbeat активен только во время request и4мс settle, snapshot/batch/JSON verification выполняются после остановки интервала. RTT сам settle не включает. Max heartbeat: FVG5.5/36.6мс, IFVG9.8мс, BPR11.4мс. Единичные облачные наблюдения, не медианы, не smartphone/RAM measurements. 0мс возможно из-за разрешения таймера. Прежний FVG JSONL оставлен историческим; его heartbeat включал verification и напрямую не сравним.

CI сохраняет isolated smoke build; real browser CI не добавлен. Наличие3 Worker adapters не означает готовности UI. Остальные6 адаптеров не подключены. Обязательный mobile memory/compact/chunked initial-sync gate, включая Liquidity JSON972МБ, остаётся без изменений.

Приёмка11.3.2.2:344 pass,0 fail,54 файла; production build, isolated smoke build и git diff --check успешны.44 относительные ссылки обновлённых правил/документов проверены.

### PR109 shared hardening

contextFor теперь проверяет nonnegative/finite произведения tickSize на IFVG minFvgTicks/breakTicks/retestDepthTicks и BPR minFvgTicks/minWidthTicks ровно по engine contracts. Переполнение отклоняется локальным preflight без отправки Worker и без изменения epoch/seq/state/consumer; valid append после invalid reset сохраняет batch equality.

Конструктор общего SmcWorkerClient требует явный третий аргумент adapter, согласованный с generic A; скрытый default `'fvg' as A` удалён. Для default FVG используется совместимый FvgWorkerClient(port,timeout?). Некорректный или отсутствующий runtime adapter отклоняется до установки listeners. client.type-test.ts проверяется обычным tsc: отсутствие adapter, несовпадение generic/runtime и ошибочная типизация result должны давать ошибки компиляции. Прямые runtime и prefix тесты подтверждают соответствие result.

Payload budget tests проверяют точное равенство character budget, превышение строк и ключей, вложенные histories на границе object budget и повторные aliases. Проверка character budget теперь выполняется сразу после учёта ключа, даже если значение — число. Dispatcher перед browser postMessage возвращает только structured LIMIT error без oversized payload; восстановление проверено reset с меньшей историей и subsequent append. Все численные лимиты, математические вычислители, roadmap и согласованное назначение проекта сохранены. Новые browser measurements не заявляются.

## Подэтап11.3.2.3 — displacement и pivots

Adapter union расширен на displacement и pivots. DisplacementWorkerClient/createDisplacementWorkerClient и PivotWorkerClient/createPivotWorkerClient используют общий SmcWorkerClient, dispatcher и module Worker entrypoint. Typed options: displacement — DisplacementOptions, defaults только при options===undefined (defaultDisplacement); pivots — обязательные PivotOptions. Context — metadata и нормализованные parameters. WorkerPayload/WorkerResult отражают DisplacementSnapshot {atr,impulses} или Pivot[]. Compile-time regressions требуют согласованный runtime adapter, обязательные pivot options и правильный result. Прежние3 адаптера и их hardening сохранены.

Локальный preflight вызывает существующие displacementParameters/pivotParameters до изменения epoch/seq/state. Математика, previous ATR baseline, SMA seed/Wilder smoothing, warmup, подтверждение pivot/preliminary tail и ID не менялись. Значения/undefined передаются structured clone; preliminary может изменяться/исчезать, confirmed не мутируется без reset/revision. DisplacementDeltaConsumer и PivotDeltaConsumer переиспользуются без альтернативного расчёта.

Оба новых адаптера:6000 history bars,512 packet bars,20000 уникальных payload objects/arrays,8M UTF-16 key/string characters. Бюджет включает вложенные ATR/impulses/options/pivot tail, защищает исходящий payload до postMessage, но не пик памяти внутри Worker. Превышение — explicit LIMIT/resync/reset; fallback/усечение отсутствуют. Другие бюджеты не менялись. Mobile memory/compact/chunked initial-sync gate, включая Liquidity972МБ, обязателен до UI.

worker-displacement-pivots.test.ts: полные небольшие prefix comparisons с batch atr()/displacement()/pivots(), periods1/3/14/default, окна1/1,1/3,3/1,2/3, internal/swing, mirrors, flat/equal/dual, маленькие/большие/отрицательные цены, сессионные разрывы, strict undefined поля, immutable snapshots. Проверены open→closed, delayed/packet, updateSnapshot, invalid reset без отправки/смены epoch/seq/consumer, overflow/resync, cross-adapter отказ и cleanup, прямые бюджеты/восстановление. Это simulated transport; прежние fault/timeout/stale тесты общей инфраструктуры также остаются.

[Реальный Chromium JSONL всех5 адаптеров](benchmark-workers-displacement-pivots.jsonl): отдельный Vite build/preview с /pricesketch/ на4179. Для displacement/pivots500/5000 все прогоны успешны, непустые ATR+impulses/confirmed+preliminary и batch equality. В JSONL поле zones для displacement означает количество impulses, для pivots — полное число pivots; atrPoints/preliminary записаны отдельно. Нагрузочные свечи чередуют направления и создают события на каждом новом баре. Непустота проверена явно.

| adapter | N | init ms | append1 RTT | append10 RTT | apply10 ms | heartbeat max ms |
|---|---:|---:|---:|---:|---:|---:|
|displacement|500|16.3|1.9|0.7|0.4|6.7|
|displacement|5000|56.5|1.7|1.0|0.3|20.4|
|pivots|500|19.7|1.5|1.0|0|4.8|
|pivots|5000|68.3|1.0|0.7|0.2|22.5|

Heartbeat активен только во время request и4мс settle; RTT settle не включает. Snapshot/batch/JSON verification вне интервала heartbeat. Одиночные облачные отсчёты и округлённые timer readings, не медианы/RAM/смартфон;0мс означает ограничение разрешения. Smoke прежних адаптеров повторён: FVG500/5000, IFVG500, BPR65 успешны; IFVG5000/BPR500 — character budget skips, BPR5000 — history limit skip. Новые адаптеры пропусков не имеют. CI выполняет isolated smoke build; это не real browser CI. UI и остальные4 адаптера не реализованы.

Приёмка11.3.2.3:353 pass,0 fail,55 файлов; production build, isolated smoke build и git diff --check успешны.47 относительных ссылок обновлённых документов проверены.

## Подэтап11.3.2.4 — Market Structure / Liquidity

Добавлены StructureWorkerClient/createStructureWorkerClient и LiquidityWorkerClient/createLiquidityWorkerClient в общую инфраструктуру; прежние5 адаптеров совместимы. Typed options: structure требует `{pivot:PivotOptions,structure?:StructureOptions|number}`, liquidity принимает LiquidityOptions/defaults. Result — ReturnType<typeof structure> или LiquidityResult. Compile-time regressions запрещают отсутствие обязательного pivot, generic/runtime mismatch и неверный result.

Atomic local preflight переиспользует pivotParameters/structureParameters/liquidityParameters до epoch/seq/state. Structure сохраняет legacy numeric semantics: например0 означает strict beyond/last с нулевыми tick-порогами, а не default object. Нормализованный контекст содержит pivotOptions/structureOptions; sameContext отдельно собирает эту форму. Проверки finite/nonnegative tick-products Structure выполнены structureParameters; для Liquidity проверяются penetration/sweepReturn/run/invalidation ×tickSize из начального core contract и ticks-tolerance ×tickSize. Nested pivot streams/ATR period/tolerance/age/group параметры нормализуются прежним liquidityParameters. Data-dependent переполнения percent/ATR tolerance и ценовых полос остаются runtime engine ошибками; main thread не пересчитывает pivots/ATR ради preflight. Принятые engines/cores, математика и ID не менялись.

Delta consumers сохраняют confirmed pivots, structural/protected activations, приоритет CHoCH, BOS, multi-stream liquidity, previous ATR baseline, revision/memberCount, активации, offsets и history/events aliases. Transport — structured clone, без JSON serializer. Полные snapshots являются отделёнными графами. Shared fault/session/epoch/ready-only/backpressure/cleanup/overflow/resync контракты не менялись.

Новые защитные бюджеты:

| adapter | history | packet | distinct payload nodes | UTF-16 key/string characters |
|---|---:|---:|---:|---:|
|structure|6000|256|20000|4000000|
|liquidity|1000|128|20000|4000000|

Лимиты выбраны до benchmark и не повышались ради успешного результата. Nested traversal перед postMessage включает states, registries, geometries, activations и histories/events, учитывает aliases один раз по объекту. Character budget не равен bytes/RAM; Worker мог уже материализовать результат до проверки. При LIMIT нет большого payload в main thread, требуется resync либо reset меньшей историей. Liquidity972МБ на50k из прежнего этапа остаётся обязательным mobile memory/compact/chunked stress gate; нынешний pilot не разрешает такую историю. Прежние бюджеты не менялись.

worker-structure-liquidity.test.ts сравнивает каждый небольшой prefix с batch и неизменёнными referenceStructure/referenceLiquidity; отдельно строгие значения/undefined и взаимно однозначный граф aliases. Матрицы: last/protected/legacy numeric, CHoCH reactivation high14, asymmetric/dual/equal, mirrors, single/group и multi-stream, ticks/percent/ATR1/3/14, expansion/reset/expiry/sweep/run/retest, delayed/open/packet/updateSnapshot, invalid init/reset с неизменными счётчиками/consumer/отсутствием отправки, valid append, overflow/resync, stale/cross-adapter, direct budget refusal/recovery и cleanup. Simulated EventTarget тесты не называются браузерными; прежние shared hardening tests сохраняются.

### Реальный browser smoke и benchmark

[Фактический Chromium JSONL всех7 адаптеров](benchmark-workers-structure-liquidity.jsonl). Отдельный Vite build/preview с /pricesketch/ на4180. Smoke сравнение улучшено до recursive value equality: порядок object keys не является различием, но наличие undefined и порядок массивов сохраняются. Проверки snapshot/batch выполняются вне heartbeat интервала. RTT не включает4мс settle; heartbeat включает request/settle, не verification. В JSONL поле zones для structure означает число structure events, для liquidity — zones.

| adapter | N | init ms | append1 RTT | append10 RTT | apply10 | max heartbeat |
|---|---:|---:|---:|---:|---:|---:|
|structure|65|25.4|1.1|0.8|0.2|9.3|
|structure|500|23.0|0.7|0.8|0.2|10.7|
|liquidity|65|19.9|1.4|0.8|0.2|4.0|
|liquidity|500|48.4|1.1|1.5|0.2|12.4|

Все указанные прогоны непустые и равны batch. Structure5000 — character budget skip; Liquidity5000 — history limit skip.65 — самостоятельный меньший smoke, не замена успешного5000 benchmark. У прежних адаптеров сохранены IFVG5000/BPR500 character skips и BPR5000 history skip; реальный smoke всех7 выполнен на безопасных размерах. Непроведённые измерения не объявлены успешными. Одиночные cloud samples, не медианы, не RAM/смартфон. Main-thread initial consumer всё ещё может задерживать event loop. CI сохраняет build-only smoke, real browser CI не добавлен.

Mobile memory/compact/chunked initial-sync gate и приоритетные будущие Price Action/Profitunity направления сохраняются. Production UI, остальные2 Worker adapters и новые торговые методики не реализованы.

Приёмка11.3.2.4:358 pass,0 fail,56 файлов; production build, isolated smoke build и git diff --check успешны.46 относительных ссылок обновлённых документов проверены.

## Подэтап11.3.2.5 — Dealing Range / Order Blocks

Общие client/dispatcher/adapters расширены на dealing-range/order-block. Добавлены typed DealingRangeWorkerClient/OrderBlockWorkerClient и browser factories, options/result/payload и compile-time regressions. Прежние7 клиентов и shared hardening сохранены. Atomic local preflight вызывает dealingRangeParameters либо normalizeOrderBlockOptions + validateOrderBlockContext (включая nested structure/FVG/sweep tick-products) до epoch/seq/state и отправки Worker. Нормализованный OB context переводит fvg/sweep null обратно в выключенные options, enabled sweep.parameters — в sweep.options; это только сравнение context, не изменение engine contracts.

Delta consumers сохраняют DR confirmed pivots/versions/EQ/Fibonacci/OTE/exclusions/observations/lifecycle, OB candidates/evidence/confirmations/breakers и graph registry. Numeric refs registry локальны, не заменяют рыночные ID. Structured clone сохраняет optional undefined/null и object identity; malformed registry отклоняется consumer preflight без публикации, после отказа нужен explicit resync. Матрицы тестов сравнивают prefixes с batch/замороженным DR reference и неизменённым OB reference (проверенные зависимости переиспользуются), отдельно alias bijection OB и history/events DR. Проверены mirrors/asymmetric/custom Fibonacci, OB nested FVG/sweep/structure filters, candidate/zone/breaker lifecycle, open/delayed/packet/updateSnapshot, atomic local refusal, overflow/resync, registry corruption, stale/cross-adapter, budgets/recovery/cleanup. OHLC-предикаты не пересчитываются transport-слоем.

### Сводка всех9 адаптеров

H=history bars, P=packet bars, N=unique nested payload objects/arrays, C=UTF-16 key/string characters. Это защитные pilot budgets, не точная RAM-оценка. Проверки выполняются до postMessage, но worker может уже материализовать snapshot. Публикация consumer выполняется только после preflight; один in-flight, очередь отсутствует.

| adapter | options / result | H/P/N/C | проверки и текущие ограничения |
|---|---|---|---|
|fvg|minTicks/displacement / FvgZone[]|6000/512/20000/8M|prefix/batch, hardening; browser500/5000|
|ifvg|IfvgOptions / IfvgResult|6000/256/50000/8M|prefix/reference/aliases; browser500;5000 character skip|
|bpr|BprOptions / BprResult|1000/128/20000/4M|prefix/reference/aliases; browser65;500 character/5000 history skips|
|displacement|DisplacementOptions defaults / ATR+impulses|6000/512/20000/8M|periods1/3/14, previous baseline; browser500/5000|
|pivots|required PivotOptions / Pivot[]|6000/512/20000/8M|asymmetric/dual/preliminary; browser500/5000|
|structure|required pivot + structure options/legacy number / states+events|6000/256/20000/4M|frozen/prefix/aliases; browser500;5000 character skip|
|liquidity|LiquidityOptions / LiquidityResult|1000/128/20000/4M|multi-stream/ATR/geometry/activation; browser500;5000 history skip|
|dealing-range|DealingRangeOptions / DealingRangeResult|1000/128/20000/4M|frozen/prefix/lifecycle; browser65/500;5000 history skip|
|order-block|OrderBlockOptions / OrderBlockResult|1000/128/40000/4M|reference/prefix/graph aliases/registry; browser65/500;5000 history skip|

Новые лимиты выбраны до benchmark и не увеличивались ради успеха. OB budget учитывает registry nodes, fields tuples, references и strings; DR — ranges/Fibonacci/history/pivot refs. Слишком большой initial snapshot не отправляется в main thread; ошибка не означает экономии пика памяти вычислителя. Journal capacity и payload budget — разные ограничения. JSONL прошлых этапов не переписывались.

### Реальный Chromium / Vite

[Новый JSONL всех9 адаптеров](benchmark-workers-nine.jsonl), isolated build/preview с /pricesketch/ на4181. Новые адаптеры на65 и500 прошли с непустыми результатами и batch equality. Для OB поле zones в harness означает candidates; проверки сравнивают полный результат, не только count.5000 у обоих — явный history-limit skip,65 — отдельный безопасный smoke. Прежние skips остальных адаптеров сохранены. Непроведённые замеры не засчитаны успешными.

| adapter | N | init ms | append1 RTT | append10 RTT | apply10 ms | max heartbeat |
|---|---:|---:|---:|---:|---:|---:|
|dealing-range|65|19.4|0.9|1.5|0.4|5.4|
|dealing-range|500|57.4|2.6|3.7|0.3|23.5|
|order-block|65|31.6|3.5|2.5|0.8|9.3|
|order-block|500|97.5|2.4|9.2|0.9|27.6|

RTT исключает4мс settle. Heartbeat активен во время request/settle; snapshot/batch verification после остановки timer. Единственные cloud samples, не медианы, не phone/RAM measurements. Непустой результат не доказывает непустоту каждого delta packet; постоянный контакт может не публиковать событий. CI сохраняет isolated smoke build, это не real browser CI.

Все9 Worker adapters доступны, но production UI и новые торговые правила не добавлены. Обязательный mobile memory/compact/chunked initial-sync gate сохраняется: Liquidity972МБ, Dealing Range255МБ, Order Block285МБ initial JSON на50k. Нужны отдельные peak RAM/device/compact round-trip/chunk continuity проверки; наличие Workers не отменяет main-thread materialization/consumer cost. Персональное назначение и приоритетные Classic Price Action/Profitunity сохранены. Мобильная готовность не заявляется.

Приёмка11.3.2.5:365 pass,0 fail,58 файлов; production build, isolated smoke build и git diff --check успешны.48 относительных ссылок обновлённых документов проверены.
