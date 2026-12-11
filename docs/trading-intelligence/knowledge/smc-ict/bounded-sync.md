# 11.4.2.1 — Bounded Initial Sync Producer v1

Отдельный opt-in слой initial-sync: первоначальный pilot FVG/Liquidity расширен на все9 engines в11.4.2.2 (сводка ниже). Основан на [memory audit](memory-audit.md), [Delta API v1](delta-api.md) и [Worker Protocol v1](worker-protocol.md). Математика, market IDs, прежние Delta/Worker payloads и защитные limits не меняются. Production transport и staging consumer пока отсутствуют.

## API и checkpoint

```ts
const producer = engine.openBoundedSync(); // либо более строгие SyncOptions
const checkpoint = producer.checkpoint;
try {
    while (producer.status === 'open') {
        const chunk = producer.pull();
        // Следующий этап реализует production staging/transport.
        consumeInTestOnlyAssembler(chunk);
        producer.acknowledge(chunk.sequence);
    }
} finally { producer.close(); }
```

`SyncCheckpoint`: schema=`pricesketch-bounded-sync`, version=1, adapter, detached deep-frozen normalized context, engineId, sessionId, generation, sequence=0, processedBars и asOf. Context содержит symbol/timeframe/version/tickSize и прежние normalized параметры. Checkpoint engineId/sessionId — ASCII tokens `[A-Za-z0-9_-]{1,64}` (engine использует UUID), поэтому header allowance не скрывает большую произвольную строку. EngineId стабилен для instance, включая reset; каждая новая сессия имеет новый sessionId и возрастающий generation. Это **отдельная** идентичность bootstrap, не продолжение обычной DeltaSession. Market IDs не меняются. Guard/engine UUID создаются лениво только при opt-in.

Проецируемый корень — точный прежний Delta snapshot с bootstrap session/generation: FVG `{apiVersion,...,kind:'snapshot',zones}`; Liquidity `{apiVersion,...,kind:'snapshot',pivots,zones,events}`. Поэтому test assembler проверяет прежний Delta shape без нового production consumer. Старый snapshot oracle получает sessionId/generation checkpoint только в тесте, не в действующей Delta-сессии.

Параметры контекста — отдельная малая копия: максимум128 object nodes,1024 edges,32768 semantic string/key UTF-8 bytes, depth16; string maxValueUtf8 действует и здесь. Это bounded preflight конфигурации, **не** копирование истории для freeze. Aliases/cycles контекста сохраняются; production normalized contexts обычные plain data. Контекст не содержит core, input bars или engine callbacks.

## Модель неизменности и инвалидация

Мутации не блокируются: checkpoint **инвалидируется до изменения engine**. `append`, реальное продвижение `advance`, `updateOpen`, `updateSnapshot` и `reset` вызывают invalidation после их старого preflight, до изменения bars/core. Даже append([]) и валидный полный updateSnapshot консервативно инвалидируют. Advance с тем же asOf ничего не меняет и сохраняет checkpoint. Невалидные операции, отвергнутые до мутации, его не портят. Новый producer инвалидирует прежний; malformed options при создании нового не закрывают старый.

После invalidation новые chunks/ACK запрещены. Уже выданная часть истории остаётся валидной частью старого checkpoint, но **не завершённым результатом**; без final/проверенного hash публикация запрещена. Если final уже выдан, он описывает прошлое согласованное состояние, а не актуальность после последующих мутаций. Следующий staging этап должен учитывать engine epoch и freshness при публикации.

Состояния: open → done после ACK final; open → cancelled через cancel/close; open → invalidated при мутации/замене; open → refused при бюджете/ошибке обхода. Терминальный producer не возобновляется. Wall-clock deadline проверяется на pull/обходе/ACK и таймером даже при простаивании. Таймер не прерывает отдельную JS операцию синхронно; размер отдельной операции ограничен scalar budget. Idle timeout закрывает сессию и освобождает её source refs.

## Ленивый обход и память

Нет вызовов `snapshot`, `synchronize`, `packCompactHistory`, `.map` всего результата или предварительной материализации chunks. Root создаётся при первом pull. DFS generator читает engine arrays по числовому индексу, Map registry через values iterator; object fields идут через generator. Liquidity wire-проекция зоны/геометрии создаётся по одной: history исключается, addedPivots заменяются ленивой последовательностью addedPivotIds; activations/events читаются напрямую. Виртуальные wrappers не сохраняются полным массивом.

