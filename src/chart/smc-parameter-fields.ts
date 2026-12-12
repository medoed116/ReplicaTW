import { contextFor } from '../trading-intelligence/workers/adapters';
import type { Adapter } from '../trading-intelligence/workers/adapters';
/** Используем нормализацию ядра, а не собственные вычислительные defaults. */
export function parameterFields(adapter: Adapter, parameters: any, container: HTMLElement, tickSize: number) {
    const c: any = contextFor(adapter, { symbol: 'settings', timeframe: 'settings', version: 'settings', tickSize, bars: [], asOf: 0 }, adapter === 'fvg' ? parameters : { options: parameters });
    let draft: any = adapter === 'fvg' ? { minTicks: c.minTicks, displacement: c.displacement ?? undefined } : adapter === 'structure' ? { pivot: c.pivotOptions, structure: c.structureOptions } : structuredClone(c.parameters);
    if ('fvgDisplacement' in draft && draft.fvgDisplacement === null)
        draft.fvgDisplacement = undefined;
    if (adapter === 'order-block') {
        draft.fvg = draft.fvg === null ? undefined : { ...draft.fvg, required: true };
        draft.sweep = draft.sweep === null ? undefined : { ...draft.sweep, required: true, options: draft.sweep.parameters };
        if (draft.sweep)
            delete draft.sweep.parameters;
    }
    container.replaceChildren();
    const names: Record<string, string> = { left: 'Свечей слева', right: 'Свечей справа', period: 'Период ATR', minTicks: 'Минимум, тиков', minFvgTicks: 'Минимум FVG, тиков', minWidthTicks: 'Ширина, тиков', breakTicks: 'Пробой, тиков', bodyRatio: 'Доля тела', atrMultiple: 'Множитель ATR', history: 'История' };
    const visit = (object: any, parent: HTMLElement) => {
        for (const key of Object.keys(object)) {
            const value = object[key];
            if (value === undefined && ['fvg', 'sweep', 'displacement', 'fvgDisplacement'].includes(key))
                continue;
            if (value && typeof value === 'object') {
                const field = document.createElement('fieldset'), title = document.createElement('legend');
                title.textContent = key;
                field.append(title);
                parent.append(field);
                visit(value, field);
                continue;
            }
            if (value === null)
                continue;
            const label = document.createElement('label');
            label.textContent = names[key] ?? key;
            const input = document.createElement('input');
            input.setAttribute('aria-label', names[key] ?? key);
            input.type = typeof value === 'boolean' ? 'checkbox' : typeof value === 'number' || value === undefined ? 'number' : 'text';
            if (input.type === 'number')
                input.step = 'any';
            if (typeof value === 'boolean')
                input.checked = value;
            else
                input.value = value === undefined ? '' : String(value);
            if (value === undefined)
                input.placeholder = 'Не задано';
            input.oninput = () => { object[key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? (input.value === '' ? undefined : Number(input.value)) : input.value; };
            label.append(input);
            parent.append(label);
        }
    };
    visit(draft, container);
    return () => draft;
}
