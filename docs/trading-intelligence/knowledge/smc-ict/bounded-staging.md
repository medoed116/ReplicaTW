# 11.4.3.1 — Bounded Staging Consumer

Независимый opt-in production staging слой для всех9 [BoundedPayloadMap проекций](bounded-sync.md). Worker transport/UI не подключены. [Memory audit](memory-audit.md) и существующий mobile gate остаются обязательными. Trading math, legacy Delta/Worker API и producer budgets сохранены.

## API, состояния и владение

```ts
const consumer = new BoundedStagingConsumer('fvg');
consumer.begin(producer.checkpoint);
try {
    while (producer.status === 'open') {
        const chunk = producer.pull();
        consumer.apply(chunk);
        producer.acknowledge(chunk.sequence);
    }
    // apply(final) проверяет целостность и семантику всех девяти адаптеров.
    const publication = consumer.commit();
    useReadonlyPayload(publication.payload);
} catch (e) {
    consumer.cancel(); // controller освобождает оба конца отдельно
    throw e;
} finally { producer.close(); }
```

`begin → staging → validated → commit → ready`. До commit `current()` запрещён, включая validated. Только `lastKnown()` возвращает явно прежнюю immutable publication во время staging/fault/cancel. Ошибка очищает staging и переводит в faulted; прежний committed graph не мутирует. Cancel даёт cancelled, dispose — terminal disposed и освобождает last-known/lineage. Данные не публикуются автоматически при final.

Commit замораживает все восстановленные nodes **на месте** и атомарно заменяет publication pointer. Нет второго полного clone для чтения/публикации. `current()` и `lastKnown()` возвращают readonly view того же замороженного графа; это не mutable snapshot. Старую publication может удерживать caller, её lifetime относится к его ownership. Никакого automatic apply legacy Delta к frozen payload нет.

Публикация содержит checkpoint, typed payload, validation (`business-pilot` для FVG/Liquidity, `business-validated` для остальных7), deltaContinuity (`not-established`, для OB `requires-legacy-resync`). [Все девять business validators](bounded-all-business.md) включены в11.4.3.2; legacy structural-only label больше не публикуется.

## Checkpoint и lineage

Строго проверяются schema/version/adapter, точный набор полей, ASCII engineId/sessionId длиной1–64, положительный safe generation, sequence=0, safe processedBars и finite asOf. Consumer закреплён за adapter и engineId. Generation монотонно возрастает; session UUID нельзя повторять. Новая generation после engine reset может иметь новый контекст/размер префикса, потому backward asOf при явном reset не интерпретируется как live append. Смена engine требует нового consumer, а не скрытой очистки continuity.

До hash/copy валидируются малые shapes и detached context:128 nodes/1024 edges/32KiB semantic UTF8/depth16, scalar limit прежний. Контекст проверяется существующими normalizers/tick-product contracts; неизвестные/неполные normalized параметры отвергаются. Дополнительные cyclic/shared context objects не входят в normalized engine context contract. Aliases/cycles в **payload graph** поддерживаются. Checkpoint metadata копируется, inbound mutation не меняет staging.

Anti-replay metadata ограничена128 принятыми sessions на lifetime consumer; после достижения лимита нужен dispose/new consumer. Это отдельный bounded lifetime guard для метаданных, не повышение producer limits. Неуспешный bootstrap потребляет generation/session: для повтора открывается новый producer. Старый checkpoint не оживает после ошибки.

## Preflight и независимый пересчёт

Каждый chunk проверяется до new Array/создания его graph nodes: schema/version/session/generation/sequence/record offset, cost/totals shape и safe counters. records — bounded dense wire array (≤chunkNodes+chunkEdges+1), record/atom exact shapes, отсутствие accessors/extra fields, canonical sequential node IDs, известные owner/ref IDs, duplicate fields, array numeric index/bounds, tags undefined/special numbers. Forward refs запрещены; nodes объявляются до ссылок. `__proto__` восстанавливается только safe defineProperty без изменения prototype.

Cost и cumulative totals пересчитываются из canonical нормализованных records. Producer assertions не используются как эталон; сравнивается каждый counter, integrity пересчитывается независимо в собственном SyncIntegrity state. Общий алгоритм hash — принятой версии PR114, не авторитетность присланного hash. Hash не криптографический; это не authentication.

Повторно действуют все PR114 caps: per chunk256 nodes/1024 edges/128KiB semantic UTF8/256KiB estimated; total50000 nodes/500000 edges/32MiB UTF8/64MiB estimated/8192 chunks,30s elapsed,16KiB scalar,depth64. Сумма declared array lengths ≤totalEdges, включая holes. Даже полностью sparse array не обходит allocation budget. Большой record/string отвергается до сериализации; JSON используется только для одного предварительно ограниченного record, не для всего chunk/result.

