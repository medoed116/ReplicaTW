# 11.4.5 — Итоговая техническая приёмка

База `ed2506c6e673bed203457fe5996c00dbac57381a`. Один заключительный PR, без слияния. Торговые формулы, IDs, legacy Worker/Delta API, настройки и разметка сохранены. Персональное mobile-first назначение pricesketch и приоритеты Classic Price Action/Profitunity не менялись.

## Исправления и контракт

1. `preflightInputLimits()` проверяет **исходную** длину history/packet до `structuredClone` в legacy и bounded clients. Oversized array не обходится и не копируется. Последующая нормализация/валидация по-прежнему предшествует изменению epoch/sequence/state. Server cumulative history limits сохраняются. Тест с getter в oversized массиве доказывает отсутствие чтения элементов и postMessage при отказе.
2. Bounded client сохраняет монотонный watermark `processedBars/asOf` **последнего принятого consumer Delta**, включая пустой advance. Resync сравнивается с ним, а не только с initial checkpoint. Fault/cancel сохраняют малый watermark для recovery; terminate его освобождает. Только явный успешный init/reset разрешает начать новую историю. Новый checkpoint отклоняется до pull, если любой clock ниже принятого.
3. Bounded producer использует меньшую рабочую порцию64nodes/256edges/32KiB UTF8/64KiB estimated. Это tuning ниже прежних максимумов, не повышение budgets. Глобальные total/chunks/depth/time/scalar/array limits прежние.
4. Live handoff повторно использует consumer/maps/replay, уже построенные во время независимой staging business validation. Повторного полного replay при adoption нет. Все дополнительные geometry/lifecycle/alias/chronology проверки выполняются до передачи. Default immutable `commit()` и standalone validators сохраняются. Prepared consumer очищается при failure/cancel/timeout/commit; callback не получает его до complete validation. Source journal/OB object-identity bridge и фазы математики прежние.

Это сокращает дублирующую работу и размер типичного main-thread шага. Финальный reachable/business validation и некоторые registry/replay операции всё ещё синхронны; ограниченные длинные задачи не устранены полностью. Гарантировать latency смартфона по облачному Chromium нельзя.

## Матрица приёмки

| Проверка | Фактически выполнено |
| --- | --- |
| Все9 correctness | Prefix/batch/reference, mirrors, numerical regressions и alias bijection в полном test suite |
| Continuity | Last accepted Delta watermark, stale generations, duplicate/reordered/missing responses, bootstrap→live, OB registry bridge |
| Repeated sessions | Reset/resync, bounded metadata, mutation isolation, lifecycle cleanup из прежних Worker тестов плюс новые regressions |
| Atomic refusal | Oversized input до clone, invalid reset без изменения ready state, stale resync до staging allocation, prepared handoff failure cleanup |
| Cancellation | cancel/reset/terminate/timeout/error/messageerror; диагностическая страница удаляет Worker при остановке/pagehide |
| Legacy compatibility | Прежние raw clients, Delta consumers, batch/reference тесты проходят; math/identity/settings/drawings не менялись |
| Build | bun test:469 pass,0 fail плюс адресный guard test, финальный полный CI обязателен; bun run build; isolated smoke build; git diff --check; внутренние ссылки |
| Телефон | Физический телефон **не измерен**, мобильная готовность не заявляется |

`tests/worker-final.test.ts` проверяет все9 raw/bounded pre-clone отказы без чтения элементов, rollback после live append/advance и после fault, один replay на bootstrap/resync. Существующие эталоны не изменялись. Проверки единичных публикаций не заменяют длительный device soak test.

## Chromium: raw / Compact History v1 / bounded

[Полный JSONL](benchmark-worker-final.jsonl), script `scripts/benchmark-worker-final.cjs`, реальный Chromium156 module Worker с base `/pricesketch/`. Каждый case в отдельном browser process tree. Sizes500/5000/50000, все9, три режима:81 case.29 успешных полных equality/alias round-trip,11 budget refusals,41 resource skip,0 correctness errors.

Из41 skips39 обусловлены прежними history limits (включая все50000 до генерации OHLC/Worker); ещё2 — conservative768MiB aggregate Chromium RSS guard (bounded IFVG/Structure5000). Это **не** пройденные проверки. Refusals/guards не переименованы в успешный resync и история не усекалась.

Raw/bounded успешны для всех9 на500 и FVG/Displacement/Pivots на5000. Compact успешен для5 адаптеров на500; остальные4 отказали по неизменённому nested payload budget. [Адресный compact65](benchmark-final-compact-safe.jsonl) проверяет Structure/Liquidity/Dealing Range/OB в допустимом меньшем объёме. Compact — только измерительный adapter в isolated harness, production transport/API не расширялись. Он сначала строит raw snapshot и затем pack; уменьшение wire JSON не означает меньшей RAM или меньшей пиковой памяти.

Heartbeat max на500 (ms, одиночные облачные наблюдения):

| Adapter | raw | compact | bounded |
| --- | ---: | ---: | ---: |
| FVG | 56.6 | 74.9 | 53.6 |
| IFVG | 42.5 | 52.5 | 47.9 |
| BPR | 57.8 | 86.4 | 58.5 |
| Displacement | 35.0 | 60.9 | 44.5 |
| Pivots | 34.9 | 79.0 | 72.9 |
| Structure | 88.4 | refusal | 48.1 |
| Liquidity | 49.6 | refusal | 57.0 |
| Dealing Range | 60.5 | refusal | 57.2 |
| Order Blocks | 68.4 | refusal | 31.4 |

