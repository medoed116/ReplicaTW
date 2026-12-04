import type { Drawing, DrawingTool, LineStyle } from './model';

export function quickStyle(apply: (style: Partial<LineStyle>) => void) {
  const bar = document.getElementById('drawing-quick')!;
  const color = bar.querySelector<HTMLInputElement>('input')!;
  const width = bar.querySelector<HTMLSelectElement>('select')!;
  const template = document.querySelector<HTMLDialogElement>('#drawing-template')!;
  const load = template.querySelector<HTMLButtonElement>('[data-load]')!;
  const key = (tool: DrawingTool) => 'replicatw.drawing-template.' + tool;
  let current: Drawing | undefined;
  function saved() {
    if (!current) return;
    try {
      const style = JSON.parse(localStorage.getItem(key(current.type)) ?? 'null') as LineStyle | null;
      if (style && /^#[\da-f]{6}$/i.test(style.color) && [1, 2, 3, 4, 5].includes(style.width)
        && ['solid', 'dotted', 'dashed'].includes(style.dash)) return style;
    } catch { /* Шаблон ещё не сохранён. */ }
  }
  color.onchange = () => apply({ color: color.value });
  width.onchange = () => apply({ width: Number(width.value) });
  bar.querySelector('button')!.onclick = () => {
    load.disabled = !saved();
    template.querySelector('[role=status]')!.textContent = '';
    template.showModal();
  };
  template.querySelector<HTMLButtonElement>('[data-save]')!.onclick = () => {
    if (!current) return;
    try {
      localStorage.setItem(key(current.type), JSON.stringify(current.style));
      template.close();
    } catch { template.querySelector('[role=status]')!.textContent = 'Шаблон не удалось сохранить в браузере.'; }
  };
  load.onclick = () => {
    const style = saved();
    if (style && !current?.locked) apply(style);
    template.close();
  };
  return (line?: Drawing) => {
    current = line;
    bar.hidden = !line;
    if (!line) { if (template.open) template.close(); return; }
    color.value = line.style.color;
    bar.style.setProperty('--ink', line.style.color);
    width.value = String(line.style.width);
    color.disabled = width.disabled = line.locked;
    load.disabled = line.locked || !saved();
  };
}
