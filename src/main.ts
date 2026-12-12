import { installIndicatorMenu } from './ui/indicator-menu';
import { fitStandaloneViewport } from "./ui/standalone-viewport";
import { moscowTimeZone } from './data/moscow-time';
import { clearCandleCache } from './data/market-storage';
import { installBackup } from './storage/backup';
import { installDebugPanel } from './ui/debug-panel';
import { installMarketScreen } from './ui/market-screen';
import { installMoexCheck } from './ui/moex-check';
import './ui/styles.css';
import './ui/debug-panel.css';
import './ui/moex-check.css';
import './ui/market.css';
import './ui/chart-header.css';
import './ui/compact.css';
import './ui/ticker-search.css';
import './ui/drawings.css';
import './ui/alerts.css';
import './ui/landscape.css';
import './ui/candle-countdown.css';
import './ui/drawing-sheets.css';
import drawingDialogs from './ui/drawing-dialogs.html?raw';

document.getElementById('drawing-dialogs')!.insertAdjacentHTML('afterend', drawingDialogs);

document.querySelector<HTMLButtonElement>('#clear-candle-cache')!.addEventListener('click', async () => {
  if (!window.confirm('Очистить кэш свечей?')) return;
  const button = document.querySelector<HTMLButtonElement>('#clear-candle-cache')!;
  button.disabled = true;
  const cleared = await clearCandleCache();
  document.querySelector<HTMLElement>('#clear-candle-cache-status')!.textContent = cleared
    ? 'Кэш свечей очищен.' : 'Не удалось очистить кэш свечей.';
  button.disabled = false;
});

void fetch(import.meta.env.BASE_URL + 'data/data-report.json', { cache: 'no-store' })
  .then(response => {
    if (!response.ok) throw new Error('Отчёт недоступен');
    return response.json() as Promise<{ builtAt: string; skipped: unknown[]; stale: { ticker: string }[] }>;
  })
  .then(report => {
    if (!Number.isFinite(Date.parse(report.builtAt)) || !Array.isArray(report.skipped) || !Array.isArray(report.stale)) {
      throw new Error('Некорректный отчёт');
    }
    const time = new Intl.DateTimeFormat('ru-RU', { timeZone: moscowTimeZone, hour: '2-digit', minute: '2-digit' })
      .format(new Date(report.builtAt));
    const tickers = report.stale.map(item => item.ticker).join(', ') || 'нет';
    document.querySelector<HTMLElement>('#data-report-status')!.textContent =
      `Последняя сборка: ${time} МСК, пропущено свечей: ${report.skipped.length}, тикеры с устаревшими данными: ${tickers}`;
  })
  .catch(() => {
    document.querySelector<HTMLElement>('#data-report-status')!.textContent = 'Последняя сборка: отчёт недоступен.';
  });

fitStandaloneViewport();
installBackup();
installDebugPanel();
installMoexCheck();

document.querySelector<HTMLSpanElement>('#version')!.textContent = __APP_VERSION__;
const buildTime = document.querySelector<HTMLTimeElement>('#build-time')!;
buildTime.dateTime = __BUILD_TIME__;
buildTime.textContent = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscowTimeZone,
  dateStyle: 'short',
  timeStyle: 'short',
}).format(new Date(__BUILD_TIME__)) + ' МСК';

void import('./chart/candlesticks').then(({ mountChart }) => {
  installMarketScreen(mountChart(document.querySelector<HTMLElement>('#chart')!));
  installIndicatorMenu();
});

import './ui/theme.css';

import './ui/indicator-menu.css';