Traversal metadata: WeakMap object→local nodeId (≤totalNodes), stack ≤depth, максимум одна pending record и один текущий chunk. Strong source references находятся только в factory/живом iterator stack. Close/cancel/reset/refusal/deadline/ACK final возвращают итераторы, обнуляют factory, iterator, WeakMap, pending record и release callback; engine также удаляет active handle. Закрытый producer сохраняет только малый checkpoint, budgets, counters/hash, не engine. `diagnostics` проверяет эти ссылки, а не гарантирует немедленный GC/RSS release.

Один outstanding chunk. Без ACK следующий pull отвергается; wrong/duplicate ACK не изменяет счётчики. Producer не сохраняет body выданного chunk и не раскрывает mutable source objects. Числовые refs локальны конкретному checkpoint, не заменяют market IDs. Вызывающий код всё ещё может накопить неограниченно много chunks сам; producer не может запретить такое внешнее владение.

## Формат и целостность

`SyncChunk`: schema/version, sessionId/generation, sequence с0, record offset с0, records[], final, cumulative totals, cost и integrity. В records:

- node: id, type (`array`, `object`, `null-object`), length для array;
- edge: parent id, key, scalar/tag/reference;
- root: scalar/tag/reference, последняя запись потока.

Child node объявляется до ссылки на него. Aliases и cycles представлены `['ref',id]`. Undefined — `['undefined']`; -0/NaN/±Infinity — специальные number tags; конечные числа передаются как JS number без округления. Own undefined и отсутствие поля различаются, sparse numeric array indices сохраняются. Строки ID остаются исходными строками. Порядок массивов/событий/коллекций сохранён. Поддержаны plain objects и штатные indexed arrays; не заявлена сериализация arbitrary custom array properties, symbols, accessors, Date/Map/functions.

Integrity=`fnv1a32-djb2:` + два32-bit hex. Это детерминированный **не криптографический** hash для accidental corruption, не подпись/защита от злоумышленника. Seed включает canonical малый checkpoint, затем каждая record отдельно сериализуется и хешируется в UTF-8. Монолитного JSON графа или chunks для hash нет. Финальный hash не зависит от границ chunks при одинаковом checkpoint/порядке records; разные session IDs закономерно дают другой seed. Test assembler независимо пересчитывает hash, offsets, node/record/chunk totals, восстанавливает полный граф и сверяет alias bijection с прежним snapshot. Он не является production staging validator, его память не ограничена producer budgets.

## Консервативные pilot budgets

Пользовательские SyncOptions могут только понижать следующие hard maxima; ноль, NaN/Infinity, дробные/отрицательные значения, неизвестные keys и превышение pilot limits отвергаются до создания сессии.

| Ресурс | Per chunk | Total |
|---|---:|---:|
| Nodes |256|50000|
| Edges |1024|500000|
| Semantic UTF-8 keys/string values |128 KiB|32 MiB|
| Estimated bytes |256 KiB|64 MiB|
| Chunks |—|8192|
| Elapsed wall time |—|30000 ms|
| Individual key/string value |16 KiB|16 KiB|
| Traversal depth |64|64|

`estimatedBytes = 1024 header allowance per chunk + sum(2*UTF8(JSON(record))+64)`. Это консервативная транспортная оценка и резерв на записи, **не JS heap/RSS**; checkpoint имеет отдельный описанный малый cap и также встречается в проецируемом header/context. Semantic UTF-8 считает содержимое keys/строк (включая market IDs), estimated учитывает tags/escaping/числа. Числа nodes/edges/records/chunks точны. Бюджет metadata WeakMap проверяется при назначении ID, включая максимум одну look-ahead record. Разрешённая scalar строка всё равно может не поместиться в chunk из-за escaping/overhead — indivisible record отклоняется, лимиты не повышаются. Partial chunk, на котором обнаружен cumulative отказ, не публикуется; ранее выданные chunks не объявляются завершёнными.

Эти значения выбраны как **проектные защитные pilot limits**, существенно ниже известных монолитных initial payload972МБ/255МБ/285МБ. Они не измеренные мобильные RAM-пределы, не снимают старые Worker limits и не разрешают мобильную интеграцию.

## Производительность, тесты и следующие этапы

Обход O(nodes+edges+UTF-8 record content), metadata O(min(nodes,totalNodes)+depth+chunk budget). Нет полного массива visited objects/entries и нет глобального словаря строк ID; WeakMap сохраняет aliases. Время материализации старого монолитного snapshot не входит в producer path. Read/hash повторно сериализуют только одну bounded record, не прежнюю историю.

