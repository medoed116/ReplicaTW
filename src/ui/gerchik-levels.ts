import type { mountChart, ChartMarketState } from '../chart/candlesticks';
import { LevelEngine } from '../chart/level-engine';
import { candleStart } from '../data/aggregate';
import { findInstrument } from '../data/instruments';
import { loadMarketPage } from '../data/market';
import { priceStep } from '../drawings/price-labels';

export function installLevels(chart: ReturnType<typeof mountChart>) {
  const toggle = document.querySelector<HTMLInputElement>('#gerchik-levels')!;
  const badge = document.querySelector<HTMLElement>('#gerchik-metrics')!;
  let state: ChartMarketState;
  let key = '';
  let engine: LevelEngine | undefined;
  let request: AbortController | undefined;
  const format = (n: number | null) => n === null ? '—' : n.toLocaleString('ru-RU', { maximumFractionDigits: 3 });
  function render() {
    const bar = state.candles.at(-1);
    const instrument = findInstrument(state.ticker);
    badge.hidden = !toggle.checked;
    if (!toggle.checked || !bar || !instrument || !['1h','15m','5m','D'].includes(state.timeframe)) {
      request?.abort(); key = ''; engine = undefined;
      chart.drawLevels([]);
      badge.textContent = 'Уровни D1 · выберите 5m, 15m, 1h или D';
      return;
    }
    const day = candleStart(bar.time, 'D');
    const next = instrument.ticker + '/' + day;
    if (next !== key) {
      request?.abort(); key = next; engine = undefined;
      const controller = request = new AbortController();
      chart.drawLevels([]); badge.textContent = 'Загрузка D1…';
      void loadMarketPage(instrument, 'D', 0, controller.signal).then(page => {
        if (controller.signal.aborted) return;
        engine = new LevelEngine(page.candles, priceStep(instrument.ticker) ?? 0);
        render();
      }).catch(() => { if (!controller.signal.aborted) { key = ''; badge.textContent = 'Данные D1 недоступны'; } });
      return;
    }
    if (!engine) return;
    const m = engine.snapshot(day, bar.close);
    chart.drawLevels(m.levels.filter(l => !l.isBroken).sort((a,b) => Math.abs(a.price-bar.close)-Math.abs(b.price-bar.close)).slice(0,8));
    badge.textContent = 'ATR 5/14 ' + format(m.atr5) + ' / ' + format(m.atrD1) + ' · ' + format(m.passedAtrPercent)
      + '% · остаток ' + format(m.remainingAtrPoints) + (m.atrExhausted ? ' · ход исчерпан' : '');
  }
  chart.subscribeMarketState(next => { state = next; render(); });
  toggle.onchange = render;
}
