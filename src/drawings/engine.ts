import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { Instrument, Timeframe } from '../data/instruments';
import { readDrawings, saveDrawings } from '../storage/drawings';
import { createProjection } from './geometry';
import { installDrawingInput } from './input';
import { defaultStyle, editDocument, emptyDocument, stepHistory } from './model';
import type { DrawingDocument, DrawingPoint, LineStyle, TrendLine } from './model';
import { createDrawingPrimitive } from './primitive';
import { installDrawingTools } from './tools';

type Ticker = Instrument['ticker'];
type Bars = readonly { time: number }[];

interface Workspace {
  ticker: Ticker;
  ready: boolean;
  document: DrawingDocument;
  saveFailed?: boolean;
}

export function mountDrawingEngine(element: HTMLElement, chart: IChartApi, series: ISeriesApi<'Candlestick'>) {
  const workspaces = new Map<Ticker, Workspace>();
  const projection = createProjection(chart, series);
  let workspace: Workspace | undefined;
  let currentFrame: Timeframe | undefined;
  let selected: string | undefined;
  let anchor: DrawingPoint | undefined;
  let draft: TrendLine | undefined;
  let enabled = false;

  const drawing = createDrawingPrimitive(projection, () => {
    const lines = workspace?.document.lines ?? [];
    const preview = draft;
    return { lines: preview ? lines.map(line => line.id === preview.id ? preview : line) : lines, selected, anchor };
  });
  series.attachPrimitive(drawing.primitive);

  function activeLine(): TrendLine | undefined {
    return workspace?.document.lines.find(line => line.id === selected);
  }

  const tools = installDrawingTools({
    toggle() { setMode(!enabled); },
    undo() { history('undo'); },
    redo() { history('redo'); },
    remove() {
      const line = activeLine();
      if (!workspace || !line || line.locked) return;
      selected = undefined;
      commit(workspace.document.lines.filter(value => value !== line));
    },
    duplicate() {
      const line = activeLine();
      if (!workspace || !line) return;
      const transform = projection.transform();
      const segment = transform?.line(line)?.segment;
      const copyPoint = (index: 0 | 1) => {
        const point = segment?.[index];
        return (point && transform?.unproject({ x: point.x + 18, y: point.y + 18 })) ?? line.points[index];
      };
      const copy: TrendLine = {
        ...line, id: crypto.randomUUID(), locked: false, points: [copyPoint(0), copyPoint(1)],
      };
      selected = copy.id;
      commit([...workspace.document.lines, copy]);
    },
    lock() {
      const line = activeLine();
      if (line) replace({ ...line, locked: !line.locked });
    },
    style(value: Partial<LineStyle>) {
      const line = activeLine();
      if (!line || line.locked) return;
      const style = { ...line.style, ...value };
      if (style.color === line.style.color && style.width === line.style.width && style.dash === line.style.dash) return;
      replace({ ...line, style });
    },
  });

  const input = installDrawingInput(element, chart, projection, {
    active: () => enabled,
    lines: () => workspace?.document.lines ?? [],
    selected: () => selected,
    select(id) {
      anchor = undefined;
      selected = id;
      render();
    },
    tap(point) {
      if (!workspace?.ready) return;
      if (!anchor) {
        selected = undefined;
        anchor = point;
        render();
        return;
      }
      if (point.time === anchor.time && point.price === anchor.price) return;
      const line: TrendLine = {
        id: crypto.randomUUID(), type: 'trend-line', points: [anchor, point], style: defaultStyle, locked: false,
      };
      anchor = undefined;
      selected = line.id;
      commit([...workspace.document.lines, line]);
    },
    preview(line) {
      draft = line;
      drawing.redraw();
    },
    move: replace,
  });

  function render(): void {
    const line = activeLine();
    const hint = workspace?.saveFailed ? 'Рисунок в памяти. Сохранение недоступно.' : anchor ? 'Коснитесь конца линии'
      : line?.locked ? 'Линия заблокирована' : line ? 'Перетащите линию или её ручку'
        : workspace?.document.lines.length ? 'Коснитесь линии или поставьте точку' : 'Коснитесь начала линии';
    tools.render({
      available: !!workspace?.ready, enabled, selected: line, hint,
      undo: !!workspace?.document.undo.length, redo: !!workspace?.document.redo.length,
    });
    drawing.redraw();
  }

  function setMode(value: boolean): void {
    if (value && !workspace?.ready) return;
    enabled = value;
    if (!enabled) {
      input.cancel();
      anchor = undefined;
      selected = undefined;
    }
    element.classList.toggle('is-drawing', enabled);
    chart.applyOptions({ handleScroll: { horzTouchDrag: !enabled, pressedMouseMove: !enabled } });
    render();
  }

  function save(value: DrawingDocument): void {
    const state = workspace;
    if (!state) return;
    state.document = value;
    render();
    void saveDrawings(state.ticker, value).then(saved => {
      if (state.document !== value || state.saveFailed === !saved) return;
      state.saveFailed = !saved;
      if (workspace === state) render();
    });
  }

  function commit(lines: readonly TrendLine[]): void {
    if (workspace?.ready) save(editDocument(workspace.document, lines));
  }

  function replace(line: TrendLine): void {
    if (workspace) commit(workspace.document.lines.map(value => value.id === line.id ? line : value));
  }

  function history(direction: 'undo' | 'redo'): void {
    if (!workspace?.ready) return;
    input.cancel();
    anchor = undefined;
    const next = stepHistory(workspace.document, direction);
    if (!next.lines.some(line => line.id === selected)) selected = undefined;
    if (next !== workspace.document) save(next);
    else render();
  }

  function load(ticker: Ticker): Workspace {
    const cached = workspaces.get(ticker);
    if (cached) return cached;
    const state: Workspace = { ticker, ready: false, document: emptyDocument };
    workspaces.set(ticker, state);
    void readDrawings(ticker).then(document => {
      state.document = document ?? emptyDocument;
      state.ready = true;
      if (state === workspace) render();
    });
    return state;
  }

  render();

  return {
    setMarket(data: Bars, frame?: Timeframe, ticker?: Ticker): void {
      projection.setData(data, frame);
      if (ticker !== workspace?.ticker) {
        workspace = ticker ? load(ticker) : undefined;
        setMode(false);
      } else if (frame !== currentFrame) {
        input.cancel();
        anchor = undefined;
      }
      currentFrame = frame;
      render();
    },
    updateData(data: Bars): void {
      projection.setData(data);
      drawing.redraw();
    },
  };
}