[Benchmark](benchmark-bounded-sync.jsonl) воспроизводится: `bun scripts/benchmark-bounded-sync.ts`; отдельная50k проверка — `SYNC_SIZES=50000 bun scripts/benchmark-bounded-sync.ts`. Каждый adapter/size/scenario/mode — независимый процесс. Raw измеряет прежний synchronize; bounded — drain без assembler; assemble — отдельный процесс с test assembler и отдельно отмеченной фазой old oracle/equality. Max chunk bytes считаются per-chunk JSON только для измерения; production transport не подключён. RSS/heap фаз накопительные, sampled peak каждые5ms и lifetime high-water не являются exclusive size producer. Отдельный512MiB/60s process guard, явные budget refusals и skips. GC request не гарантирует возврат RSS. Browser/phone RAM не измерялась.

Следующие этапы: production staging consumer с атомарной публикацией, полная проверка links/totals, bounded unresolved refs и cleanup; затем chunk transport/continuity/backpressure и реальная мобильная приёмка. Нельзя считать этот producer интегрированным Worker bootstrap. Mobile memory/compact/chunked gate и targets Liquidity972МБ, DR255МБ, OB285МБ сохраняются. Персональное назначение pricesketch и приоритеты Classic Price Action/Profitunity не меняются; на телефоне пока нечего включать.

## Фактическая проверка пилота

Основная серия:24 независимых процесса (FVG ordinary, Liquidity ordinary/sticky/formation,500/5000, raw/bounded/assemble). Все процессы завершились; **4 drain отказались по cumulative budget**, поэтому не помечены полным round-trip. Ещё2 процесса50k FVG: raw завершён, bounded отказался по total budget. Liquidity50k и50k test assembler —10 явных skip combinations. RSS/time process guard не срабатывал. При budget refusal source/iterator/traversal metadata очищены. Ни одна отказавшая история не обрезается с объявлением успеха.

| Ordinary | Raw sync мс | Bounded producer мс | Drain + wire sizing мс | Raw process peak MiB | Producer-only process peak MiB | With assembler peak MiB | Max chunk UTF-8 bytes | Полных chunks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| FVG500 |0.24|45.17|47.80|43.29|57.36|58.65|68446|6|
| FVG5000 |3.51|254.18|267.01|57.64|69.45|69.36|70271|67|
| Liquidity500 |10.13|133.16|139.68|52.18|65.43|67.29|113301|25|
| Liquidity5000 |46.67|1070.10|1126.21|109.26|80.95|113.46|113465|247|

Bounded producer time — сумма pull+ACK, не разность независимых замеров. Raw sync не включает JSON sizing/clone/consumer, bounded time включает traversal/record construction/integrity, поэтому это сравнение конкретных операций, не равноценный end-to-end transport benchmark. Record protocol медленнее и добавляет bytes overhead: FVG5000 total wire4602776, Liquidity5000 total wire26725841 bytes, включая checkpoint/chunk envelopes. Hashing и одно-record JSON allocations являются частью этой стоимости. Максимальный реальный chunk всех завершённых/отказавших прогонов113465 bytes, ниже256KiB estimated cap; max individual records не обходят cap. Это одиночные облачные отсчёты, не доказанное статистическое улучшение RAM.

Producer metadata/overhead5000: FVG10039 nodes/67889 edges,77929 records,14.05MB estimated; Liquidity15407 nodes/149575 edges,165k records,63.73MB estimated. Метаданные ограничены totalNodes, не размером прежних nested histories. Small source FVG не получает RAM-выигрыш: transient allocations/WeakMap/hash делают его process peak выше raw. Это не замалчивается ради пилота.

Test assembler5000 измерен отдельным процессом: FVG producer264.05мс + assembler apply около207мс (остальное — wire sizing); Liquidity producer1232.83мс + apply около994мс. В oracle-and-graph-equality создаётся прежний полный Delta snapshot; этот пик **не** включается в producer-only процесс. Конкретные phase RSS/heap, baseline и cleanup находятся в JSONL. После Liquidity5000 assemble cleanup sampled heap около19MiB при явно сброшенных handles; GC-request не доказательство отсутствия всех runtime/stack/allocator удержаний, это остаётся ограничением измерения.

