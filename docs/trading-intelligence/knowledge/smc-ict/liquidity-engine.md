# Liquidity Engine — проектное соглашение этапа 6

## Контракт и время

`liquidity(input, options?, stats?)` использует существующие SmcInput, SmcBar, EventTime, Pivot и ATR. На каждом закрытом известном баре сначала истекают сроки, затем тестируются прежние зоны, выполняются reset и подтверждаются новые pivot. Новый уровень и расширенная геометрия тестируются только начиная со следующего бара. Все подтверждения сортируются по confirmationIndex, а не по availableAt. События содержат occurredAt (начало наблюдающего бара), confirmedAt (его закрытие), availableAt (максимум получений префикса), sourceIndex, zoneId, levelId, geometryId. Версия и параметры сохранены в результате и контексте ID.

История geometries добавляет неизменяемые границы, среднее, число участников и дельту addedPivots. Activations содержат previousId при расширении/reset. События одного бара имеют simultaneousId и intrabarOrder=unknown. Порядок сериализации не восстанавливает внутрисвечный путь. Исправление истории требует новой version и пересчёта, повтор снимка идемпотентен.

## Параметры и группы

По умолчанию: swing 2/2, minMembers=2, minDistanceBars=2, tolerance={mode:ticks,value:1}. Поддержаны независимые потоки internal/swing с собственными окнами. По каждому подтверждённому high/low публикуется одиночный BSL/SSL. Кандидаты групп используют экстремумы одного вида и потока. Группа и одиночные уровни — самостоятельные источники без ранжирования по вероятности или объёму.

Допуск ticks=value·tickSize; percent=abs(pivotPrice)·value/100; atr=ATR предыдущего закрытого бара подтверждения·value, atrPeriod=14. Неготовый ATR запрещает создание кандидата группы, но не одиночного уровня. Нулевой ATR допускает только численное равенство.

На первом участнике фиксируется cap. При добавлении нужен полный span maxPrice−minPrice ≤ min(seedCap,currentTolerance)+epsilon. Cap не увеличивается. Поэтому цепочка A≈B, B≈C не позволяет соединить A и C за исходным допуском. Если подходит несколько групп, выбирается ближайшее среднее, затем ранний seed, затем ID. Группы не сливаются; перекрытия независимы. Один pivot пополняет максимум одну группу своего потока и вида.

minDistanceBars — расстояние от последнего центра; опциональный maxDistanceBars задаёт верхнюю границу, maxGroupAgeBars считает возраст от первого центра. По завершении горизонта кандидат перестаёт расширяться, опубликованная зона продолжает наблюдаться до своего maxAgeBars. Фактические min/max задают зону, referencePrice — среднее всех участников без округления. Нулевая ширина с epsilon означает EQH/EQL; допустимая ненулевая ширина — Relative EQH/EQL. До minMembers кандидат не публикуется. История состава хранится дельтами, без квадратичного копирования всех членов.

Границы дистанции и возраста включительны по индексам центров. Запрет расширения становится известен на первом баре, где следующий допустимый центр уже вне горизонта: min(seed.index + maxGroupAgeBars + right + 1, last.index + maxDistanceBars + right + 1), с пропуском выключенных ограничений. TTL опубликованной зоны включителен: последний разрешённый индекс createdIndex+maxAgeBars; expired появляется на следующем известном закрытом баре. Истечение срока не требует наличия экстремума на этом баре.

Группа расширяется в active/touched. Sweep/run, горизонт группировки и завершение фиксируют геометрию навсегда. Касания одиночного seed до создания группы не переносятся задним числом в историю новой группы.

## Ценовые правила и состояния

У BSL [low,high] ближняя граница low, дальняя high. У SSL зеркально. Независимые параметры penetrationTicks=1, sweepReturnTicks=0, runTicks=1, invalidationTicks=0. Run поддерживает at-least/beyond по численным правилам SMC; при нулевых порогах проникновения/пробоя всё равно нужен строгий выход. Общий epsilon ограничивает погрешность миллионной долей тика.

