import { GerchikLevelScanner, summarize } from '../chart/gerchik-scanner';
import type { LevelEngine } from '../chart/level-engine';
import type { mountChart, ChartMarketState } from '../chart/candlesticks';

export function installGerchikHistory(chart: ReturnType<typeof mountChart>) {
  const button = document.createElement('button');
  button.textContent = 'Отбои и пробои · сканер / история';
  document.querySelector('#bounce-status')!.after(button);
  const dialog = document.createElement('dialog');
  dialog.className = 'drawing-style';
  dialog.innerHTML = '<h2>Отбои и пробои</h2><form method="dialog"><button>Закрыть</button></form><p></p><div class="gerchik-trades"></div>';
  dialog.style.cssText = 'max-height:85dvh;overflow:auto;width:min(90vw,500px)';
  document.body.append(dialog);
  let state: ChartMarketState | undefined;
  let engine: LevelEngine | undefined;
  let tick = 0;
  button.onclick = () => {
    document.querySelector<HTMLDialogElement>('#strategies')!.close();
    dialog.showModal();
    const summary = dialog.querySelector('p')!;
    summary.style.whiteSpace = 'pre-line';
    const list = dialog.querySelector('.gerchik-trades')!;
    list.replaceChildren();
    if (!state || !engine || !['1h','15m'].includes(state.timeframe)) {
      summary.textContent = 'Включите уровни D1 на H1 или M15 и дождитесь загрузки.';
      return;
    }
    const trades = GerchikLevelScanner(state.candles,engine,tick);
    summary.textContent = (['BOUNCE','BREAKOUT'] as const).map(type=>{
      const s = summarize(trades,type);
      return (type === 'BOUNCE' ? 'Отбои' : 'Пробои') + ': '+s.count+' закрытых · WinRate '+s.winRate.toFixed(1)+'% · средний R:R '+s.meanRR.toFixed(2)+' · '+s.resultR.toFixed(2)+'R';
    }).join('\n') + '\nНезависимые сетапы без комиссий. При TP/SL на одной свече учитывается SL. Вход после подтверждения при касании Entry в течение 3 баров.';
    if (!trades.length) list.textContent = 'На загруженном участке сетапов нет.';
    for (const trade of trades.slice(-60).reverse()) {
      const setup = trade.setup;
      const row = document.createElement('button');
      row.style.cssText = 'display:block;width:100%;min-height:44px;text-align:left;margin:5px 0';
      if (trade.outcome === 'TP') row.classList.add('outcome-profit');
      else if (trade.outcome === 'SL') row.classList.add('outcome-stop');
      row.textContent = [new Date(state.candles[setup.bars.bpu2Index].time*1000).toLocaleString('ru-RU'),
        setup.strategy,setup.direction,setup.rejectionReason ?? trade.outcome,'R:R '+setup.riskRewardRatio?.toFixed(2)].join(' · ');
      const captured = state;
      row.onclick = () => {
        chart.drawSetup(setup);
        chart.focusCandle(captured.candles[setup.bars.bpu2Index].time);
        dialog.close();
      };
      list.append(row);
    }
  };
  return (next: ChartMarketState, loaded: LevelEngine | undefined, priceTick: number) => {
    state=next;engine=loaded;tick=priceTick;
    if (dialog.open) dialog.close();
  };
}
