import { fibonacciLevels, isFibonacci, parseLevels } from './fibonacci';
import { drawingTools, parseMagnetMode } from './model';
import type { Drawing, DrawingTool, LineStyle, MagnetMode } from './model';

interface Actions {
  edit(): void;
  done(): void;
  setMagnet(mode: MagnetMode): void;
  undo(): void;
  redo(): void;
  remove(): void;
  duplicate(): void;
  lock(): void;
  style(value: Partial<LineStyle>): void;
  choose(tool: DrawingTool): void;
  editNote(): void;
  label(text: string): void;
  levels(values: number[]): void;
}

interface ToolState {
  available: boolean;
  saveFailed?: boolean;
  magnet: MagnetMode;
  enabled: boolean;
  undo: boolean;
  redo: boolean;
  selected?: Drawing;
  tool: DrawingTool;
  hint: string;
}

function activate(button: HTMLButtonElement, action: () => void): void {
  let touch: PointerEvent | undefined;
  let handledAt = -Infinity;
  let suppressClick = false;
  button.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    touch = event;
    suppressClick = false;
  });
  button.addEventListener('pointerup', event => {
    if (!touch || touch.pointerId !== event.pointerId) return;
    const movement = Math.hypot(event.clientX - touch.clientX, event.clientY - touch.clientY);
    touch = undefined;
    if (button.disabled || movement > 10) return;
    handledAt = performance.now();
    suppressClick = true;
    action();
  });
  button.addEventListener('touchend', event => {
    // После открытия диалога браузер может отправить синтетический клик уже его кнопке.
    if (suppressClick) event.preventDefault();
    suppressClick = false;
  }, { passive: false });
  button.addEventListener('pointercancel', () => {
    touch = undefined;
    suppressClick = false;
  });
  button.addEventListener('click', event => {
    if (event.detail && performance.now() - handledAt < 700) return;
    action();
  });
}