BSL sweep: highBar достигает highZone+penetration, а closeBar ≤ lowZone−return. SSL зеркально. Выход тени за дальнюю границу без достаточного возврата — wick. Частичное пересечение без дальнего выхода — touch. Close внутри зоны не является sweep. Run — квалифицированное закрытие за дальней границей. Приоритет на одной зоне: run, sweep, wick, touch. Expired имеет приоритет перед всеми ценовыми условиями.

Gap означает весь диапазон бара за дальней границей, без наблюдаемого пересечения. Квалифицированное закрытие даёт run с gap=true/overlap=false; иначе отдельное gap-наблюдение. Эти поля не доказывают отдельных сделок на каждом уровне.

| До | Условие | После / событие |
|---|---|---|
| создание/расширение | закрытые участники | created/expanded, activated → active |
| active/touched | пересечение | touch/wick → touched |
| active/touched | вынос и полный возврат | sweep → swept |
| active/touched/swept | close за дальней границей | run → broken |
| swept | новое касание | touch, остаётся swept; второй sweep этой активации запрещён |
| swept | ещё один квалифицированный вынос | остаётся swept; возможен первый wick либо touch нового контакта, без второго sweep |
| broken | пересечение диапазона и удержание close со стороны пробоя за дальней границей | retest → retested |
| broken/retested | новый контакт без invalidation и без первого retest | touch, состояние сохраняется |
| broken/retested | close за ближней границей обратно на invalidationTicks | invalidated, терминально |
| любая живая | возраст от публикации > maxAgeBars | expired, терминально |
| swept | reset включён, прошло reactivateAfterSweepBars и весь отдельный бар на исходной стороне за ближней границей | activated с новым levelId → active |
| опубликованная расширяемая группа | истёк maxDistanceBars/maxGroupAgeBars | sealed, ценовое состояние сохраняется, дальнейшее расширение запрещено |
| любая живая | нет нового квалифицированного условия / продолжается прежний контакт / повторяется run | состояние сохраняется, события нет |
| expired/invalidated | любые последующие бары | терминальное состояние сохраняется, новых событий/активаций нет |

Reset выключен по умолчанию; broken/retested автоматически не реактивируются. Геометрия swept-зоны после reset остаётся фиксированной. TTL не сбрасывается. Одна активация даёт максимум один sweep, run, wick, gap, retest. Touch фиксирует отдельный вход в контакт после бара без пересечения. Повтор снимка не создаёт касаний. Новая геометрия создаёт новую активацию с previousId, все прежние события сохраняются. Несколько независимых BSL/SSL могут сработать одновременно; это не упорядоченные сделки. Многосвечный sweep не реализуется.

## Независимые примеры до кода

Полный OHLC [8,9,7,8],[9,10,8,9],[8,9,7,8] при 1/1 подтверждает одиночный BSL=10 на индексе 2. Далее [9,10,8,9] — touch; [9,10.1,8,9] — sweep ровно один тик; [10.2,11,10.2,10.5] — gap run; [10.2,11,10,10.3] — retest; [9,9.5,8,9] — invalidation. Зеркальные OHLC дают SSL.

High=10,10.1,10.05 при cap=0.2 после третьего pivot дают [10,10.1], среднее 10.05, 3 участника. High=10,10.1,10.2 при cap=0.1 не образуют одну группу. Полные исходные ряды и заданные ожидания находятся в tests/fixtures/liquidity/golden.ts.

## Псевдокод и эффективность

```text
validate(input, parameters)
prefix = closedPrefix(input, asOf)
confirmed = stableSort(Pivot(prefix), confirmationIndex, id)
atr = IndicatorEngine.ATR(prefix)                       # только для ATR-допуска
for i in exchangeOrder(prefix):
    expireZones(i)                                     # терминальное завершение
    sealGroupsWhosePivotHorizonEnded(i)                 # история sealed
    enableMatureSweepResets(i)
    clearContactsSeparatedFromCurrentBar(i)
    for oldZone in queryAffectedFrontiers(bar[i]):
        if broken/retested: invalidate > retest > newTouch
        else: run > firstSweep > firstGap > firstWick > newTouch
    activateSweepResetsOnWholeSeparatedBar(i)
    for pivot where confirmationIndex == i:
        publishSingle(pivot)
        cap = tolerance(pivot, ATR[i-1])
        if cap ready:
            candidates = querySeedBands(pivot.price)
            candidates = filterByStreamDistanceAgeAndFullSpan(candidates)
            chosen = minBy(distanceToMean, seedIndex, id)
            if chosen absent: createUnpublishedCandidate(pivot, frozenCap)
            else: appendMemberAndImmutableGeometryOrPublish(chosen, pivot)
return allZonesAndAllEvents
```

