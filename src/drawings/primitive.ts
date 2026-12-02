import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive } from 'lightweight-charts';
import type { createProjection, Pixel } from './geometry';
import type { DrawingPoint, TrendLine } from './model';

function handle(context: CanvasRenderingContext2D, point: Pixel, color: string): void {
  context.beginPath();
  context.arc(point.x, point.y, 8, 0, Math.PI * 2);
  context.fillStyle = '#101721';
  context.fill();
  context.strokeStyle = color;
  context.lineWidth = 2.5;
  context.stroke();
}

interface DrawingScene {
  lines: readonly TrendLine[];
  selected?: string;
  anchor?: DrawingPoint;
}

export function createDrawingPrimitive(projection: ReturnType<typeof createProjection>, scene: () => DrawingScene) {
  let requestUpdate: (() => void) | undefined;

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      const transform = projection.transform();
      if (!transform) return;
      const { lines, selected, anchor } = scene();
      const selectedLine = lines.find(line => line.id === selected);
      target.useMediaCoordinateSpace(({ context }) => {
        context.lineCap = 'round';
        for (const line of [...lines.filter(line => line !== selectedLine), ...(selectedLine ? [selectedLine] : [])]) {
          const projected = transform.line(line);
          if (!projected) continue;
          const [a, b] = projected.segment;
          const { color, width, dash } = line.style;
          context.beginPath();
          context.strokeStyle = color;
          context.lineWidth = width;
          context.setLineDash(dash === 'dashed' ? [width * 4, width * 3] : dash === 'dotted' ? [1, width * 3] : []);
          context.moveTo(a.x, a.y);
          context.lineTo(b.x, b.y);
          context.stroke();
          if (line === selectedLine) {
            context.setLineDash([]);
            handle(context, a, line.locked ? '#9caac0' : color);
            handle(context, b, line.locked ? '#9caac0' : color);
          }
        }
        const marker = anchor && transform.point(anchor);
        if (marker) {
          context.setLineDash([]);
          handle(context, marker, '#60dfbf');
        }
      });
    },
  };

  const views: IPrimitivePaneView[] = [{ zOrder: () => 'top', renderer: () => renderer }];
  const primitive: ISeriesPrimitive = {
    attached(parameters) { requestUpdate = parameters.requestUpdate; },
    detached() { requestUpdate = undefined; },
    paneViews: () => views,
  };

  return { primitive, redraw: () => requestUpdate?.() };
}
