import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { Instrument, Timeframe } from '../data/instruments';
import { readDrawings, saveDrawings } from '../storage/drawings';
import { createProjection } from './geometry';
import { installDrawingInput } from './input';
import { createDrawing, editDocument, emptyDocument, stepHistory } from './model';
import type { Drawing, DrawingDocument, DrawingPoint, DrawingTool, LineStyle } from './model';
import { createDrawingPrimitive } from './primitive';
import { projectShape, translateDrawing } from './shapes';
import { installDrawingTools } from './tools';

type Ticker = Instrument['ticker'];
type Bars = readonly { time: number }[];

interface Workspace {
  ticker: Ticker;
  ready: boolean;
  document: DrawingDocument;
  saveFailed?: boolean;
}

const firstHint: Record<DrawingTool, string> = {
  'trend-line': 'Коснитесь начала линии',
  'horizontal-line': 'Коснитесь нужного уровня цены',
  'vertical-line': 'Коснитесь нужного момента',
  ray: 'Коснитесь начала луча',
  rectangle: 'Коснитесь первого угла',
  'text-note': 'Коснитесь места для заметки',
  brush: 'Проведите пальцем по графику',
};

export function mountDrawingEngine(element: HTMLElement, chart: IChartApi, series: ISeriesApi<'Candlestick'>) {
  const workspaces = new Map<Ticker, Workspace>();
  const projection = createProjection(chart, series);
  let workspace: Workspace | undefined;
  let currentFrame: Timeframe | undefined;
  let selected: string | undefined;
  let anchor: DrawingPoint | undefined;
  let draft: Drawing | undefined;
  let tool: DrawingTool = 'trend-line';
  let placing = false;
  let enabled = false;

  const drawing = createDrawingPrimitive(projection, () => {
    const lines = workspace?.document.lines ?? [];
    if (!draft) return { lines, selected, anchor };
    return { lines: [...lines.filter(line => line.id !== draft?.id), draft], selected, anchor };
  });
  series.attachPrimitive(drawing.primitive);

  function activeLine(): Drawing | undefined {
    return workspace?.document.lines.find(line => line.id === selected);
  }

  const tools = installDrawingTools({
    toggle() { setMode(!enabled); },
    undo() { history('undo'); },
    redo() { history('redo'); },
    choose(value) {
      input.cancel();
      tool = value;
      anchor = undefined;
      selected = undefined;
      placing = true;
      render();
    },
    editNote() {
      const note = activeLine();
      if (note?.type !== 'text-note' || note.locked) return;
      tools.note(note.text, text => {
        if (text !== note.text && activeLine() === note) replace({ ...note, text });
      });
    },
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
      const shape = transform && projectShape(line, transform);
      const copy = shape && transform ? translateDrawing({ shape }, transform, 18, 18) : line;
      add({ ...copy, id: crypto.randomUUID(), locked: false });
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
    tool: () => tool,
    canSelect: () => !placing && !anchor,
    lines: () => workspace?.document.lines ?? [],
    selected: () => selected,
    select(id) {
      anchor = undefined;
      selected = id;
      render();
    },
    tap(point) {
      if (!workspace?.ready || tool === 'brush') return;
      if (tool === 'text-note') {
        const origin = workspace;
        tools.note('', text => {
          if (workspace === origin && enabled) add(createDrawing('text-note', [point], text));
        });
        return;
      }
      if (tool === 'horizontal-line' || tool === 'vertical-line') {
        add(createDrawing(tool, [point]));
        return;
      }
      if (!anchor) {
        selected = undefined;
        anchor = point;
        render();
        return;
      }
      if (point.time === anchor.time && point.price === anchor.price) return;
      if (tool === 'rectangle' && (point.time === anchor.time || point.price === anchor.price)) return;
      add(createDrawing(tool, [anchor, point]));
    },
    preview(line) {
      draft = line;
      drawing.redraw();
    },
    finish(line) {
      if (workspace?.document.lines.some(value => value.id === line.id)) replace(line);
      else add(line);
    },
  });

  function render(): void {
    const line = activeLine();
    let hint = firstHint[tool];
    if (line) hint = line.locked ? 'Рисунок заблокирован' : 'Перетащите рисунок';
    if (anchor) hint = tool === 'rectangle' ? 'Коснитесь противоположного угла'
      : tool === 'ray' ? 'Укажите направление луча' : 'Коснитесь конца линии';
    if (workspace?.saveFailed) hint = 'Рисунок в памяти. Сохранение недоступно.';
    tools.render({
      available: !!workspace?.ready, enabled, selected: line, hint, tool,
      undo: !!workspace?.document.undo.length, redo: !!workspace?.document.redo.length,
    });
    drawing.redraw();
  }

  function setMode(value: boolean): void {
    if (value && !workspace?.ready) return;
    enabled = value;
    if (!enabled) {
      input.cancel();
      tools.closeNote();
      anchor = undefined;
      selected = undefined;
      placing = false;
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

  function commit(lines: readonly Drawing[]): void {
    if (workspace?.ready) save(editDocument(workspace.document, lines));
  }

  function add(line: Drawing): void {
    if (!workspace?.ready) return;
    anchor = undefined;
    placing = false;
    selected = line.id;
    commit([...workspace.document.lines, line]);
  }

  function replace(line: Drawing): void {
    if (workspace) commit(workspace.document.lines.map(value => value.id === line.id ? line : value));
  }

  function history(direction: 'undo' | 'redo'): void {
    if (!workspace?.ready) return;
    input.cancel();
    tools.closeNote();
    anchor = undefined;
    placing = false;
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
        tools.closeNote();
        anchor = undefined;
        placing = false;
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
