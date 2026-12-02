export interface DrawingPoint {
  time: number;
  price: number;
}

export interface LineStyle {
  color: string;
  width: number;
  dash: 'solid' | 'dashed' | 'dotted';
}

export interface TrendLine {
  id: string;
  type: 'trend-line';
  points: readonly [DrawingPoint, DrawingPoint];
  style: LineStyle;
  locked: boolean;
}

export interface DrawingDocument {
  lines: readonly TrendLine[];
  undo: readonly (readonly TrendLine[])[];
  redo: readonly (readonly TrendLine[])[];
}

export const defaultStyle: LineStyle = { color: '#f8bc62', width: 2, dash: 'solid' };
export const emptyDocument: DrawingDocument = { lines: [], undo: [], redo: [] };

export function editDocument(document: DrawingDocument, lines: readonly TrendLine[]): DrawingDocument {
  return { lines, undo: [...document.undo.slice(-49), document.lines], redo: [] };
}

export function stepHistory(document: DrawingDocument, direction: 'undo' | 'redo'): DrawingDocument {
  const lines = document[direction].at(-1);
  if (!lines) return document;
  return direction === 'undo'
    ? { lines, undo: document.undo.slice(0, -1), redo: [...document.redo, document.lines] }
    : { lines, undo: [...document.undo, document.lines], redo: document.redo.slice(0, -1) };
}
