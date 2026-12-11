# 11.4.1 — Memory & Initial Sync Audit

Объект исследования: main `99a5dbee73e836f4bf9db8d2c2150fcdc5b4bfa4`, девять incremental engines, Delta API v1, Worker Protocol v1 и Compact History v1. Это аудит хранения/передачи принятой модели, не повторная проверка торговых определений. Production-модули, математика, API, UI и защитные лимиты не изменены.

## Метод и воспроизведение

```sh
bun scripts/benchmark-memory.ts > benchmark-memory.jsonl
MEMORY_SIZES=50000 bun scripts/benchmark-memory.ts > memory-50k.jsonl
# Дополнительная ordinary500 lifecycle-серия (включая5 create/dispose):
MEMORY_SCENARIOS=ordinary MEMORY_SIZES=500 MEMORY_MODES=lifecycle bun scripts/benchmark-memory.ts
# Малый адресный повтор:
MEMORY_ADAPTERS=order-block MEMORY_SCENARIOS=formation MEMORY_SIZES=5000 MEMORY_MODES=compact bun scripts/benchmark-memory.ts
bun test tests/memory-audit.test.ts
```

[Фактический JSONL](benchmark-memory.jsonl) хранит baseline, input, engine-init, initial-sync, inventory, transport, consumer-apply, public-snapshot, append1/10, delta extraction/transport/apply, resync/reset и cleanup. Для каждого adapter/size/scenario/mode запускается отдельный Bun-процесс; `raw`, `compact`, `lifecycle` не делят графы между процессами. `initial-sync` означает `openDeltaSession().synchronize()`, отдельно от consumer apply. Сессия открывается после init; стоимость init не содержит публикацию начальной истории. Append включает запись bounded journal. Старые результаты в benchmark не коллекционируются.

Для фаз записаны RSS, heapTotal/heapUsed, external/arrayBuffers до/после, elapsed и process-lifetime high-water RSS. Родитель независимо опрашивает `/proc/PID/status` каждые 5 мс; `sampledPhasePeaks` в итоговой строке процесса — best-effort атрибуция по stdout-маркерам, а не точный внутрисвечный пик. Быстрые фазы могут не попасть в семпл; stdout scheduling может сместить границу. Lifetime maxRSS не обнуляется между фазами. Отсчёты фаз накопительные: их нельзя складывать как память отдельных объектов. GC запрашивается в steady-state, циклах и после cleanup; возврат RSS к baseline не гарантируется. Retained после cleanup — состояние процесса, не доказанный размер утечки/движка.

Защитный бюджет измерительного процесса: sampled RSS 768 MiB, timeout 60 секунд. Родитель останавливает нарушителя; короткий выброс между семплами возможен. Это дополнительный бюджет benchmark, он не меняет Worker limits. Прогоны 50k разрешены только raw ordinary Displacement/Pivots; все остальные комбинации публикуют явные skips. Замеры одиночные облачные, не статистика смартфона. Короткие 50k проверки запускались отдельными процессами во время основной серии; времена могут испытывать влияние общей нагрузки машины.

Транспорт в этом аудите — реальный `structuredClone` в Bun и simulated client/dispatcher в одном процессе. Это не браузерный Worker RSS, не отдельная память main/Worker и не измерение iOS/Safari. В этом подэтапе браузерные timing-замеры не выполнялись. [Прежние smoke](worker-protocol.md) остаются отдельным свидетельством работоспособности транспорта, не памяти.

## Владение и копирование

| Участок | Владелец и срок | Копии / дополнительные ссылки |
|---|---|---|
| Input → incremental engine | Wrapper хранит все принятые бары до reset/освобождения engine | Все9 wrappers копируют каждый бар через `{...bar}`; `updateSnapshot` проверяет старую историю и снова копирует полный массив. Append копирует только новые бары |
| Engine → cores | Полная история результата сохраняется намеренно | PivotConfirmationCore хранит массив ссылок на бары и arrivals для каждого stream. OB streams держат Structure/Displacement/FVG/Liquidity histories; OB core — ещё bars/arrivals и evidence. Это ссылки плюс контейнеры, не обязательно отдельные OHLC-объекты |
| Core → journal | Один активный producer session, пока потребитель читает | Callback отделяет новые данные через clone/ID encoding. Журнал bounded по весу операций, не RSS/байтам. Переполнение очищает unread changes и требует resync |
| Journal → initial snapshot | Snapshot callback вызывается заново при sync/resync | FVG копирует зоны/transitions; IFVG/BPR/Displacement/Pivots/DR копируют граф. Structure/Liquidity строят reference payload из registries; OB кодирует полный граф в registry |
| Snapshot → transport | Оригинал ответа может сосуществовать с клоном получателя | В browser `postMessage` structured clone; client перед отправкой дополнительно клонирует command. Сама передача не использует JSON. В аудите отдельно измерен clone payload |
| Transport → consumer | Consumer владеет отделённым графом и ID indexes | Preflight строит clone/staging maps до commit. Для Structure/Liquidity ссылки восстанавливаются из registries. OB decode создаёт registry nodes + ID indexes. Map entries ссылаются на общие объекты, а не клонируют каждый объект |
| Consumer → public snapshot | Публичный вызывающий код владеет полной immutable-копией | Каждый `snapshot()` материализует новый полный граф, сохраняя внутренние aliases. Удержание прежних snapshots вызывающим кодом линейно увеличивает память; append их не обновляет |

