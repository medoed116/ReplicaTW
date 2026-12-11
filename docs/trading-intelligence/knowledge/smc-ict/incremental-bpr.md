# Incremental BPR — 11.2.3

Одна математика createBprCore для balancedPriceRanges и IncrementalBprEngine. FvgCore.push получил необязательный ВНУТРЕННИЙ callback изменений текущего шага: source/state после добавления перехода или нового FVG. Прежние вызовы/API/формулы FVG сохранены. Это не публичный Delta API. Incremental собирает только текущие changes без копирования/сканирования source history. Batch подготавливает buckets переходов один раз и подаёт их тому же BPR-ядру.

Порядок ядра: expiry → удалить filled/invalidated родителей по текущим changes → взаимодействия старых BPR → все допустимые новые пары. Будущие terminal состояния не используются. Новые пары не тестируют себя на баре создания. Нейтральный lifecycle/geometry/ID/порядок событий и shared events/history сохраняются.

IncrementalBprEngine(input,options?) поддерживает constructor/reset, append, advance, updateOpen, updateSnapshot, snapshot по [контракту IFVG](incremental-ifvg.md). Append проверяет K новых баров и границу; очереди/индексы живут между вызовами. updateSnapshot — отдельный O(N) путь, processed revisions/context/backward-asOf требуют reset. Reset без options сохраняет параметры, reset(input,{}) возвращает defaults. Stateful DisplacementCore обновляется один раз на бар; FVG creation filter использует только impulse предыдущей свечи, batch fallback удалён.

snapshot — полный structuredClone с сохранением aliases, O(всей истории); прежние snapshots не мутируют. Raw/source/BPR истории удерживаются, постоянная память и снижение пика не обещаются. Fast append не материализует результат и не обходит прежнюю историю; стоимость фактических контактов/пар сохраняется. Delta API, Workers, UI и дополнительные оптимизации не реализованы.


Проверки: полное сравнение каждого небольшого prefix с batch и неизменённым referenceBpr; несколько пар, terminal родителя на текущем баре, mirrors, contacts/gaps, expiry, open/closed/delayed/packet availableAt, advance, updateSnapshot, reset/revisions/tickSize/параметры и displacement period1/3/14. Восстановленные snapshots сохраняют ссылки events/history; ранее опубликованные снимки неизменны.

`bun scripts/benchmark-incremental-bpr.ts` — одиночные облачные замеры Bun1.4.5, без displacement и изолированной RAM. Snapshot отдельно от core append; все8 результатов добавлений полностью сравнены с batch. [Фактический JSONL](benchmark-incremental-bpr.jsonl):

| Сценарий | База | Append1 мс | Snapshot1 | Batch1 | Append10 | Snapshot10 | Batch10 |
|---|---:|---:|---:|---:|---:|---:|---:|
| ordinary | 500 | 0.10 | 1.05 | 2.67 | 0.08 | 0.90 | 2.56 |
| ordinary | 5000 | 0.11 | 14.48 | 16.95 | 0.16 | 14.44 | 25.95 |
| many-bpr | 500 | 0.16 | 13.49 | 66.15 | 1.12 | 36.28 | 58.76 |
| many-bpr | 5000 | 0.19 | 381.56 | 579.35 | 1.55 | 301.34 | 545.73 |

На many-bpr5000 реально4655 BPR. Initialization также записана в JSONL. Snapshot остаётся O(полной истории), способен доминировать над append; активные контакты/реальные пары также требуют работы. Это не обещание O(1) и не замер смартфона/снижения RAM. Проверки50000 не запускались по прямому ограничению пользователя. Прежние публичные batch API сохранены; остальные математические вычислители/reference не менялись.

Приёмка: bun test —255 pass,0 fail,83281 expect,37 файлов; bun run build (TypeScript/Vite) и git diff --check успешны. Проверены74 Markdown-документа/222 относительные ссылки, отсутствующих целей нет. ReferenceBpr не изменён. База main54bd8ee92786175e7cc0b27058fd2b15de2af785.
