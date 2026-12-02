import type { IChartApi } from 'lightweight-charts';
import { distance, distanceToLine, hitRadius } from './geometry';
import type { createProjection, Pixel, ProjectedLine } from './geometry';
import type { DrawingPoint, TrendLine } from './model';

interface Actions {
  active(): boolean;
  lines(): readonly TrendLine[];
  selected(): string | undefined;
  select(id: string): void;
  tap(point: DrawingPoint): void;
  preview(line?: TrendLine): void;
  move(line: TrendLine): void;
}

interface Drag {
  target: ProjectedLine;
  handle?: 0 | 1;
}

interface Gesture {
  id: number;
  start: Pixel;
  drag?: Drag;
  moved: boolean;
  draft?: TrendLine;
}

export function installDrawingInput(
  element: HTMLElement, chart: IChartApi, projection: ReturnType<typeof createProjection>, actions: Actions,
) {
  let gesture: Gesture | undefined;

  function pixel(event: PointerEvent): Pixel {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function inside({ x, y }: Pixel): boolean {
    const { width, height } = chart.paneSize();
    return x >= 0 && x <= width && y >= 0 && y <= height;
  }

  function cancel(): void {
    if (!gesture) return;
    const { id } = gesture;
    gesture = undefined;
    if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    actions.preview();
  }

  element.addEventListener('touchstart', event => {
    // Одиночным касанием управляет редактор. Два пальца остаются у шкалы графика.
    if (actions.active() && event.touches.length === 1) event.stopPropagation();
  }, { capture: true, passive: true });

  element.addEventListener('pointerdown', event => {
    if (!actions.active()) return;
    if (gesture) {
      cancel();
      return;
    }
    if (!event.isPrimary || event.button !== 0) return;
    const start = pixel(event);
    if (!inside(start)) return;
    const transform = projection.transform();
    if (!transform) return;
    const visible = actions.lines().map(line => transform.line(line)).filter(line => line !== undefined);
    const selected = visible.find(target => target.line.id === actions.selected());
    let handle: 0 | 1 | undefined;
    if (selected) {
      const first = distance(start, selected.segment[0]);
      const last = distance(start, selected.segment[1]);
      if (Math.min(first, last) <= hitRadius) handle = first <= last ? 0 : 1;
    }

    const target = handle !== undefined ? selected :
      [selected, ...visible.reverse()].find(line => line && distanceToLine(start, line.segment) <= hitRadius);
    if (target) actions.select(target.line.id);
    gesture = { id: event.pointerId, start, moved: false, drag: target ? { target, handle } : undefined };
    element.setPointerCapture(event.pointerId);
  }, true);

  element.addEventListener('pointermove', event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const point = pixel(event);
    if (!gesture.moved && distance(point, gesture.start) < 4) return;
    gesture.moved = true;

    const drag = gesture.drag;
    const transform = projection.transform();
    if (!drag || drag.target.line.locked || !transform) return;
    const { line, segment } = drag.target;
    const dx = point.x - gesture.start.x;
    const dy = point.y - gesture.start.y;
    const translate = (index: 0 | 1) => {
      if (drag.handle !== undefined && drag.handle !== index) return line.points[index];
      return transform.unproject({ x: segment[index].x + dx, y: segment[index].y + dy });
    };
    const first = translate(0);
    const last = translate(1);
    if (!first || !last) return;
    gesture.draft = { ...line, points: [first, last] };
    actions.preview(gesture.draft);
  }, true);

  element.addEventListener('pointerup', event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const { moved, drag, draft, start } = gesture;
    cancel();
    if (draft) {
      actions.move(draft);
    } else if (!moved && !drag && distance(pixel(event), start) < 4 && inside(pixel(event))) {
      const point = projection.transform()?.unproject(pixel(event));
      if (point) actions.tap(point);
    }
  }, true);

  for (const type of ['pointercancel', 'lostpointercapture']) {
    element.addEventListener(type, event => {
      if ((event as PointerEvent).pointerId === gesture?.id) cancel();
    }, true);
  }
  return { cancel };
}
