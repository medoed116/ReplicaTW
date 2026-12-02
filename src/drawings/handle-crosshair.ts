import { CrosshairMode } from 'lightweight-charts';
import type { IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitiveAxisView } from 'lightweight-charts';
import type { createProjection } from './geometry';
import type { DrawingPoint } from './model';

export function mountHandleCrosshair(chart: IChartApi, series: ISeriesApi<'Candlestick'>, projection: ReturnType<typeof createProjection>) {
  let anchor: DrawingPoint | undefined;
  let previousMode = chart.options().crosshair.mode;
  let previousMinWidth = chart.options().rightPriceScale.minimumWidth;

  function position() {
    return anchor && projection.transform()?.point(anchor);
  }

  function guides(pricePane: boolean): IPrimitivePaneView[] {
    const renderer: IPrimitivePaneRenderer = {
      draw(target) {
        const point = position();
        if (!point) return;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          context.save();
          context.lineWidth = 1;
          context.strokeStyle = '#b6bdc9';
          context.setLineDash([6, 5]);
          context.beginPath();
          context.moveTo(point.x, 0);
          context.lineTo(point.x, mediaSize.height);
          if (pricePane) {
            context.moveTo(0, point.y);
            context.lineTo(mediaSize.width, point.y);
          }
          context.stroke();
          context.restore();
        });
      },
    };
    return [{ zOrder: () => 'top', renderer: () => anchor ? renderer : null }];
  }

  const priceLabel: ISeriesPrimitiveAxisView = {
    coordinate: () => -10000,
    fixedCoordinate: () => position()?.y,
    visible: () => !!anchor,
    text: () => anchor ? series.priceFormatter().format(anchor.price) : '',
    textColor: () => '#f3f5f8',
    backColor: () => '#303948',
  };
  const labels = [priceLabel];
  const priceViews = guides(true);
  const volumeViews = guides(false);
  series.attachPrimitive({ paneViews: () => priceViews, priceAxisViews: () => labels });
  chart.panes()[1].attachPrimitive({ paneViews: () => volumeViews });

  return (point?: DrawingPoint): void => {
    const wasVisible = !!anchor;
    anchor = point;
    if (wasVisible === !!point) return;
    if (point) {
      previousMode = chart.options().crosshair.mode;
      previousMinWidth = chart.options().rightPriceScale.minimumWidth;
      // Скрытие штатного курсора может сузить шкалу и сдвинуть свечи под пальцем.
      chart.applyOptions({
        crosshair: { mode: CrosshairMode.Hidden },
        rightPriceScale: { minimumWidth: chart.priceScale('right').width() },
      });
    } else {
      chart.clearCrosshairPosition();
      chart.applyOptions({
        crosshair: { mode: previousMode },
        rightPriceScale: { minimumWidth: previousMinWidth },
      });
    }
  };
}