export function installDrawingTools(actions: Actions) {
  const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id)! as T;
  const toolButton = get('drawing-toggle');
  const hud = get<HTMLElement>('drawing-hud');
  const hint = get<HTMLElement>('drawing-hint');
  const undo = get('drawing-undo');
  const redo = get('drawing-redo');
  const menu = get('drawing-menu');
  const magnetOptions = get<HTMLFieldSetElement>('drawing-magnet').querySelectorAll('input');
  const picker = get<HTMLDialogElement>('drawing-picker');
  const list = get<HTMLElement>('drawing-tool-list');
  const lineActions = get<HTMLElement>('drawing-line-actions');
  const dialog = get<HTMLDialogElement>('drawing-style');
  const color = get<HTMLInputElement>('drawing-color');
  const width = get<HTMLSelectElement>('drawing-width');
  const dash = get<HTMLSelectElement>('drawing-dash');
  const remove = get('drawing-delete');
  const duplicate = get('drawing-duplicate');
  const lock = get('drawing-lock');
  const editNote = get('drawing-edit-note');
  const settingsStatus = get<HTMLElement>('drawing-settings-status');
  const label = get<HTMLInputElement>('drawing-label');
  const labelSave = get('drawing-label-save');
  const fibonacci = get<HTMLElement>('drawing-fibonacci');
  const levels = get<HTMLTextAreaElement>('drawing-levels');
  const levelsError = get<HTMLElement>('drawing-levels-error');
  const levelsSave = get('drawing-levels-save');
  const levelsDefault = get('drawing-levels-default');
  let selectedDrawing: Drawing | undefined;
  const note = get<HTMLDialogElement>('drawing-note');
  const form = get<HTMLFormElement>('drawing-note-form');
  const textarea = get<HTMLTextAreaElement>('drawing-note-text');
  const noteSave = get('drawing-note-save');
  let onNoteSave: ((text: string) => void) | undefined;
  const choices = (Object.keys(drawingTools) as DrawingTool[]).map(tool => {
    if (tool === 'elliott-impulse') {
      const heading = document.createElement('h3');
      heading.textContent = 'Волны Эллиотта';
      list.append(heading);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'drawing-dialog-button';
    button.dataset.tool = tool;
    button.textContent = drawingTools[tool];
    activate(button, () => {
      picker.close();
      actions.choose(tool);
    });
    list.append(button);
    return { tool, button };
  });

  activate(get('drawing-done'), actions.done);
  activate(get('drawing-edit-mode'), () => {
    picker.close();
    actions.edit();
  });
  for (const option of magnetOptions) {
    option.addEventListener('change', () => actions.setMagnet(parseMagnetMode(option.value)));
  }
  activate(undo, actions.undo);
  activate(redo, actions.redo);
  activate(menu, () => { if (!dialog.open) { settingsStatus.textContent = ''; dialog.showModal(); } });
  activate(toolButton, () => { if (!picker.open) picker.showModal(); });
  activate(get('drawing-close'), () => dialog.close());
  activate(remove, actions.remove);
  activate(duplicate, actions.duplicate);
  activate(lock, actions.lock);
  activate(editNote, () => {
    dialog.close();
    actions.editNote();
  });
  activate(get('drawing-settings-done'), () => dialog.close());
  label.addEventListener('input', () => { settingsStatus.textContent = ''; });
  levels.addEventListener('input', () => { settingsStatus.textContent = ''; levelsError.textContent = ''; });
  activate(labelSave, () => {
    actions.label(label.value.trim());
    settingsStatus.textContent = 'Подпись применена';
  });
  activate(levelsSave, () => {
    const values = parseLevels(levels.value);
    if (!values) {
      settingsStatus.textContent = '';
      levelsError.textContent = 'Укажите от 1 до 100 чисел, по одному в строке.';
      return;
    }
    levelsError.textContent = '';
    actions.levels(values);
    levels.value = values.join('\n');
    settingsStatus.textContent = 'Уровни применены';
  });
  activate(levelsDefault, () => {
    if (!selectedDrawing) return;
    const values = [...fibonacciLevels({ ...selectedDrawing, levels: undefined })];
    actions.levels(values);
    levels.value = values.join('\n');
    levelsError.textContent = '';
    settingsStatus.textContent = 'Стандартные уровни восстановлены';
  });
  activate(get('drawing-note-cancel'), () => note.close());
  textarea.addEventListener('input', () => { noteSave.disabled = !textarea.value.trim(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = textarea.value.trim();
    if (!text || !note.open) return;
    const save = onNoteSave;
    onNoteSave = undefined;
    note.close();
    save?.(text);
  });
  color.addEventListener('change', () => actions.style({ color: color.value }));
  width.addEventListener('change', () => actions.style({ width: Number(width.value) }));
  dash.addEventListener('change', () => actions.style({ dash: dash.value as LineStyle['dash'] }));

  return {
    note(text: string, save: (value: string) => void): void {
      if (note.open) return;
      onNoteSave = save;
      textarea.value = text;
      noteSave.disabled = !text;
      note.showModal();
    },
    closeNote(): void {
      onNoteSave = undefined;
      if (note.open) note.close();
    },
    render(state: ToolState): void {
      toolButton.disabled = !state.available;
      toolButton.toggleAttribute('data-active', state.enabled);
      toolButton.title = state.enabled ? drawingTools[state.tool] : 'Инструменты рисования';
      for (const option of magnetOptions) option.checked = option.value === state.magnet;
      hud.hidden = !state.enabled;
      hint.textContent = state.hint;
      choices.forEach(({ tool, button }) => button.setAttribute('aria-pressed', String(tool === state.tool)));
      undo.disabled = !state.undo;
      redo.disabled = !state.redo;
      const line = state.selected;
      menu.disabled = !line;
      lineActions.hidden = !state.enabled || !line;
      if (!state.available && picker.open) picker.close();
      if (!state.enabled || !line) {
        if (dialog.open) dialog.close();
        selectedDrawing = undefined;
        return;
      }
      if (selectedDrawing?.id !== line.id || selectedDrawing.label !== line.label) {
        label.value = line.label ?? '';
      }
      if (selectedDrawing?.id !== line.id || selectedDrawing.levels !== line.levels) {
        levels.value = isFibonacci(line) ? fibonacciLevels(line).join('\n') : '';
        levelsError.textContent = '';
      }
      selectedDrawing = line;
      if (state.saveFailed) settingsStatus.textContent = 'Изменения применены, но не сохранены в браузере';
      fibonacci.hidden = !isFibonacci(line);
      label.disabled = labelSave.disabled = levels.disabled = levelsSave.disabled = levelsDefault.disabled = line.locked;
      lock.textContent = line.locked ? 'Снять блок' : 'Блок';
      lock.title = line.locked ? 'Разблокировать' : 'Заблокировать';
      lock.setAttribute('aria-label', lock.title);
      lock.setAttribute('aria-pressed', String(line.locked));
      remove.disabled = width.disabled = dash.disabled = color.disabled = line.locked;
      get('drawing-style-title').textContent = drawingTools[line.type];
      editNote.hidden = line.type !== 'text-note';
      editNote.disabled = line.locked;
      color.value = line.style.color;
      width.value = String(line.style.width);
      dash.value = line.style.dash;
    },
  };
}
