import type { Appearance } from './appearance';
import type { DrawingAlert } from './alert-rules';

export interface DrawingPoint {
  time: number;
  price: number;
}

export type MagnetMode = 'off' | 'weak' | 'strong';

export function parseMagnetMode(value: string | null): MagnetMode {
  return value === 'weak' || value === 'strong' ? value : 'off';
}

export interface LineStyle {
  color: string;
  width: number;
  dash: 'solid' | 'dashed' | 'dotted';
}

export const drawingTools = {
  'trend-line': 'Линия тренда',
  'info-line': 'Линия данных',
  'horizontal-line': 'Горизонтальная линия',
  'vertical-line': 'Вертикальная линия',
  ray: 'Луч',
  rectangle: 'Прямоугольник',
  'text-note': 'Заметка',
  text: 'Текст',
  'price-note': 'Заметка цены',
  comment: 'Комментарий',
  'extended-line': 'Удлинённая линия',
  'horizontal-ray': 'Горизонтальный луч',
  'trend-angle': 'Угол тренда',
  'rotated-rectangle': 'Вращающийся прямоугольник',
  path: 'Траектория',
  ellipse: 'Эллипс',
  brush: 'Кисть',
  'fib-retracement': 'Коррекция Фибоначчи',
  'fib-extension': 'Расширение Фибоначчи',
  channel: 'Параллельный канал',
  pitchfork: 'Вилы Эндрюса',
  ruler: 'Линейка',
  'long-position': 'Длинная позиция',
  'short-position': 'Короткая позиция',
  'range-volume': 'Профиль объёма в диапазоне',
  'elliott-impulse': 'Импульс Эллиотта 1–5',
  'elliott-correction': 'Коррекция Эллиотта ABC',
  'elliott-triangle': 'Треугольник Эллиотта ABCDE',
  'elliott-double': 'Двойная комбинация WXY',
  'elliott-triple': 'Тройная комбинация WXYXZ',
} as const;

export type DrawingTool = keyof typeof drawingTools;

interface DrawingObject {
  id: string;
  points: readonly DrawingPoint[];
  style: LineStyle;
  locked: boolean;
  label?: string;
  alert?: DrawingAlert;
  appearance?: Appearance;
  degree?: number;
  extendStart?: boolean;
  extendEnd?: boolean;
  levels?: readonly number[];
}

export type Annotation = 'text-note' | 'text' | 'price-note' | 'comment';
export function isAnnotation(tool: DrawingTool): tool is Annotation {
  return tool === 'text-note' || tool === 'text' || tool === 'price-note' || tool === 'comment';
}

export type Drawing = DrawingObject & (
  { type: Exclude<DrawingTool, Annotation> } | { type: Annotation; text: string }
);

export interface DrawingDocument {
  lines: readonly Drawing[];
  undo: readonly (readonly Drawing[])[];
  redo: readonly (readonly Drawing[])[];
}

export const defaultStyle: LineStyle = { color: '#f8bc62', width: 1, dash: 'solid' };
export const emptyDocument: DrawingDocument = { lines: [], undo: [], redo: [] };

export function createDrawing(type: Exclude<DrawingTool, Annotation>, points: readonly DrawingPoint[]): Drawing;
export function createDrawing(type: Annotation, points: readonly DrawingPoint[], text: string): Drawing;
export function createDrawing(type: DrawingTool, points: readonly DrawingPoint[], text = ''): Drawing {
  const base = { id: crypto.randomUUID(), points, style: defaultStyle, locked: false };
  return isAnnotation(type) ? { ...base, type, text } : { ...base, type };
}

export function editDocument(document: DrawingDocument, lines: readonly Drawing[]): DrawingDocument {
  return { lines, undo: [...document.undo.slice(-49), document.lines], redo: [] };
}

export function stepHistory(document: DrawingDocument, direction: 'undo' | 'redo'): DrawingDocument {
  const lines = document[direction].at(-1);
  if (!lines) return document;
  return direction === 'undo'
    ? { lines, undo: document.undo.slice(0, -1), redo: [...document.redo, document.lines] }
    : { lines, undo: [...document.undo, document.lines], redo: document.redo.slice(0, -1) };
}
