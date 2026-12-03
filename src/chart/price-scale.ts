import type { IChartApi } from 'lightweight-charts';

export function installPriceScaleControls(chart: IChartApi, button: HTMLButtonElement) {
  const element = chart.chartElement();
  const scale = chart.priceScale('right');
  let drawing = false;
  let axisTouch: number | undefined;
  let axisMouse = false;

  function onAxis(x: number, y: number): boolean {
    const { top, right } = element.getBoundingClientRect();
    const width = scale.width();
    return width > 0 && x >= right - width && x < right && y >= top && y < top + chart.paneSize().height;
  }

  function sync(): void {
    const auto = scale.options().autoScale;
    button.setAttribute('aria-pressed', String(auto));
    chart.applyOptions({ handleScroll: {
      horzTouchDrag: !drawing,
      pressedMouseMove: !drawing,
      vertTouchDrag: axisTouch !== undefined || (!drawing && !auto),
    } });
  }

  element.addEventListener('touchstart', event => {
    const touch = event.touches[0];
    if (event.touches.length !== 1 || !onAxis(touch.clientX, touch.clientY)) return;
    // Lightweight Charts использует один флаг для вертикального жеста на шкале и в области свечей.
    axisTouch = touch.identifier;
    sync();
  }, { capture: true, passive: true });

  function endTouch(event: TouchEvent): void {
    if (axisTouch === undefined || Array.from(event.touches).some(touch => touch.identifier === axisTouch)) return;
    axisTouch = undefined;
    sync();
  }

  // Библиотека завершает жест и обрабатывает двойное касание на documentElement.
  window.addEventListener('touchend', endTouch, { passive: true });
  window.addEventListener('touchcancel', endTouch, { passive: true });
  element.addEventListener('mousedown', event => {
    axisMouse = event.button === 0 && onAxis(event.clientX, event.clientY);
  });
  window.addEventListener('mouseup', event => {
    if (!axisMouse || event.button !== 0) return;
    axisMouse = false;
    sync();
  });
  window.addEventListener('blur', () => {
    if (axisTouch === undefined && !axisMouse) return;
    axisTouch = undefined;
    axisMouse = false;
    sync();
  });
  button.addEventListener('click', () => {
    scale.setAutoScale(!scale.options().autoScale);
    sync();
  });

  return {
    setDrawingMode(enabled: boolean): void {
      drawing = enabled;
      sync();
    },
    showMarket(reset: boolean): void {
      button.disabled = false;
      if (reset && !scale.options().autoScale) {
        scale.setAutoScale(true);
        sync();
      }
    },
  };
}
