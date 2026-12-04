import { waveLabel } from './degree';
import type { Pixel } from './geometry';
import type { DrawingTool } from './model';
import type { Overlay } from './measurements';

export const waveLabels = {
  'elliott-impulse': ['', '1', '2', '3', '4', '5'],
  'elliott-correction': ['', 'A', 'B', 'C'],
  'elliott-triangle': ['', 'A', 'B', 'C', 'D', 'E'],
  'elliott-double': ['', 'W', 'X', 'Y'],
  'elliott-triple': ['', 'W', 'X', 'Y', 'X', 'Z'],
} as const;

export function isWave(tool: DrawingTool): tool is keyof typeof waveLabels {
  return Object.hasOwn(waveLabels, tool);
}

export function waveSteps(labels: readonly string[]): string[] {
  return ['Укажите начало модели', ...labels.slice(1).map(label => `Конец волны ${label} правее предыдущей точки`)];
}

export function waveOverlay(tool: keyof typeof waveLabels, points: Pixel[], degree?: number): Overlay {
  const labels: Overlay['labels'] = [];
  waveLabels[tool].forEach((text, index) => {
    const point = points[index];
    if (!text || !point) return;
    const neighbor = points[index - 1] ?? points[index + 1];
    const position = neighbor && point.y > neighbor.y ? 'below' : 'above';
    labels.push({ point, text: waveLabel(text, degree), position });
  });
  return { strokes: [points], fills: [], labels };
}