После успешного preflight порции staging graph изменяется, но ещё не доступен публично. Любой последующий отказ удаляет **всё** staging; поэтому не требуется дорогой rollback каждой локальной записи. Нет хранения входных chunks/records, только восстановленные nodes и bounded metadata. Inbound tokens копируются/декодируются, mutable ссылки inbound records не сохраняются.

Final обязан содержать единственный root последней записью. Проверяются rooted completeness, полная достижимость всех объявленных nodes и глубина первого DFS с учётом scalar edges и повторных ссылок. Unreachable islands отвергаются. DFS frames ограничены depth, metadata nodes/adjacency — total nodes/edges. Shape root должен соответствовать выбранной projection и checkpoint context/header; sparse/undefined/special numbers и distinct same-ID objects не объединяются.

Deadline проверяется при получении/обходе/валидации/commit и idle timer. JS не может прервать одну синхронную операцию; отдельные операции/метаданные ограничены бюджетами, проверки стоят внутри циклов. Вход — plain structured-clone data, не hostile same-realm Proxy с произвольными traps; эти методы не являются изоляцией произвольного JavaScript.

## Business checks и стоимость

FVG: borrowed snapshot validator использует прежние header/unique IDs/nonempty transition checks и дополнительно проверяет canonical identity, geometry/midpoint/minTicks, времена и terminal/depth lifecycle из принятых FVG contracts. OHLC заново не рассчитываются. Liquidity: тот же business replay, что LiquidityDeltaConsumer initial sync, но borrowed input без structuredClone полного payload. Процедура выделяет временные buckets/indexes/geometry wrappers для проверки ссылок/историй; они не публикуются и освобождаются после проверки. Время/память этой работы включены в benchmark. Сортировка известных confirmation buckets заменяет пустой обход всех processedBars, что предотвращает CPU-зависимость от фиктивно огромного metadata count.

Legacy Liquidity synchronize сохраняет detached clone и прежние проверки через общий helper; его публичный контракт не меняется. Остальные7 проекций сейчас получают строго structural validation, не самодельные торговые правила.

## OB и subsequent Delta registry references

`order-block-graph-v1` даёт graph-local preorder node IDs. Legacy OrderBlockDeltaSession использует собственный postorder WeakMap registry и registryFrom. **Эти числа не взаимозаменяемы**, совпадение market ID не является mapping object identity. После commit OB publication имеет `requires-legacy-resync`; у staging consumer нет applyDelta/registry decoder и continuity не считается готовой.

Поддержанный безопасный handoff сейчас: создать/синхронизировать отдельную legacy OB DeltaSession/consumer, проверить symbol/timeframe/version/tickSize/normalized parameters, processedBars/asOf и полный result/alias graph на согласованном checkpoint, затем начинать только её sequence/registryFrom. Если source успел измениться, сравнение и handoff прекращаются с resync. Этот handoff здесь **специфицирован, не автоматизирован**.

Будущий bridge потребует отдельной версии manifest: bootstrap engine/session/generation/context fingerprint + legacy session/generation/initial sequence/registryFrom + явная object-identity bijection bootstrap node↔legacy registry node, включая helper/array nodes. Manifest должен генерироваться на producer до снятия checkpoint guard, проверяться по cardinality/links/aliases и budget; нельзя выводить его из market IDs или вызывать старые numeric refs по догадке. Для distinct same-ID объектов mapping остаётся различным. Пока такого producer manifest/API нет, прямой Delta continuation запрещён по контракту.

## Cleanup и ограничения

Fault/cancel/timeout/stale checkpoint сбрасывают nodes, root, slots, hash/checkpoint stage и timer; опубликованный граф остаётся только как last-known. Dispose удаляет и его ссылку. Consumer не владеет producer/Worker: controller должен закрыть другой endpoint отдельно. GC-request не гарантирует немедленного снижения RSS. Freeze и payload ownership не уменьшают память самого математического engine.

[Benchmark JSONL](benchmark-bounded-staging.jsonl), запуск `bun scripts/benchmark-bounded-staging.ts`: независимые процессы raw, staging и old-staging500/5000 FVG/Liquidity ordinary/sticky/formation. Raw отдельно меряет sync/legacy consumer/public snapshot. Old-staging сначала коммитит полный old graph того же размера, затем держит его при втором bootstrap. Если initial-old отказан, соответствующий old+staging прогон честно пропускается. Verification создаёт old oracle отдельно, его пик не выдаётся за staging-only. Phase RSS/heap/lifetime maxRSS, sampled RSS5ms, validation/commit time, max chunk bytes, cleanup и refusals сохранены. Process512MiB/60s safety guard не повышает producer/consumer limits. Измерения Bun/Linux, не browser/phone RAM.