Новые зоны и активации создаются после ценового прохода; это реализует запрет тестирования на том же баре. Базовый sweep использует только одну свечу. Наблюдения предшествующих баров не переносятся в созданную позднее группу.

## API и идентичность

Публичный экспорт из [smc/index.ts](../../../../src/trading-intelligence/smc/index.ts):

```typescript
liquidity(input: SmcInput, options?: LiquidityOptions,
          stats?: LiquidityStats): LiquidityResult
```

Функция не использует DOM, сеть, localStorage, часы среды или глобальный mutable cache. Возвращает новый детерминированный снимок; последовательное использование сейчас означает пересчёт растущего известного префикса. Это не отдельный инкрементальный persistent engine. Опциональный stats — переданный вызывающим объект счётчиков, обнуляемый при каждом вызове; он не участвует в ценовых решениях/ID.

| Объект | Существенные поля и смысл |
|---|---|
| SmcInput | symbol, timeframe, tickSize, version, asOf, bars; временные числа — секунды, единицы существующего SMC |
| Pivot | id, kind, price, index/time исходного экстремума, confirmationIndex, confirmedAt, availableAt, options; только confirmed |
| LiquidityResult | symbol, timeframe, version, канонические parameters, все zones и events |
| LiquidityZone | id, side, scale, source single/group, originIndex/originTime, createdIndex, geometries, activations, history |
| LiquidityGeometry | отдельный id/revision, low/high, referencePrice, memberCount, classification, toleranceUsed, addedPivots и EventTime |
| LiquidityActivation | отдельный id, zoneId, geometryId, previousId, reason created/expanded/reset и EventTime |
| LiquidityEvent | отдельный id, zoneId, levelId активации, geometryId, sourceIndex исходного экстремума, index наблюдения, occurredAt, confirmedAt, availableAt, kind, state, overlap, gap, side, simultaneousId, intrabarOrder |

Текущее состояние выводится из последнего события; актуальная геометрия/активация — последние элементы соответствующих массивов. Чтобы восстановить состав, накопить addedPivots по ревизиям. Ширина равна high-low, возраст — i-createdIndex, расстояние до текущей цены вычисляется потребителем; касания видны в истории с отдельной семантикой wick/sweep/run. Score важности не вводится.

Группа перестала расширяться, если её история содержит sweep/run/sealed/expired/invalidated; последующий reset этот факт не отменяет. До публикации внутренние кандидаты не являются зонами API. Для наблюдения того же ценового экстремума после терминального завершения новая зона возможна только от нового подтверждённого pivot, с другим zoneId; терминальная зона не оживает под прежним ID.

ID контекста содержит symbol/timeframe/version и JSON канонических parameters. Zone ID добавляет source и seed pivot.id; geometry ID — бар создания геометрии, а поле revision — её последовательный номер. Activation ID добавляет бар и номер геометрии, event ID — activation/kind/index. Потоки сортируются, повторы запрещены. Свойства options с иной последовательностью записи не меняют ID. Много событий на одном баре не означает известного порядка исполнения. Разные параметры/версии намеренно создают отдельные пространства идентичности.

asOf не входит в ID: рост момента наблюдения расширяет тот же снимок истории. Все события доступны не раньше своего confirmedAt и максимального availableAt нужного известного префикса. Пакетное одинаковое availableAt не разрешает обработку pivot раньше confirmationIndex. Открытая/неполученная свеча прерывает префикс; более правые закрытые строки не обходят этот пробел. При исправлении истории источник обязан повысить version; обнаружение исправлений и хранение старых версий остаются обязанностью адаптера.

