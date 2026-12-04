import { installWheelPicker } from './wheel-picker';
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
    button.dataset.frame = value;
    const names = { '1m': '1 минута', '5m': '5 минут', '10m': '10 минут', '15m': '15 минут', '30m': '30 минут',
      '1h': '1 час', '3h': '3 часа', '4h': '4 часа', D: '1 день', W: '1 неделя', M: '1 месяц' };
    button.textContent = names[value];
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

  installWheelPicker(opener, () => buttons.map(b => ({ value: b.dataset.frame!, label: b.textContent! })),
    () => current.textContent!, value => choose(value as Timeframe));
  opener.addEventListener('click', () => {
    dialog.showModal();
    group.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  });
  show(frame);
  return show;
}
