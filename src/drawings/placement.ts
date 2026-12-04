import type { DrawingPoint, DrawingTool } from './model';
import type { Transform } from './shapes';
import { isWave, waveLabels, waveSteps } from './elliott';

export const steps: Record<DrawingTool, string[]> = {
  'trend-line': ['Коснитесь начала линии', 'Коснитесь конца линии'],
  'info-line': ['Укажите начало измерения', 'Укажите конец измерения'],
  'horizontal-line': ['Коснитесь нужного уровня цены'],
  'vertical-line': ['Коснитесь нужного момента'],
  ray: ['Коснитесь начала луча', 'Укажите направление луча'],
  rectangle: ['Коснитесь первого угла', 'Коснитесь противоположного угла'],
  'horizontal-ray': ['Укажите начало луча'],
  'extended-line': ['Укажите первую точку', 'Укажите вторую точку'],
  'trend-angle': ['Укажите вершину угла', 'Укажите направление'],
  'rotated-rectangle': ['Укажите первый угол', 'Конец стороны', 'Укажите ширину'],
  ellipse: ['Укажите начало оси', 'Укажите конец оси', 'Укажите ширину эллипса'],
  path: ['Касайтесь точек траектории, затем нажмите «Завершить»'],
  text: ['Укажите место текста'],
  'price-note': ['Коснитесь нужной цены'],
  comment: ['Укажите место комментария'],
  'text-note': ['Коснитесь места для заметки'],
  brush: ['Проведите пальцем по графику'],
  'fib-retracement': ['Укажите начало движения', 'Укажите конец движения'],
  'fib-extension': ['Укажите начало движения', 'Укажите конец движения', 'Укажите конец коррекции'],
  channel: ['Укажите начало границы', 'Укажите конец границы', 'Укажите вторую границу'],
  pitchfork: ['Укажите начальный разворот', 'Укажите второй разворот правее первого', 'Укажите третий разворот правее второго'],
  ruler: ['Укажите начало измерения', 'Укажите конец измерения'],
  'long-position': ['Укажите цену входа', 'Укажите цель выше входа', 'Укажите стоп ниже входа'],
  'short-position': ['Укажите цену входа', 'Укажите цель ниже входа', 'Укажите стоп выше входа'],
  'elliott-impulse': waveSteps(waveLabels['elliott-impulse']),
  'elliott-correction': waveSteps(waveLabels['elliott-correction']),
  'elliott-triangle': waveSteps(waveLabels['elliott-triangle']),
  'elliott-double': waveSteps(waveLabels['elliott-double']),
  'elliott-triple': waveSteps(waveLabels['elliott-triple']),
  'range-volume': ['Укажите первую свечу диапазона', 'Укажите другую свечу диапазона'],
};

export function validAnchors(tool: DrawingTool, points: readonly DrawingPoint[], transform?: Transform): boolean {
  const [a, b, c] = points;
  if (!b) return true;
  if (tool === 'path') {
    return points.every((p, i) => !i || p.time !== points[i - 1].time || p.price !== points[i - 1].price);
  }
  if ((tool === 'ellipse' || tool === 'rotated-rectangle') && c && transform) {
    const p = transform.point(a), q = transform.point(b), r = transform.point(c);
    return !!p && !!q && !!r && Math.abs((q.x-p.x)*(r.y-p.y) - (q.y-p.y)*(r.x-p.x)) > 0.01;
  }
  if (isWave(tool)) return points.every((point, i) => !i || point.time > points[i - 1].time);
  if (tool === 'range-volume') return a.time !== b.time;
  if (tool === 'pitchfork') {
    if (b.time <= a.time || (c && c.time <= b.time)) return false;
    if (!c || !transform) return true;
    const p = transform.point(a), q = transform.point(b), r = transform.point(c);
    return !!p && !!q && !!r && Math.abs((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)) > 0.01;
  }
  if (tool === 'long-position') return b.price > a.price && (!c || c.price < a.price);
  if (tool === 'short-position') return b.price < a.price && (!c || c.price > a.price);
  if (tool === 'fib-retracement' || tool === 'fib-extension') return a.price !== b.price;
  if (tool === 'rectangle') return a.price !== b.price && a.time !== b.time;
  if (tool === 'channel') {
    if (a.time === b.time) return false;
    if (c && transform) {
      const p = transform.point(a), q = transform.point(b), r = transform.point(c);
      if (!p || !q || !r) return false;
      const offset = r.y - p.y - (q.y - p.y) * (r.x - p.x) / (q.x - p.x);
      return Math.abs(offset) >= 1;
    }
  }
  return a.price !== b.price || a.time !== b.time;
}
