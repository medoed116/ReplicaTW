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
