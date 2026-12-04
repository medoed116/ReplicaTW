import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive } from 'lightweight-charts';
import type { createProjection, Pixel } from './geometry';
import { isWave } from './elliott';
import type { Drawing, DrawingPoint } from './model';
import { paintOverlay } from './measurements';
import { notePadding, projectShape, shapeHandles } from './shapes';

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
  lines: readonly Drawing[];
  selected?: string;
  anchors: readonly DrawingPoint[];
  alertStatus?: (line: Drawing) => string;
}

export function createDrawingPrimitive(projection: ReturnType<typeof createProjection>, scene: () => DrawingScene) {
  let requestUpdate: (() => void) | undefined;

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      const transform = projection.transform();
      if (!transform) return;
      const { lines, selected, anchors, alertStatus } = scene();
      const selectedLine = lines.find(line => line.id === selected);
      target.useMediaCoordinateSpace(({ context }) => {
        context.lineCap = 'round';
        for (const line of [...lines.filter(line => line !== selectedLine), ...(selectedLine ? [selectedLine] : [])]) {
          const projected = projectShape(line, transform);
          if (!projected) continue;
          const { note, path } = projected;
          const { color, width, dash } = line.style;
          context.strokeStyle = color;
          context.lineWidth = width;
          context.setLineDash(dash === 'dashed' ? [width * 4, width * 3] : dash === 'dotted' ? [1, width * 3] : []);
          if (projected.overlay) {
            paintOverlay(context, projected.overlay, transform.size,
              isWave(line.type) || line.type === 'fib-retracement' || line.type === 'fib-extension');
          } else if (note) {
            const { x, y } = note.origin;
            if (line.type !== 'text') {
              const anchor = projected.anchors[0];
              context.beginPath();
              context.moveTo(anchor.x, anchor.y);
              context.lineTo(x + notePadding, y + note.height / 2);
              context.stroke();
              context.beginPath();
              context.roundRect(x, y, note.width, note.height, line.type === 'comment' ? 12 : 3);
              context.fillStyle = '#242427';
              context.fill();
              context.stroke();
            }
            context.fillStyle = line.type === 'text' ? color : '#edf2fa';
            context.font = note.font;
            context.textBaseline = 'top';
            note.rows.forEach((row, index) => {
              context.fillText(row, x + notePadding, y + notePadding + index * note.lineHeight);
            });
          } else if (path.length > 1) {
            context.beginPath();
            context.moveTo(path[0].x, path[0].y);
            const corners = line.type === 'rectangle' ? path.slice(1, -1) : path.slice(1);
            for (const point of corners) context.lineTo(point.x, point.y);
            if (line.type === 'rectangle') {
              context.closePath();
              context.save();
              context.globalAlpha = 0.12;
              context.fillStyle = color;
              context.fill();
              context.restore();
            }
            if (line.type === 'brush' && line === selectedLine) {
              context.save();
              context.globalAlpha = 0.5;
              context.strokeStyle = line.locked ? '#9caac0' : '#60dfbf';
              context.lineWidth = width + 4;
              context.setLineDash([]);
              context.stroke();
              context.restore();
            }
            context.stroke();
          }
          if (line.label && projected.anchors[0]) {
            const first = projected.anchors[0], last = projected.anchors.at(-1)!;
            const fraction = line.appearance?.textAlign === 'end' ? 1 : line.appearance?.textAlign === 'center' ? 0.5 : 0;
            const x = first.x + fraction * (last.x - first.x), y = first.y + fraction * (last.y - first.y);
            if (x >= 0 && x <= transform.size.width && y >= 0 && y <= transform.size.height) {
              context.save();
              context.fillStyle = color;
              const font = line.appearance?.fontSize ?? 12;
              context.font = font + 'px system-ui, sans-serif';
              context.textAlign = fraction === 1 ? 'right' : fraction ? 'center' : 'left';
              context.textBaseline = 'bottom';
              context.fillText(line.label, x, Math.max(font, y - 4));
              context.restore();
            }
          }
          if (line.alert && alertStatus) {
            const anchor = [...(path.length ? path : projected.anchors)].reverse().find(point => point.y >= 10 && point.y < transform.size.height && point.x >= 0);
            if (anchor) {
              const active = alertStatus(line) === 'Включено';
              context.font = '11px system-ui, sans-serif';
              context.textBaseline = 'bottom';
              context.fillStyle = active ? '#85dfcf' : '#aab6c8';
              const text = active ? '● Оповещение' : '○ Оповещение';
              const x = Math.max(3, Math.min(anchor.x + 5, transform.size.width - context.measureText(text).width - 6));
              context.fillText(text, x, anchor.y - 4);
            }
          }
          if (line === selectedLine) {
            context.setLineDash([]);
            for (const point of shapeHandles(projected)) handle(context, point, line.locked ? '#9caac0' : color);
          }
        }
        const markers = anchors.map(transform.point).filter(point => point !== undefined);
        context.setLineDash([]);
        if (markers.length > 1) {
          context.beginPath();
          context.strokeStyle = '#60dfbf';
          context.lineWidth = 1;
          context.moveTo(markers[0].x, markers[0].y);
          for (const point of markers.slice(1)) context.lineTo(point.x, point.y);
          context.stroke();
        }
        for (const marker of markers) handle(context, marker, '#60dfbf');
      });
    },
  };

  const views: IPrimitivePaneView[] = [{ zOrder: () => 'top', renderer: () => renderer }];
  const primitive: ISeriesPrimitive = {
    attached(parameters) { requestUpdate = parameters.requestUpdate; },
    detached() { requestUpdate = undefined; },
    paneViews: () => views,
    priceAxisViews() {
      const transform = projection.transform();
      if (!transform) return [];
      return scene().lines.filter(line => line.appearance?.prices).flatMap(line =>
        [...new Set(line.points.map(point => point.price))].flatMap(price => {
          const y = transform.priceY(price);
          if (y === null || y < 0 || y >= transform.size.height) return [];
          return [{ coordinate: () => y, text: () => transform.formatPriceLabel(price),
            textColor: () => '#101014', backColor: () => line.style.color }];
        }));
    },
  };

  return { primitive, redraw: () => requestUpdate?.() };
}
