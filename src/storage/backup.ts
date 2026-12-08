import { timeframes } from '../data/instruments';
import type { Timeframe } from '../data/instruments';
import { drawingTools, isAnnotation } from '../drawings/model';
import type { DrawingDocument, DrawingTool } from '../drawings/model';
import { validAppearance } from '../drawings/appearance';
import { supportsAlert } from '../drawings/alert-rules';
import { steps } from '../drawings/placement';
import { exportDrawings, replaceDrawings } from './drawings';

const settingsKeys = ['replicatw.market.preferences', 'replicatw.drawings.magnet'];
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function validDrawing(value: unknown): boolean {
  if (!object(value) || typeof value.id !== 'string' || typeof value.type !== 'string' || !Object.hasOwn(drawingTools, value.type)
    || !Array.isArray(value.points) || !value.points.length || !object(value.style) || typeof value.locked !== 'boolean') return false;
  const style = value.style;
  return typeof style.color === 'string' && Number.isFinite(style.width) && ['solid', 'dashed', 'dotted'].includes(String(style.dash))
    && (value.type === 'brush' || (value.type === 'path' ? value.points.length >= 2 : value.points.length === steps[value.type as DrawingTool].length))
    && (value.alert === undefined || (supportsAlert({ type: value.type as DrawingTool }) && object(value.alert)
      && typeof value.alert.enabled === 'boolean' && typeof value.alert.activation === 'string' && Number.isSafeInteger(value.alert.since)
      && (value.alert.afterMinute == null || Number.isSafeInteger(value.alert.afterMinute))
      && (value.alert.frame === undefined || timeframes.includes(value.alert.frame as Timeframe))))
    && (value.label === undefined || (typeof value.label === 'string' && value.label.length <= 160))
    && (value.levels === undefined || (Array.isArray(value.levels) && value.levels.length > 0 && value.levels.length <= 100
      && value.levels.every(level => typeof level === 'number' && Number.isFinite(level) && Math.abs(level) <= 1000)))
    && validAppearance(value.appearance)
    && [value.extendStart, value.extendEnd].every(flag => flag === undefined || typeof flag === 'boolean')
    && (value.degree === undefined || (typeof value.degree === 'number' && Number.isInteger(value.degree) && value.degree >= 0 && value.degree <= 14))
    && (!isAnnotation(value.type as DrawingTool) || typeof value.text === 'string')
    && value.points.every(point => object(point) && Number.isFinite(point.time) && Number.isFinite(point.price));
}
function validDocument(value: unknown): value is DrawingDocument {
  return object(value) && Array.isArray(value.lines) && value.lines.every(validDrawing)
    && Array.isArray(value.undo) && value.undo.every(item => Array.isArray(item) && item.every(validDrawing))
    && Array.isArray(value.redo) && value.redo.every(item => Array.isArray(item) && item.every(validDrawing));
}

export function installBackup(): void {
  document.querySelector<HTMLButtonElement>('#about-toggle')!.onclick = () => document.querySelector<HTMLDialogElement>('#about-dialog')!.showModal();
  const status = document.querySelector<HTMLElement>('#backup-status')!;
  const input = document.querySelector<HTMLInputElement>('#backup-file')!;
  document.querySelector<HTMLButtonElement>('#backup-export')!.onclick = async () => {
    try {
      const settings = Object.fromEntries(settingsKeys.map(key => [key, localStorage.getItem(key)]));
      const data = { version: 1, drawings: await exportDrawings(), settings };
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'pricesketch-backup.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = 'Файл сохранён.';
    } catch (error) { status.textContent = String(error); }
  };
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const data: unknown = JSON.parse(await file.text());
      if (!object(data) || data.version !== 1 || !object(data.drawings) || !object(data.settings)
        || !Object.values(data.drawings).every(validDocument)
        || !settingsKeys.every(key => data.settings && object(data.settings) && (data.settings[key] === null || typeof data.settings[key] === 'string'))) {
        throw new Error('Некорректный файл резервной копии');
      }
      if (!confirm('Заменить текущую разметку и настройки данными из файла?')) return;
      await replaceDrawings(data.drawings as Record<string, DrawingDocument>);
      for (const key of settingsKeys) {
        const value = data.settings[key];
        if (typeof value === 'string') localStorage.setItem(key, value); else localStorage.removeItem(key);
      }
      location.reload();
    } catch (error) { status.textContent = String(error); }
    finally { input.value = ''; }
  };
  document.querySelector<HTMLButtonElement>('#backup-import')!.onclick = () => input.click();
}
