import { timeframes } from '../data/instruments';
import type { Timeframe } from '../data/instruments';

export function installTimeframePicker(frame: Timeframe, choose: (value: Timeframe) => void) {
  const opener = document.querySelector<HTMLButtonElement>('#timeframe-button')!;
  const current = document.querySelector<HTMLElement>('#current-timeframe')!;
  const dialog = document.querySelector<HTMLDialogElement>('#timeframe-picker')!;
  const group = document.querySelector<HTMLElement>('#timeframes')!;
  const buttons = timeframes.map(value => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = button.dataset.frame = value;
    button.addEventListener('click', () => {
      dialog.close();
      choose(value);
    });
    group.append(button);
    return button;
  });

  function show(value: Timeframe): void {
    current.textContent = value;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.frame === value));
  }

  opener.addEventListener('click', () => {
    dialog.showModal();
    group.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  });
  show(frame);
  return show;
}
