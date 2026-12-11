# 11.4.4 — Bounded Worker Integration

Opt-in `BoundedSmcWorkerClient<A>` для всех9 адаптеров поверх [bounded producer](bounded-sync.md), [business staging](bounded-all-business.md) и прежнего Delta API v1. Legacy SmcWorkerClient/WorkerCommand/batch API не изменены; production UI не подключён. Это не подтверждение мобильной готовности.

## API и транспорт

```ts
const client = createBoundedWorkerClient('liquidity');
await client.request({kind:'init', input, options});
await client.request({kind:'append', bars, asOf});
const detached = client.snapshot();
await client.request({kind:'resync'});
await client.request({kind:'dispose'});
```

Фабрика использует существующий Vite-compatible module Worker URL. Envelope: `protocol:1, transport:'bounded-v1', adapter, engineId, epoch, requestId`. У Worker один выбранный transport на lifetime; смешивание legacy/bounded запросов отклоняется. Wire payload передаётся structured clone, без JSON stringify/parse.

Один публичный запрос и один внутренний RPC in-flight; очереди нет. Init/reset/resync возвращают checkpoint, затем client последовательно запрашивает pull → chunk → ACK. ACK включает sequence и integrity принятого chunk. Следующий pull возможен только после ACK. Мутации движка во время bootstrap запрещены. Checkpoint сохраняет canonical context, generation/sequence, processedBars/asOf и собственную bounded engine/session lineage. Worker envelope epoch отделён от generation checkpoint.

Финальный chunk проходит независимый пересчёт budgets/hash, business validation и **exclusive handoff** staging-графа в новый Delta consumer. `BoundedStagingConsumer.handoff()` — отдельная операция владения: raw graph не публикуется и не замораживается для последующей мутации live consumer. Прежний immutable `commit()` остаётся без изменений. На consumer side не требуется полный structuredClone bootstrap-графа; временные maps/replay projections некоторых адаптеров всё ещё имеют линейную стоимость.

После final ACK Worker открывает Delta journal и внутренней capability `bindDeltaBootstrap` привязывает его к тому же checkpoint без synchronize/snapshot. Начальная sequence=0; первый read выдаёт sequence=1. Consumer становится ready **только после** committed-response с точным session/context/generation/processedBars/asOf. Обработка свечей и торговая математика не дублируются.

## OB registry bridge

`order-block-graph-v1` остаётся версией bootstrap decoded graph. Обе стороны выполняют одинаковый postorder обход по порядку own enumerable keys и object identity. Это точный порядок прежнего OB encoder: children получают номера перед parent. Source seed заполняет WeakMap/count без registry fields и без промежуточного encoded snapshot; consumer строит Map<number,object> по восстановленному графу. Равные market IDs **не** склеивают различные объекты. Последующие legacy Delta registryFrom/ref проверяются прежним OrderBlockDeltaConsumer; market IDs не меняются.

Состав bootstrap/порядок полей защищён integrity chunks; бизнес-валидатор проверяет evidence/aliases до bridge. Cycles/depth>64 и более50000 registry objects отклоняются в пределах прежних bounded budgets. Snapshot legacy numbering не угадывается и не переносится из bootstrap node IDs. Для старого standalone staging publication метка requires-legacy-resync сохраняется: bridge устанавливается только новым Worker handoff-путём.

## Состояния, отказ и очистка

Client: uninitialized → in-flight → ready; protocol/consumer/budget отказ → faulted; terminate/dispose → disposed. Snapshot доступен только ready, возвращает detached copy. Публичные ранее полученные snapshots не меняются. При fault consumer/staging/timer освобождаются; last-known результат не выдаётся за current. Для resync сохраняется только последний малый checkpoint/context, metadata history не накапливается.

Локальные init/reset validation и нормализация выполняются до epoch/sequence/state/postMessage. Отказ локального preflight сохраняет ready consumer. Для прерывания запроса: `cancel()` отклоняет pending, очищает staging и отправляет sequenced cancel; затем resync (если engine не менялся) либо reset. Конкурентный reset/dispose требует завершения запроса или cancel. Timeout/error/messageerror завершают Worker; listeners/pending/timers удаляются. Dispose без init локально завершает порт.

Malformed/missing/wrong payload, несовместимые context/adapter, duplicate/reordered текущие ответы и неверные final ACK/committed headers требуют resync. Старые epochs и явно отменённые request IDs игнорируются. Worker failure закрывает producer и journal; engine сохраняется только для явного resync/reset. Терминация Worker удаляет его engine. Bounded producer/staging deadlines остаются30s; каждый RPC имеет отдельный timeout.

Journal weighted capacity default4096, bounded transport дополнительно допускает только1..20000. Overflow не усекает history: journal закрывается, требуется новый bounded resync. Полные истории engine сохраняются. Source session/journal и producer не удерживаются после cancel/reset/dispose; клиент хранит не более одного checkpoint.

## Лимиты

Прежние adapterLimits применяются к input history/packets, Delta и восстановленному bootstrap payload до принятия consumer. Общие producer/staging бюджеты не повышены: chunk256nodes/1024edges/128KiB semanticUTF8/256KiB estimate; total50000nodes/500000edges/32MiBUTF8/64MiB estimate,8192chunks/depth64/30s/16KiB scalar и cumulative array slots. Размер wire JSON не является RAM/structured-clone allocation. Один chunk ограничивает транспортный пакет, но полный engine и consumer histories по-прежнему занимают память.