## Параметры и численные границы

| Настройка | По умолчанию / проверка |
|---|---|
| pivots | [{left:2,right:2,scale:swing,equalPolicy:reject}]; окна — положительные safe integer, потоков ≥1 |
| tolerance | ticks, value=1, atrPeriod=14; value конечное ≥0, период положительный safe integer |
| minMembers / minDistanceBars | 2 / 2; участники ≥2, дистанция ≥1 |
| maxDistanceBars / maxGroupAgeBars / maxAgeBars | выключены; при включении положительные safe integer, maxDistance ≥ minDistance |
| penetrationTicks / sweepReturnTicks | 1 / 0; конечные ≥0 |
| runTicks / runComparison | 1 / at-least; beyond доступен явно |
| invalidationTicks | 0, конечное ≥0; close должен строго выйти обратно за near ± buffer с epsilon |
| reactivateAfterSweepBars | выключено; при включении положительный safe integer |

Используется общий epsilon SMC: min(tickSize·1e-6, max(tickSize·1e-9, 4·Number.EPSILON·abs(prices))). Ценовая предварительная выборка кандидатов допускает максимум tickSize·1e-6, а окончательная проверка использует epsilon всей группы. Иначе при разных масштабах цен предварительный индекс мог бы отсечь допустимую численную границу; отдельная регрессия проверяет и зеркало этого случая.

Значения цен не квантуются по тику; tickSize определяет единицы порогов, а не переписывает исходные OHLC. Фракционные пороги тиков допускаются. Ровно один тик включается только в at-least. При слишком малом тике относительно цены разные уровни могут не представляться JavaScript number: ядро не обещает decimal/arbitrary precision. validateInput проверяет конечность, порядок, OHLC и времена; нечисловые/отрицательные допуски, переполненные вычисленные полосы/пороги отклоняются RangeError. Недостаточная история даёт пустой результат, недостаточный ATR запрещает только новые кандидаты.

## Индексы и сложность

Используется локальный AVL-индекс интервалов с minLow/maxHigh и существующая PriceQueue для сроков. Ценовые фронты хранятся **двумя отдельными точечными индексами**: пересечение вверх и вниз. Смешанные полупрямые в одном дереве ухудшали бы отсечение поддеревьев. Поиск ближайшей подходящей группы выполняется в полосах seed ± cap; из результатов выбирается ближайшее среднее. Невыбранные завершённые зоны остаются в выходной истории, но удаляются из активных индексов.

При n барах, p подтверждённых pivot, w максимуме наблюдаемых зон, g открытых кандидатах, k_i выбранных фронтах, c_i кандидатах и t_i текущих контактах: дополнительная работа обхода ориентировочно O(sum(log(w+1)+k_i log(k_i+1)+c_i+t_i)) плюс O(log w/log g) на обновления и O(p log p) сортировку подтверждений. Обработка существующего Pivot Engine зависит от окон: O(n·sum(left+right)); ATR линейный. Времена окон не скрываются за оценкой индекса. Память O(n+p+история+активные индексы+таймеры); ID строковые и объём истории влияет на память. Устаревшие таймеры фильтруются при извлечении.

Плотные перекрытия, огромный допуск, длительный контакт со множеством уровней и массовые пересечения могут потребовать квадратичной суммарной работы/истории. Индекс не устраняет стоимость реальных событий. При небольшом active простой проход бывает быстрее. Сравнение полных историй с независимым линейным эталоном и фактические измерения приведены в [валидации](liquidity-validation.md). История ради ускорения не удаляется.

## Источники и пределы этапа

Использованы пользовательская спецификация этапа 6, [контракт PR81](structure-engine.md), [валидация 5.1](validation-5.1.md), существующие Pivot/ATR/SMC и локальная экспертная база. Нового подтверждения первоисточников ICT/LuxAlgo этот этап не выполняет. Описанные правила — проектные соглашения. Мультибарный sweep, календарные уровни и классификация относительно Dealing Range не выводятся из предположений; [их необходимые контракты](liquidity-deferred.md) описаны отдельно. Интерфейс, торговые сигналы, исполнение и оценка доходности не входят в API.
