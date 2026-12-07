// В iOS окно с домашнего экрана может получить укороченную высоту при запуске.
export function fitStandaloneViewport() {
  if (!(navigator as Navigator & { standalone?: boolean }).standalone) return;
  const root = document.documentElement;
  const viewport = window.visualViewport;
  root.classList.add('ios-standalone');

  function resize() {
    const visible = viewport?.height ?? innerHeight;
    if (viewport && viewport.scale !== 1) return;
    const portrait = matchMedia('(orientation: portrait)').matches;
    const short = Math.min(screen.width, screen.height);
    const long = Math.max(screen.width, screen.height);
    const screenHeight = portrait ? long : short;
    const screenWidth = portrait ? short : long;
    // В отдельном полноэкранном окне используем размер экрана в CSS-пикселях.
    // Для клавиатуры и многооконного режима используем доступную область.
    const editing = document.activeElement?.matches('input, textarea, [contenteditable=true]');
    const fullWidth = Math.abs(innerWidth - screenWidth) <= 1;
    const height = fullWidth && !editing && visible >= screenHeight * 0.8 ? screenHeight : visible;
    root.style.setProperty('--standalone-height', height + 'px');
  }
  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('pageshow', resize);
  viewport?.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', resize);
  document.addEventListener('focusin', resize);
  document.addEventListener('focusout', () => requestAnimationFrame(resize));
}
