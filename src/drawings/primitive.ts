import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive } from 'lightweight-charts';
import type { createProjection, Pixel } from './geometry';
import type { Drawing, DrawingPoint } from './model';
import { noteFont, noteLineHeight, notePadding, projectShape, shapeHandles } from './shapes';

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
          const projected = projectShape(line, transform);
          if (!projected) continue;
          const { note, path } = projected;
          const { color, width, dash } = line.style;
          context.strokeStyle = color;
          context.lineWidth = width;
          context.setLineDash(dash === 'dashed' ? [width * 4, width * 3] : dash === 'dotted' ? [1, width * 3] : []);
          if (note) {
            const { x, y } = note.origin;
            context.fillStyle = '#151e2b';
            context.fillRect(x, y, note.width, note.height);
            context.strokeRect(x, y, note.width, note.height);
            context.fillStyle = '#edf2fa';
            context.font = noteFont;
            context.textBaseline = 'top';
            note.rows.forEach((row, index) => {
              context.fillText(row, x + notePadding, y + notePadding + index * noteLineHeight);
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
          if (line === selectedLine) {
            context.setLineDash([]);
            for (const point of shapeHandles(projected)) handle(context, point, line.locked ? '#9caac0' : color);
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
