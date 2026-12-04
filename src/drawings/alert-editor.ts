import { alertList } from './alert-list';
import type { AlertRow } from './alert-list';
import { isLevel, supportsAlert } from './alert-rules';
import type { Drawing } from './model';
import type { Instrument } from '../data/instruments';

type Ticker = Instrument['ticker'];

interface Actions {
  place(): void;
  select(id: string): void;
  rows(): AlertRow[];
  remove(row: AlertRow): void;
  change(row: AlertRow, enabled: boolean, price?: number): void;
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
  let target: AlertRow | undefined;

  function open(row = selected && ticker ? { line: selected, ticker } : undefined): void {
    if (!row || !supportsAlert(row.line)) return;
    target = row;
    const selected = row.line;
    const horizontal = isLevel(selected);
    get('alert-editor-title').textContent = row.ticker + ' · Оповещение';
    get('alert-trend-description').textContent = selected.type === 'trend-line'
      && !selected.extendStart && !selected.extendEnd ? 'Сигнал при пересечении отрезка между двумя точками.'
      : selected.type === 'channel' ? 'Сигнал при пересечении любой границы канала.' : 'Сигнал при пересечении линии.';
    get('alert-price-row').hidden = !horizontal;
    get('alert-trend-description').hidden = horizontal;
    price.readOnly = selected.locked;
    price.value = horizontal ? String(selected.points[0].price) : '';
    if (!editor.open) editor.showModal();
    editStatus();
  }

  function editStatus(): void {
    if (!editor.open || !target) return;
    const current = actions.status(target.line);
    status.textContent = current;
    disable.hidden = current !== 'Включено';
    enable.textContent = current === 'Включено' ? 'Сохранить' : 'Включить';
  }

  toolbar.onclick = () => { dialog.showModal(); get('alert-feed-status').textContent = actions.feed(ticker); list(); };
  action.onclick = () => open();
  get<HTMLButtonElement>('alert-place').onclick = () => {
    actions.sound();
    dialog.close();
    actions.place();
  };
  disable.onclick = () => { if (target) actions.change(target, false); editStatus(); };
  get<HTMLFormElement>('alert-editor-form').onsubmit = event => {
    event.preventDefault();
    if (!target) return;
    const selected = target.line;
    const horizontal = isLevel(selected);
    const raw = price.value.trim().replace(',', '.');
    const value = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : NaN;
    if (horizontal && !Number.isFinite(value)) {
      status.textContent = 'Введите цену числом.';
      return;
    }
    actions.sound();
    actions.change(target, true, horizontal && !selected.locked ? value : undefined);
    editor.close();
  };

  const list = alertList(actions.rows, actions.status, row => {
    if (row.ticker === ticker) actions.select(row.line.id);
    open(row);
  }, actions.remove);

  return {
    open,
    render(ready: boolean, symbol: Ticker | undefined, line?: Drawing): void {
      ticker = symbol;
      selected = line;
      toolbar.disabled = !ready;
      action.hidden = !line || !supportsAlert(line);
      if (line) action.textContent = line.alert && actions.status(line) === 'Включено' ? 'Сигнал ✓' : 'Сигнал';
      if (editor.open && target) {
        const latest = actions.rows().find(row => row.line.id === target?.line.id && row.ticker === target?.ticker);
        if (latest) target = latest;
        else if (selected?.id !== target.line.id || ticker !== target.ticker) editor.close();
      }
      if (dialog.open) get('alert-feed-status').textContent = actions.feed(ticker);
      if (dialog.open) list();
      editStatus();
    },
  };
}
