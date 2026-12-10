import { drawingTools } from './model';
import type { DrawingPoint, DrawingTool } from './model';
import { steps } from './placement';

export const moscowInput = (time: number) => new Date((time + 10800) * 1000).toISOString().slice(0, 19);
export const inputTime = (value: string) => Date.parse(value + '+03:00') / 1000;
export const roundCoordinatePrice = (price: number) => Math.sign(price) * Math.round(Math.abs(price) * 100) / 100;
export const coordinatePriceInput = (price: number) => roundCoordinatePrice(price).toFixed(2);

export function defaultCoordinates(kind: DrawingTool, bars: readonly { time: number; close: number }[]): DrawingPoint[] {
  return steps[kind].map((_, i) => {
    const bar = bars.at(i - steps[kind].length) ?? bars[0];
    return { time: bar.time, price: bar.close };
  });
}

export function coordinateEditor() {
  const dialog = document.querySelector<HTMLDialogElement>('#coordinate-dialog')!;
  const form = dialog.querySelector('form[data-coordinates]') as HTMLFormElement;
  const fields = form.querySelector('section')!;
  let submit: ((points: DrawingPoint[]) => boolean) | undefined;
  const error = form.querySelector('[role=status]')!;
  form.onsubmit = event => {
    event.preventDefault();
    const points = Array.from(fields.querySelectorAll('fieldset'), row => ({
      time: inputTime(row.querySelector<HTMLInputElement>('[type=datetime-local]')!.value),
      price: roundCoordinatePrice(row.querySelector<HTMLInputElement>('[type=number]')!.valueAsNumber),
    }));
    if (!points.every(p => Number.isFinite(p.price) && Number.isSafeInteger(p.time)) || !submit?.(points)) {
      error.textContent = 'Проверьте координаты и порядок точек.';
      return;
    }
    dialog.close();
  };
  return (tool: DrawingTool, points: readonly DrawingPoint[], save: NonNullable<typeof submit>) => {
    submit = save;
    dialog.querySelector('h2')!.textContent = drawingTools[tool] + ' · Координаты';
    fields.replaceChildren();
    error.textContent = '';
    for (let i = 0; i < points.length; i++) {
      const row = document.createElement('fieldset');
      row.innerHTML = '<legend></legend><label>Дата и время, МСК<input type="datetime-local" step="1" required></label><label>Цена<input type="number" step="0.01" inputmode="decimal" required></label>';
      row.querySelector('legend')!.textContent = 'Точка ' + (i + 1);
      row.title = steps[tool][i] || '';
      row.querySelector('input')!.value = moscowInput(points[i].time);
      row.querySelectorAll('input')[1].value = coordinatePriceInput(points[i].price);
      fields.append(row);
    }
    dialog.showModal();
  };
}
