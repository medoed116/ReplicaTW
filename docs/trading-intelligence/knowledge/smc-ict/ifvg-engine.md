# IFVG — соглашение подэтапа 8.2

Базовый режим — последующий ретест, без немедленной инверсии, BPR и дополнительных структурных фильтров. Это соглашение pricesketch, не заявление о совпадении ICT/LuxAlgo. Принятый FVG не изменяется.

## Время и обнаружение

inverseFairValueGaps(input, options?) вызывает fairValueGaps один раз. Возвращает исходные FVG без изменения, observations, candidates, zones и канонические parameters/tickSize/version. closedPrefix ограничивает всё наблюдение; индекс создания FVG равен transitions[0].index (confirmationIndex). Индексы, а не общий availableAt, определяют порядок. EventTime хранит закрытие подтверждающего бара и максимум получения всего известного префикса. occurredAt — начало наблюдающего бара. Source FVG ID сохраняется, asOf не входит в новые ID; исправление истории требует новой version.

Наблюдатель начинает со следующей свечи после создания исходного FVG. Он независим от terminal filled/invalidated базового вычислителя. Для bullish квалифицируется close ниже low; для bearish — выше high. distance>epsilon обязательно; at-least: distance+epsilon>=breakTicks*tickSize, beyond: distance>breakTicks*tickSize+epsilon. Значение0 требует строгого выхода. Перескок учитывается с overlap=false/gap=true. Первый такой пробой завершает наблюдателя и создаёт ровно одного кандидата обратной полярности. Filled само по себе не создаёт кандидата; поздний пробой после filled допускается.

## Ретест и состояния

Кандидат не тестируется на баре создания. Новый bearish требует previousClose<low-epsilon, open<=low+epsilon, наблюдаемого overlap диапазона с зоной, high-low+epsilon>=retestDepthTicks*tickSize и close<=low+epsilon. Bullish зеркален относительно high. При retestDepthTicks=0 точное касание near допустимо. Положительный порог требует соответствующей глубины, но не изменяет границы. Gap без наблюдаемого overlap не подтверждает IFVG. Перед ретестом close за новой дальней границей квалифицируется теми же breakTicks/comparison и отменяет кандидата.

| Объект / до | Условие | После |
|---|---|---|
| observer active | квалифицированный close за source far | invalidated + candidate обратной полярности |
| observer active | index>sourceCreation+sourceMaxAgeBars | expired |
| candidate | поздний направленный ретест с удержанием | confirmed + отдельная fresh зона |
| candidate | квалифицированный обратный close | invalidated, terminal |
| candidate | index>creation+candidateWaitBars | expired, terminal |
| fresh | касание near | tested |
| fresh/tested/partial | большее геометрическое проникновение | partial либо full |
| partial/full | повторный контакт после отделения | tested-событие, max depth/state сохраняется |
| любая живая зона | квалифицированный close за far | invalidated, terminal |
| любая живая зона | index>confirmation+maxAgeBars | expired, terminal |

Expiry проверяется до цены, отмена до подтверждения/mitigation. Границы сроков включительны. Fresh означает отсутствие последующего тестирования, подтверждающий ретест не тестирует свою новую зону. Full остаётся наблюдаемым до отмены/expiry. Новые IFVG никогда не становятся входными FVG наблюдателя: повторных цепочек инверсии нет.

## Глубина, геометрия и идентичность

Исходные low/high и CE=low+(high-low)/2 неизменяемы и не округляются. Bull barDepth=clamp((high-bar.low)/width,0,1), bear — clamp((bar.high-low)/width,0,1). depth — накопленный максимум. Full в окне far±epsilon приоритетнее нормализации малой глубины, включая узкие допустимые зоны. overlap, gap и геометрическая глубина различаются: gap может дать depth1, но не доказывает исполнение внутри. Терминальная отмена имеет приоритет над full при сохранении достигнутой глубины.

Новые идентификаторы включают symbol/timeframe/version, tickSize и явный канонический объект всех действующих параметров, включая исходный minFvgTicks и fvgDisplacement. Observer ID, candidate ID, zone ID, activation ID и event ID различны, ссылки sourceFvgId/sourceInvalidationId сохранены. Семантически одинаковый порядок свойств не меняет ID. simultaneousId связывает события одного бара, intrabarOrder=unknown не предполагает путь внутри OHLC.

## Параметры и пределы

minFvgTicks=1; fvgDisplacement отсутствует (null в canonical); breakTicks=0; breakComparison=at-least; retestDepthTicks=0; candidateWaitBars=10; sourceMaxAgeBars/maxAgeBars выключены. Числа конечные неотрицательные; сроки при включении положительные safe integer. Некорректные входы отклоняются существующим validateInput. Численные ограничения number/epsilon наследуются из SMC.

В8.4 измерена и устранена повторная квадратичная обработка постоянных контактов: теперь отдельные LiquidityIndex выбирают рост максимальной глубины, отмену по close, начало контакта и его окончание. После full фронт глубины удаляется, но отмена/контакты/expiry остаются. Порог следующей глубины учитывает far±epsilon, включая последний прирост меньше epsilon. Один кандидат выбранных зон дедуплицируется по ID и сортируется перед прежними точными predicates; математические определения и история не меняются. Source close-пробои и PriceQueue сроков сохранены.

Стоимость обновления зависит от выбранных изменений и реально публикуемых событий, а не всех постоянно касающихся зон. При повторных массовых выходах/входах событий действительно много — история сохраняется. Ожидающие кандидаты обходятся в пределах заданного срока; чрезмерно большой срок и очень много pending по-прежнему увеличивают стоимость. Исходные FVG и BPR не изменены. [Измерения и дифференциальная проверка](imbalance-validation.md), [источники и различия определений](imbalance-sources.md). Измерения облака не являются проверкой смартфона. Независимый массивный эталон использует проверенный FVG, но не production IFVG-переходы/индексы.
