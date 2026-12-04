import type { Pixel } from './geometry';
import type { Drawing } from './model';
import type { Overlay } from './measurements';

export function figureOverlay(drawing: Drawing, points: Pixel[]): Overlay {
  const [a, b, c] = points;
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length, uy = dy / length;
  const overlay: Overlay = { strokes: [], labels: [], fills: [] };
  if (drawing.type === 'trend-angle') {
    const angle = Math.atan2(-dy, dx);
    const radius = Math.min(24, length / 2);
    const arc = Array.from({ length: 25 }, (_, i) => ({
      x: a.x + radius * Math.cos(angle * i / 24), y: a.y - radius * Math.sin(angle * i / 24),
    }));
    overlay.strokes.push([a, b], [a, { x: a.x + radius + 6, y: a.y }], arc);
    overlay.labels.push({ point: b, text: Math.round(angle * 10) / 10 + '°' });
    return overlay;
  }
  if (drawing.type === 'path') {
    const end = points.at(-1)!, prev = points.at(-2)!;
    const angle = Math.atan2(end.y - prev.y, end.x - prev.x);
    const head = (offset: number) => ({
      x: end.x - 9 * Math.cos(angle + offset), y: end.y - 9 * Math.sin(angle + offset),
    });
    overlay.strokes.push(points, [head(0.48), end, head(-0.48)]);
    return overlay;
  }
  const offset = (c.y - a.y) * ux - (c.x - a.x) * uy;
  let corners: Pixel[];
  if (drawing.type === 'ellipse') {
    corners = Array.from({ length: 96 }, (_, i) => {
      const angle = 2 * Math.PI * i / 96;
      const along = length / 2 * Math.cos(angle), across = offset * Math.sin(angle);
      return { x: (a.x + b.x) / 2 + along * ux - across * uy, y: (a.y + b.y) / 2 + along * uy + across * ux };
    });
  } else {
    const opposite = (p: Pixel) => ({ x: p.x - uy * offset, y: p.y + ux * offset });
    corners = [a, b, opposite(b), opposite(a)];
  }
  overlay.strokes.push([...corners, corners[0]]);
  overlay.fills.push({ corners, color: drawing.style.color });
  return overlay;
}
