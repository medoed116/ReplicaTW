import type { ISeriesApi, ISeriesPrimitive } from 'lightweight-charts';

export function indicatorLabel(
  series: ISeriesApi<'Candlestick' | 'Histogram' | 'Line'>,
  labels: () => string[],
): () => void {
  let refresh: (() => void) | undefined;
  const primitive: ISeriesPrimitive = {
    attached(parameters) { refresh = parameters.requestUpdate; },
    detached() { refresh = undefined; },
    paneViews: () => [{
      zOrder: () => 'top',
      renderer: () => ({
        draw(target) {
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            const texts = labels();
            if (!texts.length) return;
            context.save();
            context.font = '11px system-ui, sans-serif';
            context.textBaseline = 'top';
            context.fillStyle = '#c4d0e2';
            let x = 8;
            let y = 5;
            for (const text of texts) {
              const width = context.measureText(text).width;
              if (x + width > mediaSize.width - 8 && x > 8) { x = 8; y += 15; }
              if (y + 12 > mediaSize.height) break;
              context.fillText(text, x, y, Math.max(1, mediaSize.width - x - 4));
              x += width + 12;
            }
            context.restore();
          });
        },
      }),
    }],
  };
  series.attachPrimitive(primitive);
  return () => refresh?.();
}