Sticky/formation Liquidity5000 оба достигли64MiB estimated total limit, а не разрешения публикации: последние подтверждённые totals66.86/66.91MB,269 chunks; частичная текущая порция не выдаётся. FVG50k тоже отказался около66.96MB estimated,312 ранее завершённых chunks. Raw50k FVG sync14.17мс, process peak144.50MiB; bounded partial peak119.39MiB **не является** сопоставимым выигрышем для полного50k результата. Pilot limits ради этих случаев не повышались.

6/6 завершённых assemble cases прошли точное graph/alias сравнение с прежним Delta snapshot. Дополнительно automated tests проверяют каждый небольшой prefix против неизменённых batch/referenceFvg/referenceLiquidity: зеркала, delayed/packet/open, displacement periods1/3/14 и tickSize/version. Tiny chunks, numeric edge cases, own undefined, cycles, canonical checkpoint seed, boundary totals, oversized values, timeouts, backpressure, cancellation, replacement/reset/updateOpen, invalid operation preflight и iterator cleanup покрыты отдельно. Production assembler, chunk transport и mobile readiness не реализованы.

Приёмка текущей реализации: `bun test` —387 pass,0 fail,1693443 expect,60 файлов; `bun run build` и isolated Worker smoke build успешны, `git diff --check` без ошибок.281 относительная Markdown-ссылка проверена, отсутствующих целей нет. Математические вычислители/reference fixtures и Worker Protocol/adapters/limits не изменены. CI актуального PR HEAD проверяется после push отдельно.

## PR114 hardening

Перед публикацией каждого array node проверяется safe integer length ≥0. Максимальная длина и сумма длин всех объявленных массивов ограничены totalEdges (pilot500000); holes резервируют slots так же, как заполненные элементы. Это отдельный allocation counter, не фактическое количество edge records. SyncArrayView подчиняется тому же правилу. Test assembler независимо проверяет safe length и cumulative500000 slots перед new Array. Sparse arrays не обходят allocation cap.

Canonical checkpoint seed теперь содержит structural container tags, canonical sorted keys, отдельные key/value и scalar tags, references и явный end-container. Поэтому вложенность не теряется: contexts {a:{b:1},c:2} и {a:{b:1,c:2}} различны. Special number tags и ссылки сохраняются. Это уточнение pilot encoding до production transport; прежние JSONL оставлены неизменными, новые замеры сохранены отдельно в benchmark-bounded-sync-hardening.jsonl.

## 11.4.2.2 — все девять адаптеров

Все engines имеют opt-in `openBoundedSync`, общий BoundedSyncLifetime/ACK/hash и неизменённые PR114 budgets, включая cumulative array slots. Все paths append/advance/updateOpen/updateSnapshot/reset инвалидируют checkpoint до изменения source; invalid preflight оставляет его пригодным. Typed `BoundedPayloadMap`, `BoundedContext<A>` и `BoundedPayload<A>` описывают context/payload каждого адаптера отдельно от lazy внутренних views.

| Adapter | Bootstrap projection | Источник без snapshot/concat |
|---|---|---|
| FVG | прежний Delta snapshot | core.zones/transitions |
| IFVG | прежний Delta snapshot/result | core.result: sourceFvgs, observations, candidates, zones/histories |
| BPR | прежний Delta snapshot/result | core.result: sourceFvgs/zones/events, общие history aliases |
| Displacement | прежний Delta snapshot/result | core.result ATR/impulses, включая warmup |
| Pivots | прежний Delta snapshot/result | SyncArrayView двух последовательных iterables confirmed/preliminary без concat |
| Structure | прежняя Delta ID-проекция | knownPivots/knownLevels Maps, events, lazy states с pivot/level ID refs, включая transient levels |
| Liquidity | прежняя Delta ID-проекция | прежние views geometry/activations/registry |
| Dealing Range | прежняя Delta ID-проекция | ranges без history через view, confirmed pivots/events/observations/exclusions; Fibonacci/OTE не копируются заранее |
| Order Blocks | **order-block-graph-v1** | core.result напрямую как bounded object registry: candidate/source/evidence/zones/breakers/history/event graph |

### OB: отдельная версия bootstrap

Старый OB Delta registry имеет postorder numeric IDs и `fields[]` у каждого узла; для большого массива fields является полным промежуточным массивом. Поэтому bootstrap НЕ материализует этот registry и НЕ объявляется прежним OrderBlockDeltaSnapshot. Новый `OrderBlockGraphBootstrap` содержит projection=`order-block-graph-v1`, result=полный OrderBlockResult и прежний normalized context/header. Он кодируется обычными bounded node/edge records: nodes предварительно объявлены, child subtree завершается до публикации parent edge (postorder references для штатного OB DAG). Числовые IDs локальны bootstrap и не обязаны совпадать с постфиксными номерами старого registry. Это явное версионированное изменение **только нового bootstrap projection**, не Delta API/Worker Protocol.

