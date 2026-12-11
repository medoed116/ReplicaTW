# Compact History v1 — подэтап11.1

Отдельный обратимый слой хранения/передачи, не изменение identity или вычислителей. API packCompactHistory(value), restoreCompactHistory<T>(format). Исходные и восстановленные объекты различны; повторные ссылки и циклы внутри графа сохраняются. Числовые ссылки локальны данному документу/словарю, не глобальные рыночные ID.

Формат: {format:'pricesketch-compact-history',version:1,ids:string[],nodes:Node[],root:Token}. Token — JSON primitive либо tagged tuple: ['i',dictionaryIndex], ['r',nodeIndex], ['u'] для undefined, ['n','-0'|'NaN'|'+Infinity'|'-Infinity']. Node=[0,entries] для обычного объекта, [2,entries] для null-prototype, [1,length,entries] для массива; entries — упорядоченные пары[ключ,Token]. Две фазы восстановления создают объекты, затем ссылки. Так сохраняются alias, циклы, sparse arrays, own undefined и отсутствие поля, порядок массивов/событий/свойств. Никакие строки не интерпретируются по содержимому или подстроке.

ID-словарь применяется только к строковым значениям явного списка полей: id, activationId, geometryId, levelId, zoneId, ownerId, pairId, candidateId, sourceFvgId, sourceInvalidationId, bullishFvgId, bearishFvgId, firstParentId, lastParentId, pivotId, startPivotId, endPivotId, lowPivotId, highPivotId, rangeId, parentBlockId, invalidationEventId, previousId, simultaneousId, originId, timelineId. pivotIds/parentIds — явно объявленные массивы ID. Другие строки, даже равные ID, остаются обычным текстом. Составные исходные ID интернируются целиком, не разбираются. Для aliased массива ID-контекст определяется первым посещением: это может уменьшить степень интернирования, но не меняет значения или ссылки. Новая семантика/список требует новой версии формата.

Область: граф plain объектов/массивов с обычными enumerable writable/configurable data properties и JSON primitives плюс undefined/особые numbers. Date/Map/Set/functions/symbols/accessors/нестандартные descriptors отклоняются без потери данных. Строгий decoder проверяет версию, форму tuple, ссылки, дубли словаря/свойств, размеры массивов и индексы. __proto__ восстанавливается через defineProperty как data property, не меняет прототип. Type-параметр restore не доказывает бизнес-схему SMC: после внешней загрузки её проверяет потребитель. Обычные неинтернированные ключи/строки сохраняются; контракт не является произвольным JSON-минимизатором.

Детерминированность — одинаковый граф с одинаковым порядком собственных свойств даёт одинаковый формат; порядок свойств намеренно не сортируется. ID-строки и nodes нумеруются по первому обходу. Числовые ссылки объект/ID имеют разные tags, поэтому не конфликтуют с ценами, строками или пользовательскими массивами. Decoder не выполняет код; для недоверенных файлов потребитель должен ограничивать размер документа на границе загрузки. Невалидные/неподдержанные значения не преобразуются молча.

Стоимость O(число уникальных объектов + полей + длины строк), память дополнительно для таблицы объектов/словаря. Во время pack исходный результат уже существует: слой НЕ снижает пиковую память математического расчёта. Меньший JSON не доказывает меньшую RAM. Workers, UI, инкрементальность и глобальная замена ID не входят в подэтап. См. [исходную мотивацию](imbalance-validation.md).

## Проверки и небольшой замер

Тесты пакуют реальные результаты FVG, IFVG, BPR, Liquidity, Order Block и Dealing Range, а также пустые результаты каждого семейства. После JSON.stringify/parse компактного документа сравнивается полный restored, не только статистика. Проверены детерминированность, alias плоского списка событий и zone.history, циклы, sparse arrays, own undefined/отсутствие поля, null prototype, специальные числа, совпадение ID и текста, отсутствие коллизий с numeric values/tuple, повреждённые ссылки/словарь/версия и безопасный __proto__.

Воспроизведение: `bun scripts/benchmark-compact-history.ts`. Один прогон каждого размера, синтетический BPR many-bpr, Bun1.4.5. Таймер упаковки/распаковки не включает JSON stringify/parse и вычислитель. [Исходный JSONL](benchmark-compact-history.jsonl):

| Свечей | Original JSON bytes | Compact JSON bytes | Доля | Pack мс | Restore мс |
|---|---:|---:|---:|---:|---:|
| 500 | 17096257 | 4064934 | 23.78% | 22.57 | 25.57 |
| 5000 | 174688578 | 41755479 | 23.90% | 112.78 | 197.96 |

Проверен полный round-trip обоих замеров. Original JSON теряет alias/undefined, а compact их сохраняет; это сравнение транспортного объёма, не тождественных in-memory представлений. Оригинал, compact и restored в benchmark сосуществуют. Изолированные измерения RAM не выполнены ради ограниченного бюджета; снижение RAM/пика исходного расчёта не заявляется. Свойства Date/Map/Set/functions и специальные descriptors не входят в поддерживаемый data graph. Для очень глубоких вложений действует стек рекурсивного обхода JavaScript. Телефон и UI не проверялись: слой пока не подключён к приложению.

Приёмка: bun test —242 pass,0 fail,75543 expect,34 файла (4 новых теста codec); bun run build — TypeScript/Vite успешно; git diff --check успешно. Проверены71 Markdown-документ и211 относительных ссылок, отсутствующих целей нет. База main446364bca079c6b3f8fcb3f7766f158f5002eb2e, ветка codex/smc-compact-history. Новых зависимостей и изменений вычислителей нет.