### Различия девяти адаптеров

| Adapter | Существенно удерживаемые данные / initial sync |
|---|---|
| FVG | Терминальные зоны/transitions остаются в истории; очереди содержат активные фронты; engine snapshot — map зон и transitions, consumer snapshot — structuredClone |
| IFVG | Исходные FVG, включая filled, независимые observers, candidates, зоны и histories. Отдельные индексы depth/close/contact; прекращение наблюдения не удаляет опубликованную историю |
| BPR | Родительские FVG, все допустимые пары/зоны и события. zone.history и result.events разделяют объекты; neutral контакты/expiry хранят runtime indexes |
| Displacement | Полные ATR points и impulses плюс scalar ATR state; seed/previous baseline сохранены. Delta offsets не устраняют хранение полного результата |
| Pivots | Confirmed history + изменяемый preliminary tail, arrivals; дополнительные options у pivot. Snapshot строит объединённый массив, затем clone |
| Structure | states/events, activation levels, consumed IDs и private knownPivots/knownLevels для late sync. Они удерживают уровни даже после исчезновения из последнего state |
| Liquidity | Single/group zones, immutable geometry versions, addedPivots aliases, activations и history/events. Separate knownPivots, interval indexes, contacts/timers; полные истории не удаляются |
| Dealing Range | Confirmed pivots, версии range, Fibonacci/OTE, observations/exclusions и history/events. Смена активного диапазона не освобождает опубликованные версии |
| Order Blocks | Несколько dependency streams + source/evidence graph, candidates/OB/breakers и histories. Producer encoder использует WeakMap object→numeric ID; consumer registry — strong Map всех переданных nodes. Resync заменяет registry, append расширяет его |

PriceQueue удаляет элементы при `pop`, LiquidityIndex при `delete` убирает Map entry и AVL node; завершённая история независимо остаётся в result. Наличие завершённых объектов в результате не классифицируется как утечка. Отложенные таймеры и индексы следует учитывать отдельно от output. Здесь не выполнялись heap dominator snapshots; точный размер каждого скрытого индекса не установлен.

## Подтверждённые риски и сроки жизни

