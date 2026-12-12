# Меню индикаторов и стратегий

Индикаторы сгруппированы: трендовые (SMA/EMA/Alligator), осцилляторы (AO/AC/RSI/MACD), объём, паттерны (Fractals/Wolfe). Для SMC/ICT зарезервирован отдельный пустой раздел без новых индикаторов. Строки имеют checkbox слева и кнопку параметров справа; параметры находятся в отдельных native dialogs. Для фиксированных расчётов показываются сведения, новые параметры не вводились.

Стратегии: Harmonic Hunter (показ паттернов, параметры, существующий сканер), Элдер (существующая панель со своими настройками), Герчик (прежние три переключателя, сведения и сканер/история). У Элдера нет общего enable-checkbox: сохранена кнопка открытия, фиктивный переключатель не добавлялся.

Исходные controls/ID/name/defaults/options/min/max/step сохранены. Контролы остаются внутри прежних data-kind/Wolfe контейнеров, поэтому расчётные обработчики не переписывались. Harmonic controls создаёт прежний код, теперь внутри окна параметров. Математика, форматы хранения, market data и разметка не изменены. Открытие шестерёнки не включает индикатор. Escape/закрытие возвращают в меню; закрытие родительского окна закрывает вложенные окна. Ключи и сохранённые значения Wolfe/Harmonic/volume используются прежние; новая система persistence не вводилась.

Отступы/переносы, независимая прокрутка, safe-area и hit targets44px заданы изолированным CSS. Checkbox имеет20px, доступная для касания label — минимум44px. Тёмная тема и компактность сохранены. Старые панели сканеров и их математика не перерабатывались.

Проверки: bun test —470 pass,0 fail; bun run build; isolated Worker smoke build; git diff --check. [Браузерный JSONL](indicator-menu-check.jsonl): Chromium156,320/360/375/390/414/430px portrait и соответствующий landscape,12 случаев. Проверены bounds/scroll, touch labels/gears44px, исходные control signatures относительно main, сохранённые Wolfe/Harmonic параметры, доступность divergence, все три scanner actions и неизменный storage sentinel. Safe-area проверена CDP insets44/34 portrait и44/21 landscape. Runtime errors отсутствуют.

Воспроизведение: production build/preview, затем `PLAYWRIGHT_CORE_PATH=/path/to/playwright-core MENU_URL=http://127.0.0.1:4220/pricesketch/ node scripts/check-indicator-menu.cjs`. Playwright/Chromium — инструменты окружения, dependencies проекта не добавлялись. Это browser viewport emulation, физический iPhone не проверен. На телефоне проверить шестерёнки, возврат из параметров, прокрутку и safe-area при повороте. Перед слиянием обязателен CI актуального HEAD; автоматическое слияние не выполняется.
