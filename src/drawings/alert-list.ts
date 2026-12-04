import { swipeToDelete } from './journal-delete';
import type { Instrument } from '../data/instruments';
import { drawingTools } from './model';
import type { Drawing } from './model';
import { isLevel } from './alert-rules';
import { createPriceLabelFormatter } from './price-labels';

export type AlertRow = { ticker: Instrument['ticker']; line: Drawing };
export type JournalEntry = { ticker: Instrument['ticker']; title: string; time: number; price: number; activation: string; deleted?: boolean };
const prefix = 'replicatw.alert-event.';
const memory = new Map<string, JournalEntry>();
const stamp = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: 'short', year: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function alertTitle({ ticker, line }: AlertRow) {
  const value = isLevel(line) ? createPriceLabelFormatter(ticker)(line.points[0].price) : drawingTools[line.type];
  return line.label || ticker + ' Пересечение ' + value;
}

export function hasEvent(id: string) {
  try { return memory.has(id) || localStorage.getItem(prefix + id) !== null; } catch { return memory.has(id); }
}

export function recordEvent(entry: JournalEntry) {
  memory.set(entry.activation, entry);
  try { localStorage.setItem(prefix + entry.activation, JSON.stringify(entry)); } catch { /* Журнал доступен в памяти. */ }
}

function journal(): JournalEntry[] {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix) || memory.has(key.slice(prefix.length))) continue;
      const entry = JSON.parse(localStorage.getItem(key)!) as JournalEntry;
      if (entry && typeof entry.title === 'string' && Number.isFinite(entry.time)) memory.set(entry.activation, entry);
    }
  } catch { /* Используем уже прочитанные записи. */ }
  return [...memory.values()].filter(entry => !entry.deleted).sort((a, b) => b.time - a.time);
}

export function alertList(rows: () => AlertRow[], status: (line: Drawing) => string, edit: (row: AlertRow) => void, remove: (row: AlertRow) => void) {
  const container = document.getElementById('alert-list')!;
  const input = document.querySelector<HTMLInputElement>('#alert-search')!;
  const filter = document.querySelector<HTMLSelectElement>('#alert-filter')!;
  const tabs = document.querySelectorAll<HTMLButtonElement>('#alert-tabs button');
  let log = false, managing = false;
  const manage = document.querySelector<HTMLButtonElement>('#alert-manage')!;
  const settings = document.querySelector<HTMLElement>('.alert-settings')!;
  const options = document.getElementById('alert-options')!;
  options.onclick = () => {
    settings.hidden = !settings.hidden;
    options.setAttribute('aria-expanded', String(!settings.hidden));
  };
  manage.onclick = () => {
    managing = !managing;
    manage.setAttribute('aria-pressed', String(managing));
    render();
  };
  function render() {
    const query = input.value.trim().toLocaleLowerCase('ru');
    container.replaceChildren();
    function append(title: string, ticker: string, state: string, detail: string, kind: string, action?: () => void) {
      if (![title, ticker, state, detail].join(' ').toLocaleLowerCase('ru').includes(query)) return false;
      const row = document.createElement(action ? 'button' : 'article');
      row.className = 'alert-row ' + kind;
      if (action) row.onclick = action;
      const name = document.createElement('strong');
      const meta = document.createElement('small');
      const badge = document.createElement('i');
      const label = document.createElement('span');
      name.textContent = title;
      badge.textContent = ticker[0];
      label.textContent = state;
      meta.append(badge, ticker + ' · ', label, detail ? ' · ' + detail : '');
      row.append(name, meta);
      container.append(row);
      return row;
    }
    if (log) {
      for (const entry of journal()) {
        const price = createPriceLabelFormatter(entry.ticker)(entry.price);
        const row = append(entry.title, entry.ticker, 'Сработало', price + ' · ' + stamp.format(entry.time * 1000) + ' МСК', 'triggered');
        if (row) {
          swipeToDelete(row, () => { recordEvent({ ...entry, deleted: true }); render(); });
          row.parentElement!.toggleAttribute('data-reveal', managing);
        }
      }
    } else {
      for (const row of rows().sort((a, b) => b.line.alert!.since - a.line.alert!.since)) {
        const current = status(row.line);
        const active = current === 'Включено', fired = current.startsWith('Сработало');
        const kind = active ? 'active' : fired ? 'triggered' : 'stopped';
        if (filter.value && filter.value !== kind) continue;
        const state = active ? 'Активно' : fired ? 'Остановлено — Сработало' : 'Остановлено — Вручную';
        const shown = append(alertTitle(row), row.ticker, state, fired ? current.split(' · ')[1] : '', kind, () => edit(row));
        if (shown && managing) {
          const button = document.createElement('button');
          button.className = 'remove-alert';
          button.textContent = 'Удалить оповещение';
          button.onclick = () => { if (confirm('Удалить оповещение «' + alertTitle(row) + '»?')) remove(row); };
          container.append(button);
        }
      }
    }
    if (!container.childElementCount) container.textContent = query ? 'Совпадений нет' : log ? 'Срабатываний пока нет' : 'Оповещений нет';
  }
  for (const [i, tab] of tabs.entries()) tab.onclick = () => {
    log = i === 1;
    for (const other of tabs) other.setAttribute('aria-pressed', String(other === tab));
    filter.hidden = log;
    render();
  };
  filter.onchange = input.oninput = render;
  return render;
}
