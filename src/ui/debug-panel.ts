import { describeError, installNetworkLog } from './network-log';

type EntryKind = 'error' | 'network';

interface Entry {
  kind: EntryKind;
  message: string;
  time: Date;
}

const limit = 50;
const clock = new Intl.DateTimeFormat('ru-RU', { timeStyle: 'medium' });

function renderEntry({ kind, message, time }: Entry): HTMLLIElement {
  const row = document.createElement('li');
  row.className = `debug-entry debug-${kind}`;
  const meta = document.createElement('p');
  meta.className = 'debug-entry-meta';
  meta.textContent = `${clock.format(time)} · ${kind === 'error' ? 'Ошибка' : 'Сеть'}`;
  const detail = document.createElement('p');
  detail.className = 'debug-entry-message';
  detail.textContent = message;
  row.append(meta, detail);
  return row;
}

export function installDebugPanel(): void {
  const trigger = document.querySelector<HTMLButtonElement>('#debug-toggle')!;
  const panel = document.querySelector<HTMLDialogElement>('#debug-panel')!;
  const list = document.querySelector<HTMLOListElement>('#debug-entries')!;
  const empty = document.querySelector<HTMLParagraphElement>('#debug-empty')!;
  const entries: Entry[] = [];

  function record(kind: EntryKind, message: string): void {
    const entry = { kind, message, time: new Date() };
    entries.unshift(entry);
    if (entries.length > limit) entries.pop();

    if (panel.open) {
      empty.hidden = true;
      list.prepend(renderEntry(entry));
      if (list.children.length > limit) list.lastElementChild?.remove();
    }
  }

  trigger.addEventListener('click', () => {
    list.replaceChildren(...entries.map(renderEntry));
    list.scrollTop = 0;
    empty.hidden = entries.length > 0;
    panel.showModal();
  });

  const previous = window.onerror;
  window.onerror = (...args) => {
    const [message, source, line, column] = args;
    const location = source ? ` (${source}:${line ?? 0}:${column ?? 0})` : '';
    record('error', `${typeof message === 'string' ? message : message.type}${location}`);
    return previous?.apply(window, args);
  };

  window.addEventListener('unhandledrejection', (event) => {
    record('error', `Промис без обработчика · ${describeError(event.reason)}`);
  });

  installNetworkLog((message) => record('network', message));
}
