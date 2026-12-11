# Incremental IFVG — подэтап11.2.2

Спецификация до реализации: один createIfvgCore для batch и incremental; прежние predicates, ID, порядок обработки, source observers после filled, pending/live, ценовые фронты/контакты, timers/depth/history сохраняются. inverseFairValueGaps API и referenceIfvg не меняют семантики. Общее ядро получает один текущий бар/предыдущий close/availableAt и массив исходных FVG, без полного сканирования источников на каждом баре.

IncrementalIfvgEngine(input,options?) использует FvgCore.push для каждой новой известной закрытой свечи, затем IFVG core.push. Обновления самих source FVG не являются IFVG-событиями: регистрация новых source observers остаётся В КОНЦЕ IFVG-шага, после старых observers/live/pending. Поэтому новый FVG не инвертируется на собственном баре. Ранее filled FVG остаётся независимым наблюдателем.

Операции аналогичны [Incremental FVG](incremental-fvg.md): append(newBars,asOf) валидирует только K новых строк и последнюю границу; advance(asOf) монотонно открывает closedPrefix; updateOpen(index,bar,asOf) меняет только необработанный открытый бар с проверкой соседей. updateSnapshot(input) — явно O(N) полная валидация/сравнение processed history, замена pending-tail. Revisions/context/backward-asOf требуют явного reset(input,options?). Reset без options сохраняет текущие параметры, reset(input,{}) возвращает defaults/отключает displacement; версия источника при ревизии должна быть обновлена вызывающим кодом.

snapshot() отдельно делает полный structuredClone результата, включая sourceFvgs и историю/параметры. Прежние опубликованные snapshots не мутируют, общие ссылки внутри снимка сохраняются. append не вызывает materialization и не возвращает полный результат. Нет fairValueGaps/inverseFairValueGaps/snapshot всей истории на fast append без displacement. Raw bars сохраняются для безопасного snapshot-update/rebuild, история растёт; постоянная память не обещается.

Displacement пока явно batch-displacement-fallback: при обновлениях вызывается существующий inverseFairValueGaps с проверенными FVG/displacement/ATR. Это не инкрементальная оптимизация фильтра. Core математика всё равно единая. Время полного snapshot и fallback нельзя выдавать за fast append. Сложность append зависит от новых баров, реально затронутых индексов и pending; большие сроки/реальные повторные контакты могут оставаться дорогими.

Вне этапа: incremental BPR/OB/Liquidity, UI, Workers, persistent cache. Источники времени и валидация — существующие SmcInput/closedPrefix cumulative availableAt; cutoff/revision правила предыдущего подэтапа сохраняются. Новых внешних методик/формул не добавлено.

## Проверка

Каждый исторический prefix lifecycle/мирроров/expiry/invalidation/re-entry сравнивается полными объектами с batch и независимым referenceIfvg (эталон не менялся). Проверены инверсия после source filled, отдельный последующий ретест, full и повторный контакт, source/candidate/zone сроки, breakTicks/beyond, narrow zone и1.5epsilon→0.75epsilon, tiny/large/negative цены. Реальные OHLC ordinary/mass-inversion/constant-contact проверены по каждому префиксу небольшого ряда; ранее опубликованные snapshots повторно сравниваются с сохранённым JSON.

Отдельные тесты: open→close, пакет append, задержки/одинаковый availableAt, advance, повторные updateSnapshot, контекст/tickSize/параметры/reset, ревизии обработанной истории, защита от caller mutations, displacement period1/3 и отключение reset({}). Все прежние IFVG/SMC тесты также запускаются. Рефакторинг переносит одну математику в общее ядро; совпадение двух API само по себе не независимо, поэтому reference-проверки сохранены.

## Малые воспроизводимые замеры

`bun scripts/benchmark-incremental-ifvg.ts`; Bun1.4.5, один облачный прогон каждого сценария/размера, без displacement и изолированной RAM. Таймеры core append, полного snapshot и batch раздельные. Полный результат каждого добавления сравнён с batch. [Фактический JSONL](benchmark-incremental-ifvg.jsonl):

| Сценарий | База | Init мс | Append1 | Snapshot1 | Batch1 | Append10 | Snapshot10 | Batch10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ordinary | 500 | 8.62 | 0.16 | 3.70 | 4.44 | 3.01 | 3.05 | 4.01 |
| ordinary | 5000 | 49.92 | 0.06 | 54.48 | 35.91 | 0.20 | 112.95 | 49.52 |
| ordinary | 50000 | 427.51 | 1.53 | 1262.58 | 312.14 | 0.17 | 495.64 | 398.99 |
| constant-contact | 500 | 2.75 | 0.01 | 4.66 | 2.37 | 0.04 | 3.04 | 2.51 |
| constant-contact | 5000 | 28.63 | 0.02 | 47.65 | 23.75 | 0.07 | 37.77 | 22.98 |
| constant-contact | 50000 | 347.50 | 0.08 | 590.19 | 428.52 | 0.11 | 616.45 | 422.44 |
| many-bpr | 5000 | 559.24 | 0.03 | 79.18 | 497.11 | 0.11 | 35.59 | 509.30 |

Constant-contact нагрузка проверяется по реальному числу зон (>30% числа свечей); на50000 это16668 зон. В зависимости от GC/JIT/затронутых уровней добавление1 может быть дороже добавления10: это одиночные наблюдения, не устойчивые медианы или универсальный коэффициент ускорения. Snapshot использует structuredClone и может быть ДОРОЖЕ batch расчёта: ordinary50000 после append1 около1263мс. Fast ядро не означает быстрый полный результат на каждом баре. Удаления истории и скрытого ограничения зон нет.

Many-bpr выполнен только на5000; дорогостоящий50000 не запускался. Новые reference-проверки проводились на небольших полных OHLC/каждом префиксе, а не повторялись на50000. Изолированная RAM и смартфон не измерены; raw/source/IFVG истории сохраняются, snapshot создаёт дополнительную полную копию. Прежние persistent cache/Workers/UI не добавлены.

Приёмка: bun test —252 pass,0 fail,82284 expect,36 файлов (6 новых incremental IFVG-тестов); bun run build — TypeScript/Vite успешно; git diff --check успешно. Проверены73 Markdown-документов/218 относительных ссылок: отсутствующих локальных целей нет. ReferenceIfvg, FvgCore и IncrementalFvgEngine не изменены. База main21ee09c0427688a69b7a59df77452f8393dafcd2.