1. **M1, высокий, initial-sync peak:** `dispatcher` вызывает synchronize целиком и только затем `checkPayload`. Payload budget ограничивает публикацию, но не предотвращает предшествующее выделение полного snapshot/registry. `client.request` клонирует command перед проверкой history/packet limits. Это подтверждено порядком кода; изменение отложено. Исторические initial JSON 972 МБ Liquidity, 255 МБ DR и 285 МБ OB остаются regression targets; текущий аудит не пытался материализовать их целиком.
2. **M2, высокий, одновременное владение:** engine history, синхронизационный payload, transport clone, consumer graph, staging indexes и public snapshot могут сосуществовать. Compact добавляет nodes/entries/tokens и dictionary. Нельзя считать уменьшение JSON уменьшением RAM или пика математического расчёта.
3. **M3, средний, закрытый session handle:** `createDeltaJournal.close()` очищает changes и запрещает чтение, но session methods по-прежнему удерживают замыкания snapshot/metadata. Сохранённый внешним кодом закрытый handle может сохранять достижимость engine. Dispatcher `dispose` обнуляет engine, но оставляет закрытый session в closure; освобождение всего dispatcher/Worker необходимо. Client dispose вызывает terminate; tests проверяют consumer/timer/listener cleanup. Исправление API в этом PR не выполняется.
4. **M4, низкий/накопительный, anti-replay metadata:** DeltaContinuity.retired хранит UUID прошлых sessions без лимита до уничтожения consumer. Повторный resync той же session не увеличивает Set, смена session увеличивает на1. Client.sessions аналогично хранит свежие sessions до terminate; fresh reset создаёт новый consumer, а client Set растёт. Пять циклов подтверждены тестами/JSONL. Это рост метаданных, не удержание всех прежних result graphs.
5. **M5, средний, OB registry:** consumer registry сильно удерживает все nodes в текущем поколении, в том числе helper/evidence arrays. Encoder WeakMap не является отдельным strong владельцем ключей; registry consumer является. Resync/rebuild заменяет registry, тесты проверяют одинаковый размер при повторной синхронизации идентичного input. Бесконечный append не имеет общего memory cap; weighted journal этого не решает.
6. **M6, средний, ID/context:** `identity()` встраивает JSON параметров в длинные составные ID. Один и тот же ID повторяется в links; разные ID часто имеют общий длинный prefix. Compact v1 intern-ит только полные строки в заданных ID fields/idArrays, не общий prefix. Строки в JavaScript могут разделять внутреннее хранилище; сумма UTF-8 не измеряет такое разделение.
7. **M7, ограничение измерений:** peak RSS процесса включает runtime, OHLC, modules, snapshots, GC и временные обходы inventory/equality. Нельзя выдавать его за exclusive retained size одного вычислителя. Parent sampled peak не видит все краткие выделения; GC и освобождение OS-pages зависят от allocator/runtime.

## Raw Delta и Compact History v1

Сравнивается **один и тот же initial Delta envelope**, а не произвольный сокращённый результат. Raw bytes считаются обходом JSON-правил с cap32 MiB, без общего JSON/string buffer. `exact:false` означает превышенный нижний предел, не полный размер. Рекурсия ограничена фактической глубиной обычных data graphs; циклический JSON отклоняется. Aliases в JSON повторяются, undefined теряется, специальные числа нормализуются; raw byte count не является lossless wire-форматом. Штатный Worker transport остаётся structured clone.

Compact run отдельно измеряет pack → structuredClone(compact) → restore, затем проверяет полный граф исходного envelope и restored. `assertGraphEqual` проверяет биекцию объектов, порядок массивов, собственные undefined/отсутствующие поля, special numbers через Object.is и cycles; порядок ключей plain object не является семантикой. Затем штатный consumer восстанавливает result и проверяется против engine snapshot. Для специальных чисел/дыр sparse arrays есть отдельный искусственный тест: обычные production input запрещают NaN/Infinity. Pack/restore не встроены в Worker API.

`graphInventory` считает уникальные object/array nodes, alias edges, string occurrences/UTF-8 и ID fields (`id`, `*Id`, `*Ids`), не подменяя произвольный текст ID. Compact summary содержит ids/nodes и суммарные UTF-8 словаря. Это наблюдаемый объём данных, не размер JS string headers/ropes/Map buckets.

Raw/compact процессы имеют независимые baseline. Компактный путь в фазе проверки **намеренно** удерживает original+compact+wire+restored, иначе нельзя доказать round-trip. Поэтому его process peak не является доказательством эффективности будущего транспорта. Стоимость graph-equality и inventory вынесена из таймеров pack/restore/apply; процессный high water их всё равно включает.

## План 11.4.2–11.4.5 — решения, ещё не реализация

| Подэтап | Предлагаемый контракт и критерий допуска |
|---|---|
| 11.4.2 — bounded initial-sync producer | Зафиксировать frozen checkpoint `(contextKey, engineId, sessionId, generation, sequence, processedBars, asOf)`; отдельно snapshot schema/version. Итерировать graph/registries ограниченными chunk без предварительной полной копии. Limits per-chunk: nodes, edges, UTF-8 strings, estimated bytes и максимум единичного объекта/строки; total limits: nodes/edges/bytes/chunks/time и in-flight=1. Один большой объект нельзя обойти повышением лимита |
| 11.4.3 — staging consumer / atomic publication | До finish только изолированная staging generation. Индексы/checksum/offsets, уникальные chunk sequence, parents/forward references с bounded unresolved registry, alias bijection. Commit только после total counts/hash и полной проверки links/lifecycle; до commit ready snapshot не публикуется. Старую ready generation либо явно last-known, либо недоступна; политику описать заранее. Учесть пик old+staging |
| 11.4.4 — Worker continuity / failure cleanup | ACK/credit на chunk, requestId+epoch+generation, timeout/cancel/reset/dispose, проверка duplicate/missing/reordered/stale chunks. Live deltas после checkpoint держать в bounded journal и выпускать после atomic commit; overflow отменяет bootstrap с явным resync. Не смешивать chunks разных контекстов. При отказе удалить staging, dictionaries, registries, pending refs/listeners/timers; не держать безлимитные retired UUID, предусмотреть rotation lifetime без ослабления anti-replay |
| 11.4.5 — mobile acceptance | Изолировать actual browser Worker/main-thread memory и peak old+new sync, проверить repeated sessions, GC-independent budgets, low-memory cancellation, heartbeat/jank на телефоне владельца. Сопоставить raw/compact/chunked с exact graph equality. Включить прежние 972/255/285МБ cases и явные отказ/skip при бюджете. Данные не обрезать молча, UI-ready не объявлять до измерений |

