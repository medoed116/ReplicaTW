import { distance, distanceToLine, hitRadius, rayEnd } from './geometry';
import type { createProjection, Pixel } from './geometry';
import { isWave, waveOverlay } from './elliott';
import { figureOverlay } from './figure-overlay';
import { infoLine } from './info-line';
import type { Drawing, MagnetMode } from './model';
import { measurement } from './measurements';
import type { Overlay } from './measurements';
import { steps, validAnchors } from './placement';
import { pitchfork } from './pitchfork';
import { rangeVolume } from './volume-profile';

export type Transform = NonNullable<ReturnType<ReturnType<typeof createProjection>['transform']>>;

interface Note {
  origin: Pixel;
  width: number;
  height: number;
  rows: string[];
  font: string;
  lineHeight: number;
}

interface Shape {
  drawing: Drawing;
  anchors: Pixel[];
  path: readonly Pixel[];
  note?: Note;
  overlay?: Overlay;
}

export interface DrawingTarget {
  shape: Shape;
  handle?: number;
}

export const notePadding = 7;
let noteContext: CanvasRenderingContext2D | null;

function layoutNote(anchor: Pixel, text: string, size: Transform['size'], fontSize = 13): Note {
  noteContext ??= document.createElement('canvas').getContext('2d');
  const font = fontSize + 'px system-ui, sans-serif';
  const lineHeight = fontSize + 4;
  if (noteContext) noteContext.font = font;
  const measure = (line: string) => noteContext?.measureText(line).width ?? line.length * 8;
  const rows: string[] = [];
  for (const paragraph of text.split('\n')) {
    let row = '';
    for (const character of paragraph) {
      if (row && measure(row + character) > 150) {
        rows.push(row);
        row = '';
      }
      row += character;
    }
    rows.push(row);
  }
  if (rows.length > 6) rows.splice(5, rows.length - 5, '…');
  const width = Math.ceil(Math.max(...rows.map(measure))) + 2 * notePadding;
  const height = rows.length * lineHeight + 2 * notePadding;
  let x = anchor.x + 8;
  let y = anchor.y - 8;
  if (anchor.x >= 0 && anchor.x <= size.width && anchor.y >= 0 && anchor.y <= size.height) {
    if (x + width > size.width) x = Math.max(0, anchor.x - width - 8);
    y = Math.max(0, Math.min(size.height - height, y));
  }
  return {
    origin: { x, y }, width, height, rows, font, lineHeight,
  };
}

export function projectShape(drawing: Drawing, transform: Transform): Shape | undefined {
  if (drawing.type === 'path' ? drawing.points.length < 2 : drawing.type !== 'brush' && drawing.points.length !== steps[drawing.type].length) return undefined;
  const anchors = drawing.points.map(transform.point);
  if (anchors.some(point => point === undefined)) return undefined;
  const points = anchors.filter(point => point !== undefined);
  const [start, end] = points;
  if (!start) return undefined;
  const { width, height } = transform.size;
  const base = { drawing, anchors: points };
  if (isWave(drawing.type)) return { ...base, path: [], overlay: waveOverlay(drawing.type, points, drawing.degree) };
  switch (drawing.type) {
    case 'trend-angle':
    case 'path':
    case 'ellipse':
    case 'rotated-rectangle':
      return { ...base, path: [], overlay: figureOverlay(drawing, points) };
    case 'trend-line':
      return { ...base, path: [drawing.extendStart ? rayEnd(end, start, width, height) : start,
        drawing.extendEnd ? rayEnd(start, end, width, height) : end] };
    case 'extended-line':
      return { ...base, path: [rayEnd(end, start, width, height), rayEnd(start, end, width, height)] };
    case 'horizontal-ray':
      return { ...base, path: [start, { x: Math.max(width, start.x), y: start.y }] };
    case 'info-line':
      return { ...base, path: [], overlay: infoLine(drawing.points, points, transform) };
    case 'pitchfork':
      return { ...base, path: [], overlay: pitchfork(points, transform.size) };
    case 'range-volume':
      return { ...base, path: [], overlay: rangeVolume(drawing, points, transform) };
    case 'fib-retracement':
    case 'fib-extension':
    case 'channel':
    case 'ruler':
    case 'long-position':
    case 'short-position':
      return { ...base, path: [], overlay: measurement(drawing, points, transform) };
    case 'horizontal-line':
      return { ...base, path: [{ x: 0, y: start.y }, { x: width, y: start.y }] };
    case 'vertical-line':
      return { ...base, path: [{ x: start.x, y: 0 }, { x: start.x, y: height }] };
    case 'ray':
      return end ? { ...base, path: [start, rayEnd(start, end, width, height)] } : undefined;
    case 'rectangle':
      return end ? {
        ...base, path: [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }, start],
      } : undefined;
    case 'price-note': {
      const text = [transform.formatPriceLabel(drawing.points[0].price), drawing.text].filter(Boolean).join(' · ');
      return { ...base, path: [], note: layoutNote(start, text, transform.size, drawing.appearance?.fontSize) };
    }
    case 'comment':
    case 'text':
    case 'text-note':
      return { ...base, path: [], note: layoutNote(start, drawing.text, transform.size, drawing.appearance?.fontSize) };
    default:
      return { ...base, path: points };
  }
}

