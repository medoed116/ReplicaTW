import { elderHistory } from '../chart/elder-signals';
import type { ElderOscillator, ElderOutcome } from '../chart/elder-signals';
import type { mountChart, ChartMarketState } from '../chart/candlesticks';

const markerKey = 'pricesketch.elder.chart-markers';
const labels: Record<ElderOutcome, string> = { tp: 'TP +1,5R', sl: 'SL', 'in-progress': 'В работе', 'not-activated': 'Не активирован' };

export function installElderHistory(
  dialog: HTMLDialogElement,
  chart: ReturnType<typeof mountChart>,
  oscillator: () => ElderOscillator,
  filterFlat: () => boolean,
): (state: ChartMarketState) => void {
  const panel = document.createElement('section');
  panel.className = 'elder-history';
  panel.dataset.panel = 'history';
  panel.hidden = true;
  panel.innerHTML = `<p class="elder-diagnostics" role="status"></p>
    <label class="elder-markers"><input type="checkbox"> Показывать сигналы на графике</label>
    <p class="elder-history-summary"></p>
    <small class="elder-history-note">Max R — ход по экстремумам свечей до SL или конца данных; порядок внутри свечи неизвестен.</small>
    <ul class="elder-history-list"></ul>`;
  dialog.append(panel);
  const diagnostics = panel.querySelector<HTMLElement>('.elder-diagnostics')!;
  const summary = panel.querySelector<HTMLElement>('.elder-history-summary')!;
  const list = panel.querySelector<HTMLUListElement>('.elder-history-list')!;
  const checkbox = panel.querySelector<HTMLInputElement>('input')!;
  try { checkbox.checked = localStorage.getItem(markerKey) === 'true'; } catch { /* Используется значение по умолчанию. */ }
  checkbox.addEventListener('change', () => {
    try { localStorage.setItem(markerKey, String(checkbox.checked)); } catch { /* Выбор действует до закрытия страницы. */ }
    if (!checkbox.checked) chart.setElderMarkers([]);
  });

  return state => {
    const result = elderHistory(state.candles, oscillator(), 30, filterFlat());
    const oscName = oscillator() === 'stochastic' ? 'Stochastic' : 'Force Index';
    const oscValue = result.oscillatorValue === undefined ? '—' : result.oscillatorValue.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
    const frame = state.ticker ? `${state.ticker} · ${state.timeframe}` : state.timeframe;
    diagnostics.textContent = `${frame} · Свечей: ${state.candles.length} · Экран 1: ${result.screen1} · ${oscName}: ${oscValue}${result.ready ? '' : ` · Прогрев ${state.candles.length}/${result.warmup}`}${result.flatFiltered ? ' · Сигнал отфильтрован: боковик' : ''}`;
    diagnostics.classList.toggle('elder-diagnostics-filtered', result.flatFiltered);
    const tp = result.events.filter(event => event.outcome === 'tp').length;
    const sl = result.events.filter(event => event.outcome === 'sl').length;
    const potentials = result.events.flatMap(event => event.maxR === undefined ? [] : [event.maxR]);
    const average = potentials.length ? potentials.reduce((sum, value) => sum + value, 0) / potentials.length : undefined;
    const formatR = (value?: number) => value === undefined ? '—' : `${value.toFixed(2)}R`;
    summary.textContent = `${result.events.length} сигналов · TP ${tp} · SL ${sl} · Max R ср. ${formatR(average)} · макс. ${formatR(potentials.length ? Math.max(...potentials) : undefined)}`;
    list.replaceChildren();
    for (const event of [...result.events].reverse()) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `elder-history-row elder-${event.side}${event.outcome === 'tp' ? ' outcome-profit' : event.outcome === 'sl' ? ' outcome-stop' : ''}`;
      const time = new Date(event.candleTime * 1000).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      button.innerHTML = `<span><strong>${event.status}</strong><small>${time}</small></span><span>Вход ${event.entry!.toLocaleString('ru-RU')} · Стоп ${event.stop!.toLocaleString('ru-RU')}</span><b>${labels[event.outcome]}${event.maxR === undefined ? '' : ` · ${formatR(event.maxR)}`}</b>`;
      button.addEventListener('click', () => chart.focusCandle(event.candleTime));
      item.append(button);
      list.append(item);
    }
    if (checkbox.checked) chart.setElderMarkers(result.events.map(event => ({
      time: event.candleTime, side: event.side, early: event.status === 'EARLY BUY',
    })));
  };
}
