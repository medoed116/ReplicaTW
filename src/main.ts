import { installDebugPanel } from './ui/debug-panel';
import './ui/styles.css';
import './ui/debug-panel.css';

installDebugPanel();

document.querySelector<HTMLSpanElement>('#version')!.textContent = __APP_VERSION__;
const buildTime = document.querySelector<HTMLTimeElement>('#build-time')!;
buildTime.dateTime = __BUILD_TIME__;
buildTime.textContent = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
}).format(new Date(__BUILD_TIME__));

void import('./chart/candlesticks').then(({ mountChart }) => {
  mountChart(document.querySelector<HTMLElement>('#chart')!);
});
