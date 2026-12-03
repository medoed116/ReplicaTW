import type { IChartApi } from 'lightweight-charts';
import { distance } from './geometry';
import type { createProjection, Pixel } from './geometry';
import { createDrawing } from './model';
import type { Drawing, DrawingPoint, DrawingTool, MagnetMode } from './model';
import { pickShape, translateDrawing } from './shapes';
import type { DrawingTarget, Transform } from './shapes';

interface Actions {
  active(): boolean;
  magnet(): MagnetMode;
  tool(): DrawingTool;
  canSelect(): boolean;
  lines(): readonly Drawing[];
  selected(): string | undefined;
  select(id: string): void;
  tap(point: DrawingPoint): void;
  preview(drawing?: Drawing, handlePoint?: DrawingPoint): void;
  finish(drawing: Drawing): void;
}

interface Gesture {
  id: number;
  start: Pixel;
  target?: DrawingTarget;
  moved: boolean;
  draft?: Drawing;
  brush?: { origin: Drawing; points: DrawingPoint[]; last: Pixel };
}

export function installDrawingInput(
  element: HTMLElement, chart: IChartApi, projection: ReturnType<typeof createProjection>, actions: Actions,
) {
  let gesture: Gesture | undefined;

  function pixel(event: Pick<PointerEvent, 'clientX' | 'clientY'>): Pixel {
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

  function update(active: Gesture, point: Pixel, transform: Transform): void {
    if (!active.moved && distance(point, active.start) < 4) return;
    active.moved = true;
    const { brush, target } = active;
    if (brush) {
      const { width, height } = transform.size;
      const clamped = { x: Math.max(0, Math.min(width, point.x)), y: Math.max(0, Math.min(height, point.y)) };
      if (distance(clamped, brush.last) < 3) return;
      const value = transform.unproject(clamped);
      if (!value) return;
      brush.points.push(value);
      brush.last = clamped;
      active.draft = brush.origin;
    } else if (target && !target.shape.drawing.locked) {
      active.draft = translateDrawing(target, transform, point.x - active.start.x, point.y - active.start.y, actions.magnet());
    }
    if (active.draft) {
      const handle = target?.handle;
      actions.preview(active.draft, handle === undefined ? undefined : active.draft.points[handle]);
    }
  }

  element.addEventListener('touchstart', event => {
    // Одиночным касанием управляет редактор. Два пальца остаются у шкалы графика.
    if (!actions.active()) return;
    if (event.touches.length !== 1) {
      cancel();
      return;
    }
    const { x, y } = pixel(event.touches[0]);
    const { width, height } = chart.paneSize();
    if (x <= width || y < 0 || y >= height) event.stopPropagation();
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
    const target = actions.canSelect() ? pickShape(actions.lines(), actions.selected(), start, transform) : undefined;
    gesture = { id: event.pointerId, start, moved: false, target };
    if (target) {
      const { drawing } = target.shape;
      actions.select(drawing.id);
      if (target.handle !== undefined && !drawing.locked) actions.preview(undefined, drawing.points[target.handle]);
    } else if (actions.tool() === 'brush') {
      const point = transform.unproject(start, actions.magnet());
      if (point) {
        const points = [point];
        gesture.brush = { origin: createDrawing('brush', points), points, last: start };
      }
    }
    element.setPointerCapture(event.pointerId);
  }, true);

  element.addEventListener('pointermove', event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const transform = projection.transform();
    if (transform) update(gesture, pixel(event), transform);
  }, true);

  element.addEventListener('pointerup', event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const end = pixel(event);
    const transform = projection.transform();
    if (transform && (gesture.moved || gesture.brush || distance(end, gesture.start) >= 4)) update(gesture, end, transform);
    else if (!gesture.brush) gesture.draft = undefined;
    if (gesture.brush && gesture.draft && actions.magnet() !== 'off' && transform && inside(end)) {
      const last = transform.unproject(end, actions.magnet());
      if (last) gesture.brush.points[gesture.brush.points.length - 1] = last;
    }
    const { moved, target, draft } = gesture;
    cancel();
    if (draft) {
      actions.finish(draft);
    } else if (!moved && !target && inside(end)) {
      const point = transform?.unproject(end, actions.magnet());
      if (point) actions.tap(point);
    }
  }, true);

  for (const type of ['pointercancel', 'lostpointercapture']) {
    element.addEventListener(type, event => {
      if ((event as PointerEvent).pointerId === gesture?.id) cancel();
    }, true);
  }
  window.addEventListener('blur', cancel);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
  });
  return { cancel };
}