WeakMap использует object identity, а не market ID: различные evidence/source objects с равными id остаются разными, фактически общие ссылки остаются общими. Ни полный registry, ни fields всего массива не создаются. Сравнение совместимости выполняет test assembler: восстановленный result сравнивается с result прежнего OrderBlockDeltaConsumer по полной биекции aliases, а не по номерам registry. Старый consumer не принимает новый bootstrap напрямую; будущий staging consumer обязан выбрать decoder по projection. Торговые правила и рыночные ID не меняются.

### Проверки и измерения

`tests/bounded-sync-all.test.ts` проверяет все9 адаптеров на каждом небольшом префиксе: прежний Delta snapshot (для OB его декодированный result), snapshot/batch/reference, delayed/open/packet, transient references и aliases. Общие numeric/sparse/undefined/canonical hash/budget regressions PR114 сохранены. Дополнены all-adapter malformed budgets, cancel/reset/advance/updateOpen/updateSnapshot/deadline/cleanup. Тест OB отдельно различает объекты с одинаковым market ID. Reference helpers не изменялись.

Новый benchmark: `bun scripts/benchmark-bounded-sync-all.ts`, [отдельный JSONL](benchmark-bounded-sync-all.jsonl). Семь новых адаптеров500/5000, raw/producer-only/test assembler в отдельных процессах; IFVG/BPR/OB дополнительно sticky/formation. Штатный old raw sync остаётся только в raw процессе и явно отдельной oracle/equality фазе assembler процесса. Process-level512MiB/60s guard и прежние pilot limits не повышаются. Refusal не является full round-trip, ошибки/ресурсные skips сохраняются. Старые JSONL не переписываются.

Mobile memory gate (Liquidity972МБ, DR255МБ, OB285МБ), персональное назначение pricesketch, приоритеты Classic Price Action/Profitunity остаются. Production staging consumer, Worker transport и UI не добавлены; мобильная готовность не заявляется.

Фактическая серия новых7: **78 процессов**, raw/producer/assembler500/5000; все процессы завершились без RSS/time kill. **16 drain budget-refusals**: IFVG5000 ordinary/sticky, BPR5000 formation, Structure5000 ordinary, DR5000 ordinary, OB5000 ordinary/sticky/formation (каждый producer и assembler).18/18 завершённых assembler случаев совпали по полному графу/aliases. Partial/refused случаи не заявлены прошедшими. BPR sticky — отрицательный контроль без BPR, нагрузка реальных BPR представлена formation.50k в этом подэтапе не запускались.

| Ordinary5000 | Raw sync мс / process peak MiB | Producer pull+ACK мс / process peak MiB | Статус producer | Max chunk bytes |
|---|---:|---:|---|---:|
| IFVG |59.42 /116.3|1209.18 /91.4|refusal|104591|
| BPR |12.65 /77.5|420.09 /75.4|complete|110616|
| Displacement |9.54 /57.7|170.78 /72.3|complete|84719|
| Pivots |9.22 /57.8|254.94 /67.6|complete|71719|
| Structure |58.82 /118.3|1039.37 /93.2|refusal|108193|
| Dealing Range |56.54 /111.6|1056.54 /82.1|refusal|108367|
| Order Blocks |292.66 /264.4|1112.75 /160.5|refusal|121110|

Refused peak/time нельзя выдавать за выигрыш полного sync. Producer record traversal значительно медленнее raw; полные phase heap/RSS/time, bytes/totals и traversal metadata приведены в JSONL. Test assembler/equality вынесены в отдельные процессы/фазы. Cloud Bun не измеряет browser/phone memory, GC не гарантирует освобождение RSS. Бюджеты сохранены, нет автоматического fallback или обрезания истории.

Приёмка11.4.2.2:398 tests pass,0 fail,61 файл; production build и isolated smoke build успешны, git diff --check без ошибок;284 относительные ссылки базы без отсутствующих целей. CI актуального HEAD проверяется отдельно после push.

## 11.4.3.1 — production staging

[BoundedStagingConsumer: состояния, preflight, атомарный commit, business pilot и OB handoff](bounded-staging.md). Staging не интегрирован в Worker transport; остальные7 business validators остаются следующим11.4.3.2.
