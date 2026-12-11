# Реестр источников

Проверка доступности 2026-12-10. Отсутствие доступа не заменяется предположением о содержании видео.

| Автор и материал | Статус проверки | Ограничение и права |
|---|---|---|
| ICT, канал https://www.youtube.com/@InnerCircleTrader | HTTP 403 | Видео и таймкоды не изучены; условия использования каждой публикации требуют проверки. |
| ICT, https://www.youtube.com/watch?v=Bkt8B3kLATQ | HTTP 403 | Содержание не подтверждено, дата и лицензия не установлены. |
| LuxAlgo, Smart Money Concepts https://www.tradingview.com/script/CnB3fSph-Smart-Money-Concepts-SMC-LuxAlgo/ | Страница доступна, HTTP 200; обнаружено название и упоминание BOS | Полный алгоритм и версия исходника не сверены. Авторские условия проверить на странице до копирования. Ни один алгоритм здесь не заявлен как копия LuxAlgo. |
| TradingView, Execution model https://www.tradingview.com/pine-script-docs/language/execution-model/ | HTTP 200, найдено описание rollback | Документация платформы; не подтверждает методику ICT. Права и версия сайта определяются TradingView. |
| TradingView, Repainting https://www.tradingview.com/pine-script-docs/concepts/repainting/ | HTTP 200, страница доступна | Платформенная документация, не первоисточник торговых правил. |
| MOEX ISS https://iss.moex.com/iss/ | HTTP 503 | Сведения о текущих биржевых полях и сессиях требуют отдельной проверки. |

Другие первоисточники и публикации по микроструктуре в этом этапе не изучены. Проектные критерии зон и событий не атрибутируются автору ICT. Внешний код или текст не копировался. Даты публикаций, точные разделы и лицензии недоступных материалов пока не установлены.

## Дополнительная проверка доступности этапа 5

Дата 2026-12-10. Ниже проверяется доступность страниц, полная сверка алгоритмов и лицензий ещё требуется.

- https://www.tradingview.com/script/CnB3fSph-Smart-Money-Concepts-SMC-LuxAlgo/ — HTTP 200; заголовок Smart Money Concepts (SMC) [LuxAlgo] — Indicator by LuxAlgo — TradingView
- https://in.tradingview.com/script/kMDlPZuz-Market-Structure-with-Inducements-Sweeps-LuxAlgo/ — HTTP 200; заголовок Market Structure with Inducements &amp; Sweeps [LuxAlgo] — Indicator by LuxAlgo — TradingView India
- https://www.tradingview.com/script/ZGl2xWym-LuxAlgo-Price-Action-Concepts/ — HTTP 200; заголовок LuxAlgo® - Price Action Concepts™ — Indicator by LuxAlgo — TradingView

## Основания реализации Liquidity Engine, этап 6

10 декабря 2026 года содержательно изучены спецификация пользователя этапа 6, локальные AGENTS.md/оба экспертных навыка, contracts.ts, Pivot/Market Structure/Displacement/FVG, Indicator Engine ATR, независимые фикстуры и [отчёт PR81](validation-5.1.md). Для отложенных календарных концепций прочитаны src/data/market-session.ts и candle-close.ts. База main — 84e28d2795f42fdf493180b0ae0c7ec1e4c59a85.

Новые запросы к авторским внешним источникам на этом этапе не выполнялись; статусы доступности выше являются результатами прежних этапов. Правила полной ширины группы, среднего, односвечного sweep, run, retest и reset выбраны как явные соглашения pricesketch. Они проверяются независимыми OHLC и эталонным вычислителем, не выдаются за подтверждённую копию ICT/LuxAlgo. Внешний исходный код для реализации Liquidity Engine не копировался.

## Источники этапа 7

В [отдельном реестре Order Block](order-block-sources.md) зафиксированы фактически прочитанные разделы TradingView/LuxAlgo Library и ATAS, видимые даты, доступность, условия использования и противоречия терминов. Оригинальный канал ICT недоступен (403); его содержание не реконструировалось. Внешний исходный код не переносился. Формулы и временные правила реализованы по самостоятельной [спецификации pricesketch](order-block-engine.md), совместимость ICT/LuxAlgo не заявляется.

## Источники этапа8.4

11 декабря 2026 года прочитаны содержательные разделы LuxAlgo Library по IFVG/BPR/Volume Imbalance/FVG/Liquidity Voids/NDOG/NWOG, а также описания трёх инструментов. [Точные URL, разделы, различия и недоступные материалы](imbalance-sources.md). Оригинальный канал ICT снова недоступен (403); эквивалентность авторским вычислителям не заявляется, внешние исходники не копировались.
