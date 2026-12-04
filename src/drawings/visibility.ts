type Layer = 'drawings' | 'indicators' | 'positions';
const flags = new Set<Layer>();
const listeners = new Set<() => void>();
export const isHidden = (layer: Layer) => flags.has(layer);
export const onLayerChange = (listener: () => void) => listeners.add(listener);
export function installLayerMenu() {
  const names: Record<Layer, string> = { drawings: 'Скрыть объекты рисования', indicators: 'Скрыть индикаторы', positions: 'Скрыть позиции' };
  const box = document.getElementById('drawing-visibility')!;
  const layers = Object.keys(names) as Layer[];
  for (const layer of [...layers, 'all'] as const) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.onchange = () => {
      for (const key of layer === 'all' ? layers : [layer]) {
        if (input.checked) flags.add(key); else flags.delete(key);
      }
      for (const listener of listeners) listener();
    };
    onLayerChange(() => { input.checked = layer === 'all' ? flags.size === layers.length : flags.has(layer); });
    label.append(input, layer === 'all' ? 'Скрыть всё' : names[layer]);
    box.append(label);
  }
}
