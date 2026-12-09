import { BreakoutStrategy } from '../chart/breakout-strategy';
import { installGerchikHistory } from './gerchik-history';
import { BounceStrategy } from '../chart/bounce-strategy';
import type { mountChart, ChartMarketState } from '../chart/candlesticks';
import { LevelEngine } from '../chart/level-engine';
import { candleStart } from '../data/aggregate';
import { findInstrument } from '../data/instruments';
import { loadMarketPage } from '../data/market';
import { priceStep } from '../drawings/price-labels';

export function installLevels(chart: ReturnType<typeof mountChart>) {
  const updateHistory = installGerchikHistory(chart);
  const breakout = document.querySelector<HTMLInputElement>('#breakout-toggle')!;
  const toggle = document.querySelector<HTMLInputElement>('#gerchik-levels')!;
  const badge = document.querySelector<HTMLElement>('#gerchik-metrics')!;
  const bounce = document.querySelector<HTMLInputElement>('#bounce-toggle')!;
  const status = document.querySelector<HTMLElement>('#bounce-status')!;
  const overlay = document.querySelector<HTMLElement>('#bounce-chart')!;
  function report(message: string) {
    status.textContent = overlay.textContent = message;
    status.hidden = overlay.hidden = !(bounce.checked || breakout.checked);
  }
  let state: ChartMarketState;
  let key = '';
  let engine: LevelEngine | undefined;
  let request: AbortController | undefined;
  const format = (n: number | null) => n === null ? '—' : n.toLocaleString('ru-RU', { maximumFractionDigits: 3 });
  function render() {
    const bar = state.candles.at(-1);
    const instrument = findInstrument(state.ticker);
    updateHistory(state, undefined, priceStep(instrument?.ticker) ?? 0);
    chart.drawSetup();
    const working = state.timeframe === '1h' || state.timeframe === '15m';
    const selected = [bounce.checked && 'отбой', breakout.checked && 'пробой'].filter(Boolean).join(' и ');
    const idle = selected ? 'Ожидание ' + selected : 'Стратегии выключены';
    report(working ? (selected ? idle + ' · загрузка данных' : idle) : selected ? idle + ' · выберите H1 или M15' : idle);
    badge.hidden = !toggle.checked;
    if ((!toggle.checked && !((bounce.checked || breakout.checked) && working)) || !bar || !instrument || !['1h','15m','5m','D'].includes(state.timeframe)) {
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
      }).catch(() => { if (!controller.signal.aborted) { key = ''; report('Данные D1 недоступны · ' + idle); badge.textContent = 'Данные D1 недоступны'; } });
      return;
    }
    if (!engine) return;
    updateHistory(state, engine, priceStep(instrument.ticker) ?? 0);
    const m = engine.snapshot(day, bar.close);
    chart.drawLevels(!toggle.checked ? [] : m.levels.filter(l => !l.isBroken).sort((a,b) => Math.abs(a.price-bar.close)-Math.abs(b.price-bar.close)).slice(0,8));
    if ((bounce.checked || breakout.checked) && working && state.candles.length >= 2) {
      const i = state.candles.length - 2;
      const closed = state.candles[i];
      const snapshot = engine.snapshot(candleStart(closed.time, 'D'), closed.close);
      const tick = priceStep(instrument.ticker) ?? 0;
      const candidates = [
        ...(bounce.checked ? BounceStrategy(state.candles, i, snapshot, tick) : []),
        ...(breakout.checked ? BreakoutStrategy(state.candles, i,
          n => engine!.snapshot(candleStart(state.candles[n].time,'D'),state.candles[n].close), tick) : []),
      ];
      const setup = candidates.find(s => s.valid) ?? candidates[0];
      chart.drawSetup(setup);
      const reasons = { CHOP:'распил', APPROACH:'резкий подход', ATR:'нет запаса ATR', NO_TARGET:'нет встречного уровня', INSUFFICIENT_RR:'R:R ниже 3' };
      report(setup ? [setup.direction, setup.rejectionReason ? reasons[setup.rejectionReason] : setup.strategy === 'BOUNCE' ? 'Отбой' : 'Пробой',
        'Entry ' + format(setup.entryPrice), 'SL ' + format(setup.stopLoss), 'TP ' + format(setup.takeProfit),
        'R:R = 1:' + format(setup.riskRewardRatio), 'ATR пройден: ' + format(setup.atrUsedPercent) + '%'].join(' · ') : 'Ожидание ' + selected);
    }
    badge.textContent = 'ATR 5/14 ' + format(m.atr5) + ' / ' + format(m.atrD1) + ' · ' + format(m.passedAtrPercent)
      + '% · остаток ' + format(m.remainingAtrPoints) + (m.atrExhausted ? ' · ход исчерпан' : '');
  }
  chart.subscribeMarketState(next => { state = next; render(); });
  toggle.onchange = bounce.onchange = breakout.onchange = render;
}
