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
  'trend-line': 'Трендовая линия',
  'info-line': 'Линия с данными',
  'horizontal-line': 'Горизонтальная линия',
  'vertical-line': 'Вертикальная линия',
  ray: 'Луч',
  rectangle: 'Прямоугольник',
  'text-note': 'Текстовая заметка',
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
  levels?: readonly number[];
}

export type Drawing = DrawingObject & (
  { type: Exclude<DrawingTool, 'text-note'> } | { type: 'text-note'; text: string }
);

export interface DrawingDocument {
  lines: readonly Drawing[];
  undo: readonly (readonly Drawing[])[];
  redo: readonly (readonly Drawing[])[];
}

export const defaultStyle: LineStyle = { color: '#f8bc62', width: 2, dash: 'solid' };
export const emptyDocument: DrawingDocument = { lines: [], undo: [], redo: [] };

export function createDrawing(type: Exclude<DrawingTool, 'text-note'>, points: readonly DrawingPoint[]): Drawing;
export function createDrawing(type: 'text-note', points: readonly DrawingPoint[], text: string): Drawing;
export function createDrawing(type: DrawingTool, points: readonly DrawingPoint[], text = ''): Drawing {
  const base = { id: crypto.randomUUID(), points, style: defaultStyle, locked: false };
  return type === 'text-note' ? { ...base, type, text } : { ...base, type };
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
