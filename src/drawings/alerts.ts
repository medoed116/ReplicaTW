import { alertTitle, hasEvent, recordEvent } from './alert-list';
import { findInstrument } from '../data/instruments';
import { loadMarketPage } from '../data/market';
import { createMarketPoller } from '../data/market-polling';
import { createPriceLabelFormatter } from './price-labels';
import { alertFrame, extendAlertHistory, loadAlertScale } from './alert-history';
import { alertBounds, alertCursor, checkAlert, supportsAlert } from './alert-rules';
import { installAlertSound } from './alert-sound';
import type { AlertEvent } from './alert-rules';
import type { Drawing } from './model';
import type { Instrument } from '../data/instruments';

type Ticker = Instrument['ticker'];
type Fire = AlertEvent & { activation: string };
type Cursor = { time: number; activation: string };
const storageKey = 'replicatw.drawing-alerts.fired';
const cursorKey = 'replicatw.drawing-alerts.cursor';
const timeLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const moscow = (time: number) => timeLabel.format(time * 1000) + ' МСК';

function read<T>(key: string): Record<string, T> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function save(key: string, value: object): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Результат проверки остаётся доступен в этом сеансе.
  }
}

export function installDrawingAlerts(onUpdate: () => void) {
  const documents = new Map<Ticker, readonly Drawing[]>();
  const latest = new Map<Ticker, number>();
  const migrated = new Set<string>();
  const checked = new Map<Ticker, number>();
  const failures = new Set<Ticker>();
  const seen = read<Cursor>(cursorKey);
  const fired = read<Fire>(storageKey);
  const notice = document.querySelector<HTMLElement>('#alert-notice')!;
  const message = document.querySelector<HTMLElement>('#alert-notice-message')!;
  const sound = installAlertSound();
  const checkButton = document.querySelector<HTMLButtonElement>('#alerts-check')!;
  const poll = createMarketPoller(onUpdate);
  let watching = false;
  let cursorsChanged = false;

  function isActive(line: Drawing): boolean {
    return !!line.alert?.enabled && fired[line.id]?.activation !== line.alert.activation;
  }

  function snapshot(ticker: Ticker, time?: number): void {
    if (time !== undefined && time > (latest.get(ticker) ?? -Infinity)) latest.set(ticker, time);
  }

  function fire(ticker: Ticker, line: Drawing, result: AlertEvent): void {
    Object.assign(fired, read<Fire>(storageKey));
    if (!isActive(line)) return;
    fired[line.id] = { ...result, activation: line.alert!.activation };
    recordEvent({ ticker, title: alertTitle({ ticker, line }), ...fired[line.id] });
    save(storageKey, fired);
    const price = createPriceLabelFormatter(ticker)(result.price);
    const entry = document.createElement('span');
    entry.textContent = `${ticker} · ${line.label || (line.type === 'trend-line' ? 'Трендовая линия' : 'Уровень')} · ${price} · ${moscow(result.time)}`;
    message.append(entry);
    notice.hidden = false;
    sound.signal();
  }

  function remember(line: Drawing, time: number): void {
    const activation = line.alert!.activation;
    if (seen[line.id]?.activation === activation && seen[line.id].time >= time) return;
    seen[line.id] = { activation, time };
    cursorsChanged = true;
  }

  async function checkTicker(ticker: Ticker, lines: readonly Drawing[], signal: AbortSignal): Promise<void> {
    const instrument = findInstrument(ticker)!;
    const tail = await loadMarketPage(instrument, '1m', 'tail', signal, 'no-store');
    if (signal.aborted) return;
    const last = tail.candles.at(-1)!.time;
    snapshot(ticker, last);
    const candidates = lines.map(line => {
      const cursor = seen[line.id]?.activation === line.alert!.activation ? seen[line.id].time : undefined;
      const after = alertCursor(line.alert!, last, cursor);
      remember(line, after);
      return { line, after, frame: alertFrame(line) };
    }).filter(({ line, after }) => {
      if (after >= last) return false;
      const [start, end] = alertBounds(line);
      return end >= after + 60 && start < last + 60;
    });

    if (!candidates.length) return;
    const earliest = Math.min(...candidates.map(({ after }) => after));
    let candles = tail.candles;
    if (candles[0].time > earliest) {
      const first = await loadMarketPage(instrument, '1m', 0, signal, 'no-store');
      candles = await extendAlertHistory(instrument, '1m', first, earliest, signal);
    }
    if (signal.aborted) return;

    const frames = [...new Set(candidates.map(({ frame }) => frame).filter(frame => frame !== undefined))];
    const scales = new Map(frames.map(frame => [frame, loadAlertScale(
      instrument, frame, candidates.filter(candidate => candidate.frame === frame).map(({ line }) => line), signal,
    )]));
    // Ошибка загрузки шкалы одного графика не блокирует горизонтальные уровни и остальные таймфреймы.
    const results = await Promise.allSettled(candidates.map(async ({ line, after, frame }) => {
      const scale = frame ? await scales.get(frame) : undefined;
      if (signal.aborted || !documents.get(ticker)?.includes(line) || !isActive(line)) return;
      for (const [index, candle] of candles.entries()) {
        if (candle.time <= after) continue;
        const result = checkAlert(line, candle, candles[index - 1], scale);
        if (result) {
          fire(ticker, line, result);
          break;
        }
      }
      // Последнюю минуту проверяем снова, если биржа дополнит её сделками.
      remember(line, candles.at(-2)?.time ?? after);
    }));
    if (results.some(result => result.status === 'rejected')) throw new Error('Шкала оповещения недоступна');
  }

  async function check(signal: AbortSignal): Promise<void> {
    await Promise.all([...documents].map(async ([ticker, lines]) => {
      const active = lines.filter(isActive);
      if (!active.length) return;
      try {
        await checkTicker(ticker, active, signal);
        if (signal.aborted) return;
        checked.set(ticker, Date.now() / 1000);
        failures.delete(ticker);
      } catch {
        if (!signal.aborted) failures.add(ticker);
      }
    }));
    if (cursorsChanged) {
      save(cursorKey, seen);
      cursorsChanged = false;
    }
    if (!signal.aborted) {
      watch();
      onUpdate();
    }
  }

  function watch(): void {
    const next = [...documents.values()].some(lines => lines.some(isActive));
    checkButton.disabled = !next;
    if (next === watching) return;
    watching = next;
    poll.setTask(next ? check : undefined, true);
  }

  window.addEventListener('storage', event => {
    if (event.key !== storageKey) return;
    Object.assign(fired, read<Fire>(storageKey));
    watch();
    onUpdate();
  });
  for (const event of ['pageshow', 'online']) window.addEventListener(event, poll.checkNow);
  checkButton.addEventListener('click', poll.checkNow);
  document.querySelector('#alert-notice-dismiss')!.addEventListener('click', () => {
    notice.hidden = true;
    message.replaceChildren();
  });

  return {
    rows: () => [...documents].flatMap(([ticker, lines]) => lines.map(line => ({ ticker, line }))),
    snapshot,
    checkNow: poll.checkNow,
    latestMinute: (ticker?: Ticker) => ticker && latest.get(ticker),
    update(ticker: Ticker, lines: readonly Drawing[]): void {
      for (const line of lines) {
        const event = fired[line.id];
        if (event && line.alert && !migrated.has(event.activation)) {
          migrated.add(event.activation);
          if (!hasEvent(event.activation)) recordEvent({ ticker, title: alertTitle({ ticker, line }), ...event });
        }
      }
      documents.set(ticker, lines.filter(line => line.alert && supportsAlert(line)));
      watch();
      poll.checkNow();
    },
    unlockSound: sound.unlock,
    feed(ticker?: Ticker): string {
      if (!ticker) return '';
      if (failures.has(ticker)) return 'Не все данные для оповещений доступны. Проверка повторится.';
      const last = latest.get(ticker);
      if (last === undefined) return 'Ожидаем минутные свечи.';
      const time = checked.get(ticker);
      return 'Последняя минута ' + moscow(last) + (time === undefined ? '' : ' · проверено ' + moscow(time));
    },
    status(line: Drawing): string {
      const last = fired[line.id];
      if (isActive(line)) return 'Включено';
      if (last && last.activation === line.alert?.activation) return 'Сработало · ' + moscow(last.time);
      return 'Выключено';
    },
  };
}
