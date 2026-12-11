# Incremental Pivots — 11.2.6.1

`IncrementalPivotEngine(input, options)` сохраняет batch-семантику `pivots()` без изменения самой batch-функции. Options: положительные целые left/right, scale internal/swing, equalPolicy reject. High строго больше всех соседей, low строго меньше; равенство исключает соответствующий pivot. Dual pivot допустим, порядок index → high → low. ID содержит прежние symbol/timeframe/version и нормализованные options; tickSize не добавляется в прежнюю pivot identity.

При закрытии известного бара j проверяется только центр j−right. Подтверждение получает confirmationIndex=j, confirmedAt=closeTime[j], availableAt=максимум доступности закрытого префикса до j. Подтверждённые объекты сохраняются между вызовами. Сравнения окна точные, epsilon не добавляется.

После продвижения закрытого префикса N предварительный хвост начинается с max(left,N−right). Видимы N закрытых баров и максимум один следующий бар, если его time и availableAt ≤ asOf, независимо от closed. Более поздние бары за ним не видны. Preliminary пересчитывается по текущему хвосту, может исчезнуть, не имеет confirmationIndex/confirmedAt. availableAt вычисляется по тому же cumulative closed-prefix и доступному следующему бару, что в batch. Исторический якорь не означает раннюю доступность подтверждения.

API: `append(bars,asOf)`, `advance(asOf)`, `updateOpen(index,bar,asOf)`, `updateSnapshot(input)`, `reset(input,options?)`, `snapshot()`, `processedBars`. Append валидирует новые строки и последнюю границу. asOf монотонен; updateOpen меняет только необработанную открытую свечу. Полный updateSnapshot намеренно O(N), выявляет изменения обработанной истории и symbol/timeframe/version/tickSize; при ревизии требуется явный reset и новая version источника. Reset без options сохраняет параметры. Бары и options копируются. Snapshot копирует все pivots/options; ранее выданные снимки не изменяются.

Стоимость обработки K новых закрытых баров — O(K·(left+right)), пересчёт preliminary — O((right+1)·(left+right)). Полного прохода обработанной истории на append нет. При крупных окнах стоимость растёт; постоянное O(1) не заявляется. Raw bars/arrivals и подтверждённая история сохраняются в памяти; snapshot стоит O(числа pivots). Масштабные бенчмарки и память смартфона не измерялись.

Проверка: `tests/incremental-pivots.test.ts` сравнивает полные объекты каждого небольшого префикса с неизменённым batch для asymmetric 1/3,3/1,2/3, internal/swing, зеркал, equal reject, dual high/low. Ручное ожидание: центр index=1 подтверждается index=2, confirmedAt=availableAt=180. Открытый правый бар оставляет центр preliminary; новый high/low за границами центра удаляет его. Проверены задержки, одинаковые availableAt, asOf, пакет append, reset/options/revisions и неизменность снимков. Batch здесь является контрактным эталоном совместимости; новая авторская методология не заявляется.

Интеграция Market Structure/Liquidity/OB, UI и Workers отложены.
