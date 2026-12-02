import type { LineStyle, TrendLine } from './model';

interface Actions {
  toggle(): void;
  undo(): void;
  redo(): void;
  remove(): void;
  duplicate(): void;
  lock(): void;
  style(value: Partial<LineStyle>): void;
}

interface ToolState {
  available: boolean;
  enabled: boolean;
  undo: boolean;
  redo: boolean;
  selected?: TrendLine;
  hint: string;
}

function activate(button: HTMLButtonElement, action: () => void): void {
  let touch: PointerEvent | undefined;
  let handledAt = -Infinity;
  button.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') touch = event;
  });
  button.addEventListener('pointerup', event => {
    if (!touch || touch.pointerId !== event.pointerId) return;
    const movement = Math.hypot(event.clientX - touch.clientX, event.clientY - touch.clientY);
    touch = undefined;
    if (button.disabled || movement > 10) return;
    handledAt = performance.now();
    action();
  });
  button.addEventListener('pointercancel', () => { touch = undefined; });
  button.addEventListener('click', event => {
    if (event.detail && performance.now() - handledAt < 700) return;
    action();
  });
}

export function installDrawingTools(actions: Actions) {
  const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id)! as T;
  const toggle = get('drawing-toggle');
  const hud = get<HTMLElement>('drawing-hud');
  const hint = get<HTMLElement>('drawing-hint');
  const undo = get('drawing-undo');
  const redo = get('drawing-redo');
  const menu = get('drawing-menu');
  const lineActions = get<HTMLElement>('drawing-line-actions');
  const dialog = get<HTMLDialogElement>('drawing-style');
  const color = get<HTMLInputElement>('drawing-color');
  const width = get<HTMLSelectElement>('drawing-width');
  const dash = get<HTMLSelectElement>('drawing-dash');
  const remove = get('drawing-delete');
  const duplicate = get('drawing-duplicate');
  const lock = get('drawing-lock');

  activate(toggle, actions.toggle);
  activate(undo, actions.undo);
  activate(redo, actions.redo);
  activate(menu, () => { if (!dialog.open) dialog.showModal(); });
  activate(get('drawing-close'), () => dialog.close());
  activate(remove, actions.remove);
  activate(duplicate, actions.duplicate);
  activate(lock, actions.lock);
  color.addEventListener('change', () => actions.style({ color: color.value }));
  width.addEventListener('change', () => actions.style({ width: Number(width.value) }));
  dash.addEventListener('change', () => actions.style({ dash: dash.value as LineStyle['dash'] }));

  return {
    render(state: ToolState): void {
      toggle.disabled = !state.available;
      toggle.setAttribute('aria-pressed', String(state.enabled));
      toggle.title = state.available ? 'Режим рисования' : 'Рисование доступно на графике ReplicaTW';
      hud.hidden = !state.enabled;
      hint.textContent = state.hint;
      undo.disabled = !state.undo;
      redo.disabled = !state.redo;
      const line = state.selected;
      menu.disabled = !line;
      lineActions.hidden = !state.enabled || !line;
      if (!state.enabled || !line) {
        if (dialog.open) dialog.close();
        return;
      }
      lock.textContent = line.locked ? 'Разблокировать' : 'Заблокировать';
      lock.setAttribute('aria-pressed', String(line.locked));
      remove.disabled = width.disabled = dash.disabled = color.disabled = line.locked;
      color.value = line.style.color;
      width.value = String(line.style.width);
      dash.value = line.style.dash;
    },
  };
}
