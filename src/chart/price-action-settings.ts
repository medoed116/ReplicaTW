import { priceActionParameters } from '../trading-intelligence/price-action/patterns';
import type { PatternKind, PriceActionOptions } from '../trading-intelligence/price-action/patterns';
export const priceActionNames: Record<PatternKind, string> = { pin: 'Pin Bar', inside: 'Inside Bar', outside: 'Outside Bar', railroad: 'Рельсы / Railroad Tracks', reversal: 'Reversal Bar', engulfing: 'Engulfing', 'false-breakout': 'Ложный пробой уровня' };
export interface PaConfig {
    enabled: boolean;
    labels: boolean;
    history: boolean;
    direction: 'all' | 'bullish' | 'bearish';
    bullish: string;
    bearish: string;
    neutral: string;
    options: PriceActionOptions;
}
export const defaultPaConfig = (): PaConfig => ({ enabled: false, labels: true, history: true, direction: 'all', bullish: '#61cfaa', bearish: '#ed8294', neutral: '#d9c47d', options: {} });
export function restorePaConfig(value: unknown): PaConfig {
    const result = defaultPaConfig();
    if (!value || typeof value !== 'object')
        return result;
    const p = value as Partial<PaConfig>;
    for (const key of ['enabled', 'labels', 'history'] as const)
        if (typeof p[key] === 'boolean')
            result[key] = p[key];
    for (const key of ['bullish', 'bearish', 'neutral'] as const)
        if (typeof p[key] === 'string' && /^#[0-9a-f]{6}$/i.test(p[key]))
            result[key] = p[key]!;
    if (p.direction && ['all', 'bullish', 'bearish'].includes(p.direction))
        result.direction = p.direction;
    // Сохранённые численные настройки проверяются ядром; не заменяются догадкой при ошибке.
    if (p.options && typeof p.options === 'object' && !Array.isArray(p.options))
        result.options = p.options;
    return result;
}
export function paSettingsFields(kind: PatternKind, config: PaConfig, root: HTMLElement): () => PaConfig {
    root.replaceChildren();
    const checks = new Map<string, HTMLInputElement>(), numbers = new Map<string, HTMLInputElement>(), selects = new Map<string, HTMLSelectElement>();
    const label = (text: string, control: HTMLElement) => { const l = document.createElement('label'); l.append(document.createTextNode(text + ' '), control); root.append(l); };
    for (const [key, text] of [['labels', 'Подписи'], ['history', 'Исторические сигналы']] as const) {
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.checked = config[key];
        checks.set(key, c);
        label(text, c);
    }
    for (const [key, text] of [['bullish', 'Бычьи'], ['bearish', 'Медвежьи'], ['neutral', 'Нейтральные']] as const) {
        const c = document.createElement('input');
        c.type = 'color';
        c.value = config[key];
        c.name = key;
        label(text, c);
    }
    const select = (key: string, text: string, value: string, values: string[][]) => { const c = document.createElement('select'); c.name = key; for (const [v, name] of values)
        c.add(new Option(name, v)); c.value = value; selects.set(key, c); label(text, c); };
    select('direction', 'Направление', config.direction, [['all', 'Все'], ['bullish', 'Бычьи'], ['bearish', 'Медвежьи']]);
    select('trend', 'Контекст структуры до паттерна', config.options.trend ?? 'annotate', [['annotate', 'Без фильтра'], ['with', 'По тренду'], ['against', 'Против тренда']]);
    const num = (key: string, text: string, value: number | undefined | null, min: number, max?: number) => { const c = document.createElement('input'); c.type = 'number'; c.name = key; c.step = 'any'; c.min = String(min); if (max !== undefined)
        c.max = String(max); c.value = value == null ? '' : String(value); numbers.set(key, c); label(text, c); };
    num('left', 'Pivot слева', config.options.pivot?.left ?? 2, 1);
    num('right', 'Pivot справа', config.options.pivot?.right ?? 2, 1);
    num('proximityTicks', 'Допуск S/R, тики (пусто: без фильтра)', config.options.proximityTicks, 0);
    if (kind === 'false-breakout')
        num('breakTicks', 'Минимальный прокол, тики (0: строго за уровень)', config.options.breakTicks ?? 0, 0);
    if (kind === 'pin') {
        num('minTailBody', 'Мин. отношение хвост/тело — задайте', config.options.pin?.minTailBody, 1);
        num('maxNoseFraction', 'Макс. нос/диапазон — задайте', config.options.pin?.maxNoseFraction, 0, .499999);
        num('bodyZoneFraction', 'Зона тела от края, доля — задайте', config.options.pin?.bodyZoneFraction, 0, .499999);
    }
    if (kind === 'railroad') {
        num('minBodyFraction', 'Мин. тело/диапазон — задайте', config.options.railroad?.minBodyFraction, 0, 1);
        num('endpointTicks', 'Допуск концов тел, тики — задайте', config.options.railroad?.endpointTicks, 0);
    }
    const note = document.createElement('p');
    note.textContent = 'Формы — не готовые торговые сигналы. Контекст: подтверждённые swing pivots и предыдущая структура. Последний бар исключён. Pin Bar и Рельсы требуют явных порогов; авторские значения не угадываются.';
    root.append(note);
    return () => {
        const n = (key: string, optional = false) => { const c = numbers.get(key); if (!c || c.value.trim() === '') {
            if (optional)
                return null;
            throw new RangeError('Задайте параметр: ' + key);
        } const value = Number(c.value); if (!Number.isFinite(value))
            throw new RangeError('Некорректное число: ' + key); return value; };
        const options: PriceActionOptions = { ...config.options, pivot: { left: n('left')!, right: n('right')!, scale: 'swing', equalPolicy: 'reject' }, trend: selects.get('trend')!.value as PriceActionOptions['trend'], proximityTicks: n('proximityTicks', true) };
        if (kind === 'pin')
            options.pin = { minTailBody: n('minTailBody')!, maxNoseFraction: n('maxNoseFraction')!, bodyZoneFraction: n('bodyZoneFraction')! };
        if (kind === 'railroad')
            options.railroad = { minBodyFraction: n('minBodyFraction')!, endpointTicks: n('endpointTicks')! };
        if (kind === 'false-breakout')
            options.breakTicks = n('breakTicks')!;
        priceActionParameters({ ...options, patterns: [kind] });
        return { ...config, options, direction: selects.get('direction')!.value as PaConfig['direction'], labels: checks.get('labels')!.checked, history: checks.get('history')!.checked, ...Object.fromEntries(['bullish', 'bearish', 'neutral'].map(k => [k, root.querySelector<HTMLInputElement>(`[name=${k}]`)!.value])) };
    };
}
