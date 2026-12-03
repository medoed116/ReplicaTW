import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, UTCTimestamp } from 'lightweight-charts';
import { priceBins } from '../data/footprint';
import type { Level } from '../data/footprint';

const quantity = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });

export function footprintLayer(chart: IChartApi, series: ISeriesApi<'Candlestick'>) {
  let bars = new Map<number, Level[]>();
  let step = 0.01;
  let redraw: (() => void) | undefined;
  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      if (!bars.size) return;
      const scale = chart.timeScale();
      const visible = scale.getVisibleRange();
      if (!visible || typeof visible.from !== 'number' || typeof visible.to !== 'number') return;
      const from = visible.from, to = visible.to;
      const spacing = scale.options().barSpacing;
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        ctx.font = '10px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const [time, levels] of bars) {
          if (time < from || time > to) continue;
          const x = scale.timeToCoordinate(time as UTCTimestamp);
          const p = levels[0][0];
          const y = series.priceToCoordinate(p);
          const next = series.priceToCoordinate(p + step);
          if (x === null || y === null || next === null || next === y) continue;
          const ticks = Math.max(1, Math.ceil(13 / Math.abs(y - next)));
          const height = ticks * Math.abs(y - next);
          const bins = priceBins(levels, step, ticks);
          const peak = Math.max(...Array.from(bins.values(), ([, s, b, u]) => s + b + u));
          const width = Math.max(1, spacing * 0.91);
          for (const [low, sell, buy, unknown] of bins.values()) {
            const center = series.priceToCoordinate(low + (ticks - 1) * step / 2);
            if (center === null || center + height / 2 < 0 || center - height / 2 > mediaSize.height) continue;
            const top = center - height / 2;
            const columns = unknown ? [sell, buy, unknown] : [sell, buy];
            const cell = width / columns.length;
            columns.forEach((volume, i) => {
              const left = x - width / 2 + i * cell;
              const rgb = ['186,68,86', '27,148,120', '109,119,139'][i];
              ctx.fillStyle = 'rgba(' + rgb + ',' + (0.2 + 0.78 * Math.sqrt(volume / peak)) + ')';
              ctx.fillRect(left, top, cell, Math.max(1, height - 1));
              if (cell >= 23) {
                ctx.fillStyle = '#fff';
                ctx.fillText(quantity.format(volume), left + cell / 2, center, cell - 2);
              }
            });
            if (sell + buy + unknown === peak && width > 8) {
              ctx.strokeStyle = '#e8c075';
              ctx.strokeRect(x - width / 2 + 0.5, top + 0.5, width - 1, height - 1);
            }
          }
        }
      });
    },
  };
  const primitive: ISeriesPrimitive = {
    attached(params) { redraw = params.requestUpdate; },
    paneViews: () => [{ renderer: () => renderer, zOrder: () => 'normal' }],
  };
  series.attachPrimitive(primitive);
  return (data: Map<number, Level[]>, tick: number) => {
    bars = data;
    step = tick;
    redraw?.();
  };
}
