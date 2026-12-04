export function swipeToDelete(row: HTMLElement, remove: () => void) {
  const wrapper = document.createElement('div');
  wrapper.className = 'journal-swipe';
  const button = document.createElement('button');
  button.className = 'journal-delete'; button.textContent = 'Удалить';
  button.setAttribute('aria-label', 'Удалить запись журнала');
  button.onclick = remove;
  row.replaceWith(wrapper); wrapper.append(button, row);
  let start: { x: number; y: number } | undefined;
  let horizontal = false;
  row.addEventListener('pointerdown', event => {
    start = { x: event.clientX, y: event.clientY }; horizontal = false;
  });
  row.addEventListener('pointermove', event => {
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!horizontal && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { start = undefined; return; }
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
      horizontal = true; row.setPointerCapture(event.pointerId);
      row.style.transform = `translateX(${Math.min(0, Math.max(-90, dx))}px)`;
    }
  });
  row.addEventListener('pointerup', event => {
    if (start && horizontal) wrapper.toggleAttribute('data-reveal', event.clientX - start.x < -35);
    start = undefined; row.style.transform = '';
  });
  row.addEventListener('pointercancel', () => { start = undefined; row.style.transform = ''; });
}