export function shapeHandles(shape: Shape): readonly Pixel[] {
  return shape.drawing.type === 'brush' ? [] : shape.anchors;
}

function hitsShape(point: Pixel, shape: Shape): boolean {
  const { path, note } = shape;
  if (note) {
    const dx = point.x - note.origin.x;
    const dy = point.y - note.origin.y;
    return dx >= -hitRadius && dx <= note.width + hitRadius && dy >= -hitRadius && dy <= note.height + hitRadius;
  }
  if (shape.drawing.type === 'rectangle') {
    const [a, b] = shape.anchors;
    if (point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x)
      && point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y)) return true;
  }
  const strokes = shape.overlay?.strokes ?? [path];
  if (strokes.some(stroke => stroke.some((end, index) =>
    index > 0 && distanceToLine(point, stroke[index - 1], end) <= hitRadius))) return true;
  return shape.overlay?.fills.some(({ corners }) => {
    let inside = false;
    for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
      const a = corners[i], b = corners[j];
      if ((a.y > point.y) !== (b.y > point.y)
        && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }) ?? false;
}

export function pickShape(
  drawings: readonly Drawing[], selected: string | undefined, point: Pixel, transform: Transform,
): DrawingTarget | undefined {
  function hit(drawing: Drawing): DrawingTarget | undefined {
    const shape = projectShape(drawing, transform);
    if (!shape) return undefined;
    let best = hitRadius;
    let handle: number | undefined;
    shapeHandles(shape).forEach((anchor, index) => {
      const radius = distance(anchor, point);
      if (radius > best) return;
      best = radius;
      handle = index;
    });
    if (handle !== undefined || hitsShape(point, shape)) return { shape, handle };
  }

  const current = drawings.find(drawing => drawing.id === selected);
  const selectedHit = current && hit(current);
  if (selectedHit) return selectedHit;
  for (let i = drawings.length - 1; i >= 0; i--) {
    if (drawings[i] === current) continue;
    const target = hit(drawings[i]);
    if (target) return target;
  }
  return undefined;
}

export function translateDrawing(
  { shape, handle }: DrawingTarget, transform: Transform, dx: number, dy: number, magnet: MagnetMode = 'off',
): Drawing {
  const { drawing, anchors } = shape;
  const points = drawing.points.map((point, index) => {
    if (handle !== undefined && handle !== index) return point;
    const anchor = anchors[index];
    const pixel = { x: anchor.x + dx, y: anchor.y + dy };
    if (handle !== undefined) {
      pixel.x = Math.max(0, Math.min(transform.size.width - 1, pixel.x));
      pixel.y = Math.max(0, Math.min(transform.size.height - 1, pixel.y));
    }
    const moved = transform.unproject(pixel, handle === undefined ? 'off' : magnet);
    if (!moved) return point;
    if (drawing.type === 'horizontal-line') return { time: point.time, price: moved.price };
    if (drawing.type === 'vertical-line') return { time: moved.time, price: point.price };
    if (drawing.type === 'range-volume') return { time: transform.snapBarTime(moved.time), price: point.price };
    return moved;
  });
  if ((handle !== undefined || drawing.type === 'range-volume' || isWave(drawing.type))
    && !validAnchors(drawing.type, points, transform)) return drawing;
  return { ...drawing, points };
}