Mobile gate972МБ Liquidity/255МБ DR/285МБ OB, персональное mobile-first назначение pricesketch и приоритеты Classic Price Action/Profitunity сохранены. Production UI и Worker transport не изменены, мобильная сертификация отсутствует.

## Фактическая приёмка

24 isolated processes500/5000 завершены без process RSS/time guard.4 budget-refusals: Liquidity5000 sticky/formation в cold staging и initial-old режиме; старый полный bootstrap там не был получен, поэтому2 соответствующих old+staging drain имеют явный skip. Эти случаи не объявлены завершёнными sync.12 completed publication verification cases совпали с old Delta payload по полному графу/aliases.50k не запускались.

| Ordinary | Raw sync/apply/public мс | Cold staging apply мс (включает validation) | Final validation мс | Commit мс | Raw / cold / old+staging process peak MiB |
|---|---:|---:|---:|---:|---:|
| FVG500 |0.36 /1.95 /0.75|42.55|3.37|0.79|42.8 /60.5 /65.5|
| FVG5000 |2.37 /9.00 /6.12|295.62|13.59|3.07|57.4 /73.3 /80.8|
| Liquidity500 |5.33 /10.42 /7.67|128.43|14.61|1.20|53.0 /69.6 /83.5|
| Liquidity5000 |43.55 /75.87 /29.95|1142.22|77.94|7.88|135.0 /130.4 /167.3|

Process peaks включают отдельно маркированную verification-фазу с old oracle; их нельзя выдавать за exclusive consumer RAM. Для5000 sampled drain-staging / commit peaks: FVG cold71.4/70.2MiB, old80.8/79.2; Liquidity cold105.2/108.6, old130.7/137.7. Sample attribution по stdout-маркерам приблизительна, phase before/after RSS и lifetime high-water сохранены отдельно. Old-staging означает два последовательных полных bootstrap одинаковой истории: old graph удерживается при построении нового, не подменяется коротким префиксом. Нет статистически доказанного RAM-выигрыша, а отказанные прогоны в это сравнение не входят.

Общее время cold drain (producer + apply + bounded wire sizing)5000: FVG525.85мс, Liquidity2189.63мс. Время public чтения committed payload не содержит clone; повторное создание полного mutable snapshot является ответственностью внешнего caller. В raw серии public snapshot по старому API клонирует результат, потому сравниваются конкретные операции разных ownership contracts, не равные end-to-end transport тракты.

`bun test`: **416 pass,0 fail**,1695385 expect,62 файла. Production build, isolated smoke build, git diff --check успешны;291 относительная Markdown-ссылка без отсутствующих целей. All9 prefix/alias/immutability tests, независимые FVG/Liquidity reference/batch проверки, resealed fault matrix, schema/context/identity/budgets/accessor/deadline/cleanup checks выполнены. CI актуального PR HEAD проверяется отдельно после push.

## PR116 business hardening

Перед Liquidity replay bounded validator требует плотных pivots/zones/events и каждой geometries/activations/addedPivotIds collection: все индексы0..length−1 должны быть own elements. Sparse holes/продление length отвергаются до replay. Общий structural assembler по-прежнему сохраняет sparse arrays на уровне codec; business projections теперь требуют плотные collections; legacy consumer API не менялся.

FVG проверяет touched depth0, partial строго между0 и1, filled depth1; все три требуют overlap и исключают gap. Для invalidated допустим overlap либо gap, но не оба и не отсутствие обоих. Обоснование: у core gap означает весь bar за дальней границей, что даёт invalidated, а не filled. Новый transition обязан менять state либо увеличивать depth: совпадение обоих не публикуется FvgCore и отвергается validator. Правила расчёта core не менялись.

Добавлены resealed regressions: правильные hash/totals с holes во всех указанных Liquidity collections, неверными FVG depth/flags и повторным неизменным transition. На каждом отказе сохранены immutable lastKnown, stagingNodes0 и отсутствие timer. Адресные повторные500-свечные измерения — отдельный benchmark-bounded-staging-business-hardening.jsonl; прежний JSONL не переписывался.

Приёмка hardening:417 tests pass,0 fail; production build, isolated smoke build и git diff --check успешны.12 адресных benchmark processes500 завершены без ошибок/отказов,8 полных verification сравнений; результаты не экстраполируются на5000/телефон. Legacy API, math core, structural sparse support и прежние budgets не менялись.