| Adapter | history | packet | payload objects | characters |
| --- | ---: | ---: | ---: | ---: |
| FVG | 6000 | 512 | 20000 | 8000000 |
| IFVG | 6000 | 256 | 50000 | 8000000 |
| BPR | 1000 | 128 | 20000 | 4000000 |
| Displacement | 6000 | 512 | 20000 | 8000000 |
| Pivots | 6000 | 512 | 20000 | 8000000 |
| Structure | 6000 | 256 | 20000 | 4000000 |
| Liquidity | 1000 | 128 | 20000 | 4000000 |
| Dealing Range | 1000 | 128 | 20000 | 4000000 |
| Order Blocks | 1000 | 128 | 40000 | 4000000 |

ATR numeric policy согласована с прежним DisplacementDeltaConsumer: число проверяется прежним контрактом `typeof number && !(value<0)`; численный overflow может давать Infinity/NaN в ATR recurrence. Дополнительный finite-only запрет bounded validator удалён; impulse baseline по-прежнему finite positive. Входные OHLC/TR-разности обязаны оставаться finite. Это сохранение прежней арифметики/Delta semantics, не рекомендация использовать overflow как торговую величину.

## Проверки и воспроизведение

`tests/worker-bounded.test.ts`: все9 bootstrap/live prefixes, alias bijection, batch/reference, mirrors, delayed/open/packet/updateSnapshot, OB golden breaker splits, registry same-ID objects, overflow/resync, повторные сессии, invalid preflight, protocol faults/atomic refusal, cancel/stale/duplicate/backpressure, timeout/error/cleanup. Reference использует прежние независимо принятые helpers; Pivots — batch, ATR — прежнюю math implementation.

Реальный Chromium: build `bun x vite build --config tests/worker-smoke/vite.config.ts`; preview той же конфигурации; URL `/pricesketch/tests/worker-smoke/index.html?bounded=1&adapter=fvg&n=500`. Script `scripts/benchmark-worker-bounded-browser.cjs` использует доступный извне playwright-core (`PLAYWRIGHT_CORE_PATH`), Chromium (`CHROMIUM_PATH`) и `SMOKE_URL`; dependencies проекта не добавлены. Параметр SMOKE_SIZES задаёт65,500,5000 по умолчанию. Все9 проверяются реальным module Worker, structured clone, bootstrap/append/resync/dispose; отдельный recovery run проверяет cancellation.

[Browser latency JSONL](benchmark-worker-bounded-browser.jsonl) и [повторный recovery smoke](benchmark-worker-bounded-browser-recovery.jsonl) и [финальный hardening smoke](benchmark-worker-bounded-browser-hardening.jsonl) отделены от [изолированного Bun memory benchmark](benchmark-worker-bounded.jsonl). Browser heartbeat измеряется только во время request/4ms settle, вне snapshot/batch verification; это cloud Chromium, не телефон. Simulated benchmark использует настоящие structuredClone, но оба конца в одном Bun процессе: RSS/heap относится к input+engine+staging+consumer+transport allocations, не к отдельному Worker. Phases init/append1/10/public snapshot/verification/resync/reset/dispose/cleanup разделены; verification явно создаёт дополнительный expected graph. Процессы ограничены512MiB/60s; sampled peak не точный peak, GC не гарантирует освобождение RSS.

Mobile memory/compact/chunked gate сохраняется, включая legacy initial JSON Liquidity972МБ/DR255МБ/OB285МБ на50k. Большие истории не сертифицированы. Персональное назначение pricesketch, приоритеты ручной разметки после11.5 и Classic Price Action/Profitunity не изменены.

## Фактические замеры

Исходный browser run:27 случаев,21 успешен (все9 на65/500, FVG/Displacement/Pivots также5000),2 budget refusals (IFVG/Structure5000),4 history-limit skips (BPR/Liquidity/DR/OB5000). Initial RTT на500:325.4–1253.1ms; успешные5000:1525.8–1880.1ms. Максимальный наблюдавшийся heartbeat86.9ms — это существенное ограничение, не заявление плавности мобильного UI. Отдельные9 recovery и9 final-hardening smoke случаев на65 успешны с cancellation→resync.

Изолированный simulated memory run:26 процессов, без process errors;11 budget refusals явно сохранены. Успешный init500:71.4–585.3ms,5000:957.1–1463.2ms. Максимальный sampled RSS всего процесса117.2MiB, включая источник/engine/client/staging/verification. Это не RAM отдельного Worker, не peak смартфона и не доказательство выигрыша относительно raw sync. Истории не усекались; лимиты не повышались. JSONL содержит before/after heap/RSS, resync/reset old+staging, diagnostics и retained memory после cleanup.

Финальная [browser acceptance JSONL](benchmark-worker-bounded-browser-acceptance.jsonl) повторяет27 случаев на окончательном transport hardening:21 success с cancellation recovery,2 budget refusals,4 unchanged history-limit skips. `applyMs` здесь включает final chunk validation **и** handoff/adoption; ранние файлы измеряли только stage.apply в bootstrap (RTT всегда включал полный запрос). Максимальный heartbeat финального прогона 128.8ms. Локальная приёмка:466 тестов,0 ошибок; build, smoke build, git diff --check и ссылки успешны.

## Итог11.4.5

[Заключительная приёмка](final-acceptance.md) добавляет pre-clone input limits и last-accepted Delta rollback guard, уменьшает рабочие chunks до64/256/32KiBUTF8/64KiB estimated без повышения budgets. Live handoff повторно использует consumer из завершённой business validation; повторного replay нет. On-demand `/pricesketch/diagnostics/` не изменяет график/storage. Результаты raw/compact/bounded и непроверенные условия телефона зафиксированы отдельно; универсальный latency/RAM выигрыш не заявляется.
