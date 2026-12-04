import { timeframes } from '../data/instruments';
import type { Timeframe } from '../data/instruments';
import type { Drawing } from './model';

export interface Appearance {
  prices?: boolean;
  fontSize?: number;
  textAlign?: 'start' | 'center' | 'end';
  frames?: readonly Timeframe[];
}

export function validAppearance(value: unknown) {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object') return false;
  const a = value as Appearance;
  return (a.prices === undefined || typeof a.prices === 'boolean')
    && (a.fontSize === undefined || [10, 12, 14, 16, 20, 24].includes(a.fontSize))
    && (a.textAlign === undefined || ['start','center','end'].includes(a.textAlign))
    && (a.frames === undefined || (Array.isArray(a.frames) && a.frames.length > 0 && a.frames.every(f => timeframes.includes(f))));
}

export function appearanceEditor(change: (patch: Appearance) => void) {
  const root = document.querySelector<HTMLElement>('#drawing-appearance')!;
  const price = root.querySelector<HTMLInputElement>('#drawing-prices')!;
  const size = root.querySelector<HTMLSelectElement>('#drawing-font')!;
  const align = root.querySelector<HTMLSelectElement>('#drawing-align')!;
  const frames = root.querySelector<HTMLElement>('#drawing-frames')!;
  price.onchange = () => change({ prices: price.checked });
  size.onchange = () => change({ fontSize: Number(size.value) });
  align.onchange = () => change({ textAlign: align.value as Appearance['textAlign'] });
  const controls = timeframes.map(frame => {
    const label = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.onchange = () => {
      const selected = timeframes.filter((_, i) => controls[i].checked);
      if (selected.length) change({ frames: selected });
      else { check.checked = true; frames.querySelector('[role=status]')!.textContent = 'Выберите хотя бы один таймфрейм.'; }
    };
    label.append(check, frame);
    frames.append(label);
    return check;
  });
  return (line: Drawing) => {
    const a = line.appearance;
    price.checked = !!a?.prices;
    size.value = String(a?.fontSize ?? 12);
    align.value = a?.textAlign ?? 'start';
    price.disabled = size.disabled = align.disabled = line.locked;
    frames.querySelector('[role=status]')!.textContent = '';
    controls.forEach((check, i) => {
      check.checked = a?.frames?.includes(timeframes[i]) ?? true;
      check.disabled = line.locked;
    });
  };
}