Предлагаемые численные chunk/total пределы должны быть выбраны после прототипа и реальных мобильных замеров, а не из облачного RSS. Текущие adapter history/packet/payload budgets сохраняются. Compact dictionary refs локальны одному bootstrap generation, не заменяют market IDs; initial hash должен учитывать undefined, special numbers и aliases, JSON.stringify(result) для этого недостаточен.

Персональное mobile-first назначение pricesketch, приоритет графика/ручной разметки после11.5 и независимые приоритеты Classic Price Action/Profitunity сохранены. На телефоне сейчас нечего включать: production UI не менялся. Реальные мобильные memory/latency проверки остаются обязательными.

## Фактические результаты

Основная серия500/5000: **102 процесса, 98 завершены, 4 остановлены RSS-guard**. Дополнительно2 raw процесса50k и18 ordinary500 lifecycle-процессов завершены (отдельные серии phase timing и repeated dispose): всего122 запуска,118 завершены. Из51 запрошенных50k combinations49 явно пропущены до запуска. Worker-budget refusal внутри lifecycle — отдельный ожидаемый skip, а не успешный initial sync: на5000 IFVG/Structure превышают payload characters; BPR/Liquidity/DR/OB превышают history. На500 BPR formation и Liquidity sticky тоже превышают characters. Для каждого такого отказа срабатывает finally terminate; лимиты не повышались.

### Ordinary: baseline, фазы и общий пик

Все значения MiB RSS, одна выборка. Колонки engine/sync/apply/public показывают **накопительный RSS после фазы** на5000, не exclusive allocation. Пик включает пять циклов и проверки графа. `raw500`, `raw5000`, `compact5000` — sampled process peaks, а не точный пик операции pack.

| Adapter | Raw500 peak | Baseline5000 | Engine | Sync | Apply | Public | Raw5000 peak | Compact5000 peak | Cleanup raw5000 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| FVG |47.8|32.2|51.1|52.7|67.8|69.8|85.7|92.6|53.1|
| IFVG |69.4|32.6|66.9|103.7|156.4|158.1|225.2|273.5|59.0|
| BPR |61.1|32.2|59.5|70.2|106.2|112.7|112.8|155.7|55.1|
| ATR/Displacement |49.0|32.1|46.0|52.5|69.0|71.1|86.3|95.9|50.6|
| Pivots |51.1|32.4|43.9|51.5|73.0|77.9|91.2|107.2|47.7|
| Structure |68.9|32.1|59.2|98.5|150.4|164.1|232.7|270.1|48.9|
| Liquidity |81.1|32.5|59.6|96.7|166.4|177.2|192.1|214.4|87.8|
| Dealing Range |79.8|32.2|57.4|90.4|180.5|200.4|224.8|289.8|51.6|
| Order Blocks |107.2|32.8|102.7|190.2|343.8|406.4|420.5|631.4|60.2|

Высокий cleanup RSS относительно baseline не доказывает удержание всех прежних графов. Например, heap metrics и external могут снизиться, а allocator RSS остаться высоким. В исходных строках сохранены оба набора значений и lifetime maxRSS.

### Ordinary5000: времена в мс и bytes initial envelope

