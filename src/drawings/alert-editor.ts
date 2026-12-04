import { supportsAlert } from './alert-rules';
import type { Drawing } from './model';
import { createPriceLabelFormatter } from './price-labels';
import type { Instrument } from '../data/instruments';

type Ticker = Instrument['ticker'];

interface Actions {
  place(): void;
  select(id: string): void;
  change(enabled: boolean, price?: number): void;
  status(line: Drawing): string;
  sound(): void;
  feed(ticker?: Ticker): string;
}

export function installAlertEditor(actions: Actions) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
  const toolbar = get<HTMLButtonElement>('alerts-toggle');
  const action = get<HTMLButtonElement>('drawing-alert');
  const dialog = get<HTMLDialogElement>('alerts-dialog');
  const editor = get<HTMLDialogElement>('alert-editor');
  const price = get<HTMLInputElement>('alert-price');
  const status = get('alert-state');
  const enable = get<HTMLButtonElement>('alert-enable');
  const disable = get<HTMLButtonElement>('alert-disable');
  let selected: Drawing | undefined;
  let ticker: Ticker | undefined;
  let lines: readonly Drawing[] = [];

  function open(): void {
    if (!selected || !supportsAlert(selected)) return;
    const horizontal = selected.type === 'horizontal-line';
    get('alert-price-row').hidden = !horizontal;
    get('alert-trend-description').hidden = horizontal;
    price.readOnly = selected.locked;
    price.value = horizontal ? String(selected.points[0].price) : '';
    if (!editor.open) editor.showModal();
    editStatus();
  }

  function editStatus(): void {
    if (!editor.open || !selected) return;
    const current = actions.status(selected);
    status.textContent = current;
    disable.hidden = current !== 'Включено';
    enable.textContent = current === 'Включено' ? 'Сохранить' : 'Включить';
  }

  toolbar.onclick = () => { dialog.showModal(); list(); };
  action.onclick = open;
  get<HTMLButtonElement>('alert-place').onclick = () => {
    actions.sound();
    dialog.close();
    actions.place();
  };
  disable.onclick = () => { actions.change(false); editStatus(); };
  get<HTMLFormElement>('alert-editor-form').onsubmit = event => {
    event.preventDefault();
    if (!selected) return;
    const horizontal = selected.type === 'horizontal-line';
    const raw = price.value.trim().replace(',', '.');
    const value = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : NaN;
    if (horizontal && !Number.isFinite(value)) {
      status.textContent = 'Введите цену числом.';
      return;
    }
    actions.sound();
    actions.change(true, horizontal && !selected.locked ? value : undefined);
    editor.close();
  };

  function list(): void {
    get('alert-feed-status').textContent = actions.feed(ticker);
    const container = get('alert-list');
    container.replaceChildren();
    const format = createPriceLabelFormatter(ticker);
    for (const line of lines) {
      if (!line.alert || !supportsAlert(line)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'drawing-dialog-button';
      const name = line.label || (line.type === 'horizontal-line' ? format(line.points[0].price) : 'Трендовая линия');
      button.textContent = `${name} · ${actions.status(line)}`;
      button.onclick = () => {
        dialog.close();
        actions.select(line.id);
        open();
      };
      container.append(button);
    }
  }

  return {
    open,
    render(ready: boolean, symbol: Ticker | undefined, drawings: readonly Drawing[], line?: Drawing): void {
      const changed = selected?.id !== line?.id;
      ticker = symbol;
      lines = drawings;
      selected = line;
      toolbar.disabled = !ready;
      action.hidden = !line || !supportsAlert(line);
      if (line) action.textContent = line.alert && actions.status(line) === 'Включено' ? 'Оповещение ✓' : 'Оповещение';
      if (changed && editor.open) editor.close();
      if (dialog.open) list();
      editStatus();
    },
  };
}
