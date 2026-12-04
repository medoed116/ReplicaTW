import { drawingTools } from './model';
import type { DrawingTool } from './model';

const groups: Record<string, DrawingTool[]> = {
  'Избранное': [],
  'Инструменты': ['ruler'],
  'Линии тренда': ['trend-line', 'ray', 'info-line', 'extended-line', 'trend-angle', 'horizontal-line', 'horizontal-ray', 'vertical-line', 'channel', 'pitchfork'],
  'Ганн и Фибоначчи': ['fib-retracement', 'fib-extension'],
  'Паттерны': ['elliott-impulse', 'elliott-correction', 'elliott-triangle', 'elliott-double', 'elliott-triple'],
  'Измерение и прогнозирование': ['long-position', 'short-position', 'range-volume'],
  'Геометрические фигуры': ['brush', 'rectangle', 'rotated-rectangle', 'path', 'ellipse'],
  'Комментирование': ['text', 'text-note', 'price-note', 'comment'],
};

const icons: Record<DrawingTool, string> = {
  'trend-line': 'M5 20L21 4 M3 20a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M19 4a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
  ray: 'M4 21L23 2 M10 15a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
  'info-line': 'M2 20L20 2 M13 15h10v7H13z',
  'extended-line': 'M2 23L23 2 M6 18h3v3H6z M16 7h3v3h-3z',
  'trend-angle': 'M2 21h21 M2 21L22 2 M11 21q0 -4 -3 -6',
  'horizontal-line': 'M1 12h10m4 0h9 M11 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
  'horizontal-ray': 'M3 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M7 12h17',
  'vertical-line': 'M12 1v9m0 4v10 M10 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
  channel: 'M2 15L21 2 M5 23L24 10', pitchfork: 'M2 23L21 4 M6 13l5 5 M5 13l9 -9 M11 19l12 -12',
  rectangle: 'M3 4h18v16H3z', 'rotated-rectangle': 'M2 15L15 2l7 7L9 22z',
  ellipse: 'M2 12a10 7 0 1 0 20 0a10 7 0 1 0 -20 0', path: 'M1 19l7 -10 7 7 8 -11m-6 0h6v6',
  brush: 'M2 22q2 -10 8 -9q6 3 4 6q-2 4 -12 3 M11 12L21 2',
  text: 'M4 6V3h16v3 M12 3v18m-4 0h8', 'text-note': 'M2 2h20v14H2z M7 6h10m-5 0v7 M12 16v7',
  'price-note': 'M2 2h20v14H2z M15 5q-8 -2 -6 2l6 3q1 4 -7 2m4 -10v12 M12 16v7',
  comment: 'M3 4h12a7 7 0 0 1 0 14H8l-6 4z', ruler: 'M2 17L17 2l5 5L7 22z M12 7l3 3m-7 1l3 3',
  'fib-retracement': 'M2 4h20M5 9h17M2 15h20M5 21h17', 'fib-extension': 'M2 20L9 5l6 7 7 -10 M12 16h11m-15 5h15',
  'long-position': 'M2 4h20v17H2z M2 15h20 M12 12V6m-3 3l3 -3 3 3',
  'short-position': 'M2 4h20v17H2z M2 10h20 M12 12v6m-3 -3l3 3 3 -3',
  'range-volume': 'M2 2v21 M3 5h11m-11 4h18m-18 4h14m-14 4h19m-19 4h8',
  'elliott-impulse': 'M1 22l5 -10 3 4 6 -12 3 5 5 -8',
  'elliott-correction': 'M1 3l7 13 7 -8 8 14', 'elliott-triangle': 'M1 2l5 20 5 -15 4 10 4 -8 4 5',
  'elliott-double': 'M1 4l7 15 6 -10 8 10', 'elliott-triple': 'M1 3l5 16 5 -10 4 8 4 -7 4 12',
};

export function installCatalog(choose: (tool: DrawingTool) => void) {
  const list = document.getElementById('drawing-tool-list')!;
  const tabs = document.getElementById('drawing-groups')!;
  const search = document.querySelector<HTMLInputElement>('#drawing-search')!;
  const prefs = 'replicatw.drawings.favorites';
  let favorites = new Set<DrawingTool>();
  try { favorites = new Set(JSON.parse(localStorage.getItem(prefs) || '[]')); } catch { /* Настройки по умолчанию. */ }
  let group = 'Линии тренда';
  let selected: DrawingTool;
  function render() {
    const query = search.value.trim().toLocaleLowerCase('ru');
    for (const tab of tabs.querySelectorAll('button')) tab.setAttribute('aria-pressed', String(!query && tab.textContent === group));
    document.getElementById('drawing-utilities')!.hidden = !!query || group !== 'Инструменты';
    const tools = query ? Object.values(groups).flat().filter(t => drawingTools[t].toLocaleLowerCase('ru').includes(query))
      : group === 'Избранное' ? Object.values(groups).flat().filter(t => favorites.has(t)) : groups[group];
    list.replaceChildren();
    for (const tool of tools) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'drawing-dialog-button tool-tile';
      button.dataset.tool = tool;
      button.setAttribute('aria-pressed', String(tool === selected));
      button.title = drawingTools[tool] + ' · Удерживайте для избранного';
      button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 25 25"><path d="' + icons[tool] + '"/></svg><span></span>';
      button.lastElementChild!.textContent = drawingTools[tool];
      button.toggleAttribute('data-star', favorites.has(tool));
      const toggle = () => {
        if (favorites.has(tool)) favorites.delete(tool); else favorites.add(tool);
        try { localStorage.setItem(prefs, JSON.stringify([...favorites])); } catch { /* Выбор действует в этом сеансе. */ }
        button.toggleAttribute('data-star', favorites.has(tool));
      };
      let timer: number | undefined, held = false;
      button.onpointerdown = () => { held = false; timer = window.setTimeout(() => { toggle(); held = true; }, 550); };
      button.onpointerup = button.onpointercancel = button.onpointerleave = () => clearTimeout(timer);
      button.oncontextmenu = event => event.preventDefault();
      button.onkeydown = event => { if (event.key === 'F2') { event.preventDefault(); toggle(); render(); } };
      button.onclick = () => { if (!held) choose(tool); else render(); };
      list.append(button);
    }
    if (!tools.length) list.textContent = query ? 'Инструменты не найдены' : 'Удерживайте инструмент, чтобы добавить его в избранное.';
  }
  for (const name of Object.keys(groups)) {
    const tab = document.createElement('button');
    tab.textContent = name;
    tab.onclick = () => { group = name; search.value = ''; render(); };
    tabs.append(tab);
  }
  search.oninput = render;
  render();
  return (tool: DrawingTool) => {
    selected = tool;
    for (const item of list.querySelectorAll<HTMLElement>('[data-tool]')) item.setAttribute('aria-pressed', String(item.dataset.tool === tool));
  };
}