| Adapter | Init | Sync | Apply | Public | Append1 /10 | Raw bytes | Compact bytes | Pack / restore мс |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| FVG |13.01|2.52|8.82|7.94|0.50 /0.19|1285927|1634054|11.91 /47.95|
| IFVG |72.92|78.93|51.28|39.34|0.84 /0.50|15019416|10996903|51.42 /72.62|
| BPR |30.86|16.06|29.79|12.08|0.58 /0.39|8057216|3374384|17.68 /26.92|
| ATR/Displacement |6.56|7.59|11.97|5.28|0.29 /0.08|1346811|1710058|13.41 /14.43|
| Pivots |5.77|9.65|18.26|8.59|0.70 /0.27|1657082|2043901|12.76 /16.85|
| Structure |22.21|47.98|83.42|49.79|0.46 /0.63|17160328|16957206|41.21 /50.72|
| Liquidity |27.19|38.04|67.58|32.25|0.34 /0.67|19599439|9808159|32.30 /34.62|
| Dealing Range |22.37|108.74|221.06|53.55|0.53 /0.69|16324755|12098165|47.76 /89.10|
| Order Blocks |195.29|195.36|281.21|86.34|0.40 /2.45|28368809|>33554432 (cap)|121.63 /79.44|

Compact увеличивает payload FVG/Displacement/Pivots и уже закодированного OB registry; для Structure выигрыш мал. Поэтому **не выбирать Compact v1 обязательным универсальным кодеком**. Выбирать форму по adapter и бюджету, отдельно проверяя память. Размер IDs не следует уменьшать изменением identity().

### Проверка нагрузки и ресурсные остановки

На5000: IFVG sticky создал1669 FVG,1668 candidates и1668 IFVG; BPR formation —1757 источников,4655 BPR и32064 events; Liquidity sticky —5832 zones и47452 events; Liquidity formation —4998 zones/12495 events; OB sticky —426 candidates,142 zones и10437 events; OB formation —4280 candidates,0 zones. BPR sticky даёт0 BPR и явно является negative control, а не стрессом активных BPR. Реальная BPR contact/formation нагрузка дана сценарием many-bpr с повторными контактами внутри каждого цикла. Малые тесты дополнительно проверяют непустоту объявленных коллекций. Эти counts не являются числом одновременно живых зон.

Остановлены при sampled RSS около768–769 MiB: OB formation5000 compact; Liquidity sticky5000 raw и compact; BPR formation5000 compact. У всех сохранены выполненные фазы до SIGKILL и resource annotations. В частности, round-trip compact envelope завершился, но это **не означает** успешное завершение subsequent consumer/cycles. Не выполненные фазы не экстраполированы.

На50k ordinary Displacement sampled process peak261.6 MiB, Pivots310.8 MiB; оба завершили initial/apply/append/equality и пять циклов. Остальные50k пропущены из-за ограниченного безопасного audit-бюджета, не объявлены прошедшими.

### Причинность, aliases и cleanup

34/34 compact envelope graph-round-trip завершены. Initial consumer-result equality подтверждена в36 raw cases (включая2×50k) и31 compact cases; ещё3 compact cases остановлены до этой проверки. Append1/10 дали72 raw и62 compact полных graph-equality проверок. Проверки snapshot/batch/reference прежних математических модулей не подменяются этими транспортными проверками; полная прежняя suite запускается отдельно.

Сохранены own undefined, special numbers и aliases в отдельном тесте; каждый adapter имеет тест полного компактного envelope и восстановленного consumer result. Repeated resync не увеличивает retired sessions, reset увеличивает direct consumer metadata на1; OB registry size на одинаковом input после resync/reset стабилен. Пять циклов намеренно не считаются доказательством отсутствия накопления за месяцы использования.

В дополнительной ordinary500 simulated серии всех9 adapters dispose занял0.229–0.349мс; после него consumer/pending отсутствуют, sessions=0, listeners=0, port dispatcher освобождён. Это проверка JS ownership тестового транспорта, не гарантия немедленного возврата browser Worker RSS операционной системе. Полный reset/resync elapsed, baseline/retained heap/RSS и per-phase samples находятся в JSONL.

Отдельный повтор всех9 ordinary500 добавил45 create/init/dispose циклов в тех же процессах без хранения прежних clients. После каждого dispose проверены освобождение consumer/pending/session Set/listeners/dispatcher и идемпотентный terminate; before/after GC-request memory сохранена как repeated-dispose-retained. Это ограниченная серия, не длительный soak test.

## Приёмка

`bun test`: **376 pass,0 fail**,1691807 expect,59 файлов. `bun run build`, isolated smoke build (`bun x vite build --config tests/worker-smoke/vite.config.ts`) и `git diff --check` успешны. Проверены274 относительные Markdown-ссылки базы, отсутствующих целей нет. Production Worker asset hash остался `fvg.worker-DKvdnp7J.js`; изменены только audit scripts/tests/docs. CI актуального PR HEAD проверяется отдельно после push.
