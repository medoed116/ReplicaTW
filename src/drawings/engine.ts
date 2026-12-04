import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import { instruments } from '../data/instruments';
import type { Instrument, Timeframe } from '../data/instruments';
import { readDrawings, readMagnetMode, saveDrawings, saveMagnetMode } from '../storage/drawings';
import { installAlertEditor } from './alert-editor';
import { supportsAlert } from './alert-rules';
import { installDrawingAlerts } from './alerts';
import { createProjection } from './geometry';
import { mountHandleCrosshair } from './handle-crosshair';
import { installDrawingInput } from './input';
import { createDrawing, editDocument, emptyDocument, stepHistory } from './model';
import type { Drawing, DrawingDocument, DrawingPoint, DrawingTool, LineStyle } from './model';
import { createDrawingPrimitive } from './primitive';
import { projectShape, translateDrawing } from './shapes';
import { steps, validAnchors } from './placement';
import { installDrawingTools } from './tools';
type Ticker = Instrument['ticker'];
type Bars = readonly MoexCandle[];
interface Workspace {
  ticker: Ticker;
  ready: boolean;
  document: DrawingDocument;
  saveFailed?: boolean;
}
export function mountDrawingEngine(
  element: HTMLElement, chart: IChartApi, series: ISeriesApi<'Candlestick'>, setDrawingMode: (enabled: boolean) => void,
) {
  const workspaces = new Map<Ticker, Workspace>();
  const projection = createProjection(chart, series);
  let workspace: Workspace | undefined;
  let currentFrame: Timeframe | undefined;
  let selected: string | undefined;
  let anchors: DrawingPoint[] = [];
  let draft: Drawing | undefined;
  let tool: DrawingTool = 'trend-line';
  let placing = false;
  let placingAlert = false;
  let enabled = false;
  let editingOnly = false;
  let magnet = readMagnetMode();
  const alerts = installDrawingAlerts(render);
  const alertStart = () => ({ since: Math.ceil(Date.now() / 60_000) * 60,
    afterMinute: alerts.latestMinute(workspace?.ticker) ?? null, frame: currentFrame });
  const alertEditor = installAlertEditor({
    place() {
      input.cancel();
      tool = 'horizontal-line'; anchors = []; selected = undefined;
      placing = placingAlert = true;
      editingOnly = false;
      setMode(true);
    },
    select(id) {
      input.cancel();
      selected = id; anchors = []; placing = placingAlert = false; editingOnly = true;
      setMode(true);
    },
    change(enabled, price) {
      const line = activeLine();
      if (!line || !supportsAlert(line)) return;
      const points = price !== undefined && price !== line.points[0].price ? [{ ...line.points[0], price }] : line.points;
      const alreadyActive = alerts.status(line) === 'Включено';
      if (enabled === alreadyActive && points === line.points) return;
      const alert = enabled && !alreadyActive
        ? { enabled, activation: crypto.randomUUID(), ...alertStart() }
        : { ...line.alert!, enabled, ...(points === line.points ? {} : { ...alertStart(), activation: crypto.randomUUID() }) };
      replace({ ...line, points, alert });
    },
    status: alerts.status,
    sound: alerts.unlockSound,
    feed: alerts.feed,
  });
  const drawing = createDrawingPrimitive(projection, () => {
    const lines = workspace?.document.lines ?? [];
    if (!draft) return { lines, selected, anchors, alertStatus: alerts.status };
    return { lines: [...lines.filter(line => line.id !== draft?.id), draft], selected, anchors, alertStatus: alerts.status };
  });
  series.attachPrimitive(drawing.primitive);
  const { show: showHandleCrosshair, volumeGuide } = mountHandleCrosshair(chart, series, projection);
  function activeLine(): Drawing | undefined {
    return workspace?.document.lines.find(line => line.id === selected);
  }
  const tools = installDrawingTools({
    edit() {
      input.cancel();
      anchors = [];
      selected = undefined;
      placing = placingAlert = false;
      editingOnly = true;
      setMode(true);
    },
    done() { setMode(false); },
    setMagnet(mode) {
      magnet = mode;
      saveMagnetMode(mode);
      render();
    },
    undo() { history('undo'); },
    redo() { history('redo'); },
    choose(value) {
      input.cancel();
      tool = value;
      anchors = [];
      selected = undefined;
      placing = true;
      placingAlert = false;
      editingOnly = false;
      setMode(true);
    },
    editNote() {
      const note = activeLine();
      if (note?.type !== 'text-note' || note.locked) return;
      tools.note(note.text, text => {
        if (text !== note.text && activeLine() === note) replace({ ...note, text });
      });
    },
    label(text) {
      const line = activeLine();
      if (line && !line.locked && text !== (line.label ?? '')) replace({ ...line, label: text });
    },
    levels(values) {
      const line = activeLine();
      if (line && !line.locked && (line.type === 'fib-retracement' || line.type === 'fib-extension')) replace({ ...line, levels: values });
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
      add({ ...copy, id: crypto.randomUUID(), locked: false, alert: undefined });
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
    magnet: () => magnet,
    tool: () => editingOnly ? 'trend-line' : tool,
    canSelect: () => !placing && !anchors.length,
    lines: () => workspace?.document.lines ?? [],
    selected: () => selected,
    select(id) {
      anchors = [];
      selected = id;
      render();
    },
    tap(point) {
      if (!workspace?.ready || editingOnly || tool === 'brush') return;
      if (tool === 'text-note') {
        const origin = workspace;
        tools.note('', text => {
          if (workspace === origin && enabled) add(createDrawing('text-note', [point], text));
        });
        return;
      }
      const transform = projection.transform();
      const anchor = tool === 'range-volume' && transform ? { ...point, time: transform.snapBarTime(point.time) } : point;
      const points = [...anchors, anchor];
      if (!validAnchors(tool, points, transform)) return;
      if (points.length === steps[tool].length) {
        const configure = placingAlert;
        add(createDrawing(tool, points));
        if (configure) alertEditor.open();
      } else {
        selected = undefined;
        anchors = points;
        render();
      }
    },
    preview(line, handlePoint) {
      draft = line;
      showHandleCrosshair(handlePoint);
      drawing.redraw();
    },
    finish(line) {
      const original = workspace?.document.lines.find(value => value.id === line.id);
      if (!original) add(line);
      else if (original !== line) replace(line.alert && original.points !== line.points
        ? { ...line, alert: { ...line.alert, ...alertStart(),
          activation: alerts.status(original) === 'Включено' ? crypto.randomUUID() : line.alert.activation } } : line);
    },
  });
  function render(): void {
    const line = activeLine();
    let hint = editingOnly ? 'Коснитесь рисунка для редактирования' : steps[tool][anchors.length];
    if (placingAlert) hint = 'Коснитесь графика на нужной цене';
    if (line) hint = line.locked ? 'Рисунок заблокирован' : 'Перетащите рисунок';
    if (magnet !== 'off') hint += magnet === 'strong' ? ' · Сильный магнит' : ' · Слабый магнит';
    if (workspace?.saveFailed) hint = 'Рисунок в памяти. Сохранение недоступно.';
    tools.render({
      available: !!workspace?.ready, saveFailed: workspace?.saveFailed, enabled, selected: line, hint, tool, magnet,
      undo: !!workspace?.document.undo.length, redo: !!workspace?.document.redo.length,
    });
    alertEditor.render(!!workspace?.ready, workspace?.ticker, workspace?.document.lines ?? [], line);
    drawing.redraw();
  }
  function setMode(value: boolean): void {
    if (value && !workspace?.ready) return;
    enabled = value;
    if (!enabled) {
      input.cancel();
      tools.closeNote();
      anchors = [];
      selected = undefined;
      placing = placingAlert = false;
      editingOnly = false;
    }
    element.classList.toggle('is-drawing', enabled);
    setDrawingMode(enabled);
    render();
  }
  function save(value: DrawingDocument): void {
    const state = workspace;
    if (!state) return;
    state.document = value;
    alerts.update(state.ticker, value.lines);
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
    anchors = [];
    placing = placingAlert = false;
    selected = line.id;
    commit([...workspace.document.lines, line]);
  }
  function replace(line: Drawing): void {
    if (workspace && !workspace.document.lines.includes(line)) commit(workspace.document.lines.map(value => value.id === line.id ? line : value));
  }
  function history(direction: 'undo' | 'redo'): void {
    if (!workspace?.ready) return;
    input.cancel();
    tools.closeNote();
    anchors = [];
    placing = placingAlert = false;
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
      alerts.update(ticker, state.document.lines);
      if (state === workspace) render();
    });
    return state;
  }
  for (const instrument of instruments) load(instrument.ticker);  render();
  return {
    volumeGuide, alertSnapshot: alerts.snapshot, checkAlerts: alerts.checkNow,
    setMarket(data: Bars, frame?: Timeframe, ticker?: Ticker): void {
      projection.setData(data, frame);
      if (ticker !== workspace?.ticker) {
        projection.setTicker(ticker);
        workspace = ticker ? load(ticker) : undefined;
        setMode(false);
      } else if (frame !== currentFrame) {
        input.cancel();
        tools.closeNote();
        anchors = [];
        placing = placingAlert = false;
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
