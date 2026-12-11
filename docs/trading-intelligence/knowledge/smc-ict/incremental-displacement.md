# Incremental ATR/Displacement — 11.2.4

Отдельные IncrementalAtrCore и DisplacementCore, без изменения batch atr/rma/trueRange/displacement и без подключения к FVG/IFVG/BPR. ATR: TR=Math.max(high-low,abs(high-previousClose),abs(low-previousClose)); у первой свечи previousClose=текущий close. Последовательное sum+=TR, seed=sum/period на period-1, затем value+=(TR-value)/period. Операции не заменяются алгебраически эквивалентными выражениями. Core хранит previous close/time, count, seed/value; обновление O(1).

DisplacementCore проверяет текущую свечу по предыдущему ATR ДО внесения текущего TR, начиная с index=period. Все сравнения body/range/epsilon и ID/baselineAtr/EventTime воспроизведены из displacement(). Результат {atr,impulses}; ATR точки имеют time исходной свечи, impulses — исходные EventTime. Это отдельная реализация состояния по зафиксированным batch-формулам, проверяемая exact prefix-сравнениями; batch не рефакторится.

IncrementalDisplacementEngine(input,options?) имеет append/advance/updateOpen/updateSnapshot/reset/snapshot по контракту incremental FVG. Известный закрытый префикс и cumulative availableAt, монотонный asOf; append проверяет K новых строк и последнюю границу, updateSnapshot — намеренно O(N), processed revisions/context требуют reset. Reset без options сохраняет текущие параметры; reset(input,{period,bodyRatio,atrMultiple}) меняет их явно. При ревизии нужна новая version. Ранее выданные snapshots не мутируют.

Snapshot копирует полную ATR/impulse историю и стоит O(истории); raw bars сохраняются для безопасного snapshot-update. Память не постоянная, RAM/телефон не измерены. Никаких масштабных benchmark, UI, Workers, persistent cache или отключения displacement fallback прежних FVG/IFVG/BPR здесь нет.

Проверки: ручные TR[2,4,4,3], ATR seed10/3 и следующий10/3+(3-10/3)/3; displacement сохраняет baseline10/3, не текущий ATR. Exact prefix-сравнения всех ATR точек и impulses с неизменёнными atr()/displacement() для period1/3/14, mirrors, flat, gaps, warmup и граничных bodyRatio/atrMultiple. Проверены open/delayed/packet, advance/append/updateSnapshot, reset/revisions/tickSize/параметры и неизменность ранее выданных снимков. Масштабные замеры не запускались.

Приёмка: bun test —258 pass,0 fail,92374 expect,38 файлов; bun run build (TypeScript/Vite) и git diff --check успешны. Проверены75 Markdown-документов/224 относительные ссылки, отсутствующих целей нет. База main683a5ab1508c6f20751b33028e236dfffbab770f. Batch math/displacement и прежние incremental-ядра не изменены.
