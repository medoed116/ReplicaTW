import type { IChartApi, ISeriesApi, IPrimitivePaneView } from 'lightweight-charts';
import { candleCloseTime, formatCandleCountdown, remainingCandleSeconds } from '../data/candle-close';
import type { CandleSession } from '../data/candle-close';
import type { Timeframe } from '../data/instruments';
import type { MoexCandle } from '../data/moex';

export function installCandleCountdown(container: HTMLElement, chart: IChartApi, series: ISeriesApi<'Candlestick'>) {
  const badge = document.createElement('div');
  badge.className = 'candle-countdown';
  badge.hidden = true;
  const price = document.createElement('span');
  const remaining = document.createElement('span');
  remaining.className = 'candle-countdown-time';
  remaining.setAttribute('role', 'timer');
  remaining.setAttribute('aria-label', 'До закрытия свечи');
  badge.append(price, remaining);
  container.append(badge);

  const scale = chart.priceScale('right');
  let active: { candle: MoexCandle; close: number; session: CandleSession } | undefined;
  let counting = false;
  let timer: number | undefined;

  function position(): void {
    if (!counting || !active) {
      badge.hidden = true;
      return;
    }
    const y = series.priceToCoordinate(active.candle.close);
    const height = chart.paneSize().height;
    badge.hidden = y === null || y < 0 || y >= height;
    if (badge.hidden || y === null) return;
    const top = Math.min(height - badge.offsetHeight, y - price.offsetHeight / 2 - 2);
    badge.style.top = `${Math.max(0, top)}px`;
    badge.style.minWidth = `${Math.max(0, scale.width() - 1)}px`;
  }

  // Во время прокрутки, масштабирования и смены ориентации метка следует за ценой на шкале.
  const renderer = { draw: position };
  const views: IPrimitivePaneView[] = [{ zOrder: () => 'top', renderer: () => renderer }];
  series.attachPrimitive({ paneViews: () => views });

  function tick(): void {
    window.clearTimeout(timer);
    const now = Date.now();
    const seconds = !document.hidden && active
      ? remainingCandleSeconds(active.candle.time, active.close, active.session, now) : 0;
    if (counting !== (seconds > 0)) {
      counting = seconds > 0;
      series.applyOptions({ lastValueVisible: !counting });
    }
    if (counting) {
      remaining.textContent = formatCandleCountdown(seconds);
      timer = window.setTimeout(tick, 1000 - now % 1000);
    }
    position();
  }

  document.addEventListener('visibilitychange', tick);

  return (candle: MoexCandle, frame: Timeframe, session: CandleSession): void => {
    active = { candle, close: candleCloseTime(candle.time, frame), session };
    price.textContent = series.priceFormatter().format(candle.close);
    badge.dataset.direction = candle.close >= candle.open ? 'up' : 'down';
    tick();
  };
}
