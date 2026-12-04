import type { Appearance } from './appearance';
import { degrees } from './degree';
import { isWave } from './elliott';
import type { Drawing, LineStyle } from './model';
import { projectShape, translateDrawing } from './shapes';
import type { Transform } from './shapes';

export function editingActions(
  activeLine: () => Drawing | undefined, lines: () => readonly Drawing[],
  replace: (line: Drawing) => void, commit: (lines: readonly Drawing[]) => void,
  add: (line: Drawing) => void, clear: () => void, project: () => Transform | undefined,
  openNote: (text: string, save: (text: string) => void) => void,
) {
  return {
    appearance(value: Appearance) {
      const line = activeLine();
      if (line && !line.locked) replace({ ...line, appearance: { ...line.appearance, ...value } });
    },
    degree(value: number) {
      const line = activeLine();
      if (line && !line.locked && isWave(line.type)) replace({ ...line, degree: degrees[value] ? value : undefined });
    },
    editNote() {
      const note = activeLine();
      if (!note || !('text' in note) || note.locked) return;
      openNote(note.text, text => {
        if (text !== note.text && activeLine() === note) replace({ ...note, text });
      });
    },
    label(text: string) {
      const line = activeLine();
      if (line && !line.locked && text !== (line.label ?? '')) replace({ ...line, label: text });
    },
    levels(values: number[]) {
      const line = activeLine();
      if (line && !line.locked && (line.type === 'fib-retracement' || line.type === 'fib-extension')) replace({ ...line, levels: values });
    },
    remove() {
      const line = activeLine();
      if (!line || line.locked) return;
      clear();
      commit(lines().filter(value => value !== line));
    },
    duplicate() {
      const line = activeLine();
      if (!line) return;
      const transform = project();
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
  };
}
