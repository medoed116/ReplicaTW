# ReplicaTW

Мобильный каркас свечного графика на Vite, TypeScript и Lightweight Charts 5.

## Запуск

Установите Node.js 24 и Bun 1.4.5.

```sh
bun install --frozen-lockfile
bun run dev
bun run build
bun run preview
```

Vite выводит адрес приложения с путём `/ReplicaTW/`. Проект собирается в `dist/`.

## Отладка на телефоне

Кнопка 🐞 открывает журнал последних 50 событий текущей вкладки. В нём видны ошибки JavaScript, необработанные отклонения промисов, запросы Fetch и XHR и загрузки ресурсов, доступные браузеру через Resource Timing.

Проверьте прокрутку и масштабирование графика пальцами, версию и время сборки в нижнем углу, а также открытие и закрытие панели 🐞.

## GitHub Pages

Выберите `main` веткой по умолчанию. В **Settings → Pages → Build and deployment → Source** выберите **GitHub Actions**. Workflow публикует сайт при пуше в `main`. После слияния PR его также можно запустить вручную во вкладке **Actions**.

## Данные

GitHub Actions загружает свечи для IRUS.P, USDRUB.P, GD1, NG1 и SBER из [MOEX ISS](https://www.moex.com/a2193) и публикует их в `data/market/` на GitHub Pages. История XAGUSD берётся из [архива GetData](https://github.com/getdata-finance/xagusd-1m-ohlcv-metals-historical-data). Brent показывает встроенный виджет TradingView с данными Velocity Trade.

Workflow запланирован каждые 10 минут на `:03`, `:13`, `:23`, `:33`, `:43` и `:53` по UTC. При успешном запуске публикуются новый снимок истории и отдельный файл `data/sber-1h.json` с часовыми свечами SBER за последние пять календарных дней. Активная вкладка проверяет наличие свежего снимка для выбранного тикера примерно каждые 30 секунд. Кнопка **«Проверить данные»** в разделе **«О приложении»** читает опубликованный файл SBER на GitHub Pages.

Корневой сертификат НУЦ Минцифры **Russian Trusted Root CA** используется только в GitHub Actions. Workflow передаёт `scripts/certificates/russian-trusted-root.crt` через `NODE_EXTRA_CA_CERTS` двум процессам, которые загружают данные MOEX по HTTPS. Браузеру этот сертификат устанавливать не нужно. Источник — [PEM-файл на Госуслугах](https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt). В репозитории тот же сертификат с окончаниями строк LF.

- SHA-256 файла в репозитории — `0819977502d9aed2234830f6ffb91f82f401d3674c6e51dd19e16d8b3dbf0eb4`.
- Отпечаток SHA-256 самого сертификата (DER) — `d26d2d0231b7c39f92cc738512ba54103519e4405d68b5bd703e9788ca8ecf31`.