Успешный bounded max всего прогона109.9ms; у raw100.6ms, compact86.4ms при существенно меньшем числе допустимых случаев. Это **не доказательство универсального выигрыша** и не сравнение одинакового мобильного hardware. Есть облачная вариативность; это не медианы. Сокращение повторного replay подтверждено отдельным spy test, но render/validation/GC/structured clone по-прежнему могут давать длинные задачи.

RTT/consumer apply, source compact encode/main restore, wire counters и heap before/after записаны раздельно по phases init,append1,append10,resync-old-plus-new,dispose. Heartbeat относится только к request/settle, snapshot/batch verification вынесена за него. Wire JSON bytes считаются без общего JSON буфера с8MiB cap; `wireExact:false` означает lower bound. Это source response JSON size, **не** реальные structured-clone bytes и не весь двунаправленный трафик. Source byte-count instrumentation включена в RTT, её время указано отдельно.

## Память и ограничения измерений

Host sample50ms измеряет aggregate RSS всего изолированного Chromium process tree, включая browser/GPU/network/renderer/Worker и baseline около500MiB. Это не RAM одного вычислителя и не точный peak. Максимальный sampled RSS успешного case759.4MiB, в том числе наблюдался resync-old-plus-new. Phase привязка через polling приблизительна и может запаздывать при main-thread blocking. Renderer JS heap не включает Worker heap. Verification отдельно может держать дополнительные expected/snapshot graphs; sampled process peak необходимо читать вместе с phase, а не приписывать consumer.

[Изолированный Bun memory JSONL](benchmark-final-memory.jsonl), прежний воспроизводимый `scripts/benchmark-worker-bounded.ts`:26 процессов, все завершены,11 budget refusals,0 internal errors. Ordinary/sticky,500/5000, init/append/snapshot/verification/resync/reset/dispose/cleanup. Sampled peak130.2MiB относится к **обоим simulated transport endpoints** и всем input/engine/staging/consumer allocations, не к браузерному Worker. GC request не гарантирует уменьшение RSS; короткий прогон не доказывает отсутствие долгосрочного накопления.

Прежний mobile gate Liquidity972МБ/DR255МБ/OB285МБ legacy initial JSON на50k остаётся ограничением, не целевым разрешённым payload. Лимиты ради результатов не повышались. Большие production histories и длительное использование на телефоне не сертифицированы.

## Мобильная диагностика по запросу

Сборка добавляет отдельную страницу `/pricesketch/diagnostics/`. Главный график и его settings/drawings не меняются. На странице нет автоматического запуска, котировочных запросов, доступа к аккаунтам, localStorage или IndexedDB. Модуль runner загружается по кнопке, использует только синтетические OHLC и прежние budgets. По умолчанию65 свечей, доступен только дополнительный выбор500;5000/50000 оставлены изолированному harness, а не телефону. Большие варианты в harness требуют явного выбора; отказ честно попадает в report. Можно остановить тест и скопировать локальный JSON. Copy не отправляет данные на сервер; при недоступном clipboard текст выделяется для системного копирования.

Отчёт включает user-agent/viewport/timing и не подтверждает физическое устройство автоматически. Никакие trading rules не выводятся из результатов. `physicalPhoneConfirmed:false` означает отсутствие независимого подтверждения device, а не определение модели браузером.

[Chromium mobile-width check](mobile-diagnostics-check.jsonl) и [финальный safe-size check](mobile-diagnostics-check-safe.jsonl), `scripts/check-mobile-diagnostics.cjs`:390×844, on-demand/no initial Worker, все9, cancel, clipboard, cleanup и неизменность localStorage sentinel. Это emulation viewport на Linux, **не** измерение телефона. На реальном телефоне владелец должен открыть страницу после публикации, выполнить65 и500, остановить один прогон, скопировать report и проверить отзывчивость/возврат к графику. До этих замеров мобильный gate не считается пройденным.

## Воспроизведение

```sh
bun test
bun run build
bun x vite build --config tests/worker-smoke/vite.config.ts
# Preview isolated harness; выбрать свободный порт.
bun x vite preview --config tests/worker-smoke/vite.config.ts --host 127.0.0.1 --port 4209 --strictPort
PLAYWRIGHT_CORE_PATH=/path/to/playwright-core node scripts/benchmark-worker-final.cjs
bun scripts/benchmark-worker-bounded.ts
# Для мобильной страницы использовать production preview на отдельном свободном порту.
bun x vite preview --host 127.0.0.1 --port 4210 --strictPort
PLAYWRIGHT_CORE_PATH=/path/to/playwright-core node scripts/check-mobile-diagnostics.cjs
```

Playwright/Chromium — внешние инструменты окружения, новых project dependencies нет. JSONL сохранять в новый файл при повторе. CI актуального PR HEAD обязателен; физический телефон, длительный soak и точная Worker RAM остаются непроверенными. Это ограничения итоговой приёмки, а не новые подэтапы или разрешение на автоматическое слияние.
