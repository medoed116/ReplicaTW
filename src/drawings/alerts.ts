import { findInstrument } from '../data/instruments';
import { loadMarketPage } from '../data/market';
import { createMarketPoller } from '../data/market-polling';
import { createPriceLabelFormatter } from './price-labels';
import { alertFrame, loadAlertScale } from './alert-history';
import { checkAlert, supportsAlert } from './alert-rules';
import type { AlertEvent } from './alert-rules';
import type { Drawing } from './model';
import type { Instrument } from '../data/instruments';

type Ticker = Instrument['ticker'];
type Fire = AlertEvent & { activation: string };
const storageKey = 'replicatw.drawing-alerts.fired';
const timeLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' });

function readFired(): Record<string, Fire> {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

export function installDrawingAlerts(onUpdate: () => void) {
  const documents = new Map<Ticker, readonly Drawing[]>();
  const seen = new Map<string, number>();
  const fired = readFired();
  const notice = document.querySelector<HTMLElement>('#alert-notice')!;
  const message = document.querySelector<HTMLElement>('#alert-notice-message')!;
  const feedStatus = document.querySelector<HTMLElement>('#alert-feed-status')!;
  const poll = createMarketPoller(() => { feedStatus.textContent = 'Свечи временно недоступны. Проверка повторится.'; });
  let audio: AudioContext | undefined;
  let watching = false;

  function isActive(line: Drawing): boolean {
    return !!line.alert?.enabled && fired[line.id]?.activation !== line.alert.activation;
  }

  function play(): void {
    if (!audio || audio.state !== 'running') return;
    const start = audio.currentTime;
    for (const offset of [0, 0.22]) {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = 740;
      gain.gain.setValueAtTime(0.15, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, start + offset + 0.16);
      tone.connect(gain).connect(audio.destination);
      tone.start(start + offset);
      tone.stop(start + offset + 0.16);
    }
  }

  function fire(ticker: Ticker, line: Drawing, result: AlertEvent): void {
    Object.assign(fired, readFired());
    if (!isActive(line)) return;
    fired[line.id] = { ...result, activation: line.alert!.activation };
    try {
      localStorage.setItem(storageKey, JSON.stringify(fired));
    } catch {
      // В этом сеансе срабатывание сохранено в памяти.
    }
    const price = createPriceLabelFormatter(ticker)(result.price);
    const entry = document.createElement('span');
    entry.textContent = `${ticker} · ${line.label || (line.type === 'trend-line' ? 'Трендовая линия' : 'Уровень')} · ${price} · ${timeLabel.format(result.time * 1000)} МСК`;
    message.append(entry);
    notice.hidden = false;
    play();
    onUpdate();
  }

  async function check(signal: AbortSignal): Promise<void> {
    await Promise.all([...documents].map(async ([ticker, lines]) => {
      const active = lines.filter(isActive);
      if (!active.length) return;
      const instrument = findInstrument(ticker)!;
      let page = await loadMarketPage(instrument, '1m', 'tail', signal, 'no-store');
      const earliest = Math.min(...active.map(line => Math.max(line.alert!.since, seen.get(line.id) ?? -Infinity)));
      if (page.candles[0].time > earliest) page = await loadMarketPage(instrument, '1m', 0, signal, 'no-store');
      if (signal.aborted) return;
      const candidates = active.filter(line => {
        if (line.type !== 'trend-line') return true;
        const times = line.points.map(point => point.time);
        const start = Math.min(...times);
        const end = Math.max(...times);
        return end >= Math.max(earliest, page.candles[0].time) && start < page.candles.at(-1)!.time + 60;
      });
      const frames = [...new Set(candidates.map(alertFrame).filter(frame => frame !== undefined))];
      const scales = new Map(await Promise.all(frames.map(async frame => [
        frame, await loadAlertScale(instrument, frame, candidates.filter(line => alertFrame(line) === frame), signal),
      ] as const)));
      if (signal.aborted) return;
      for (const line of candidates) {
        const current = documents.get(ticker)?.find(candidate => candidate.id === line.id);
        if (current !== line || !isActive(line)) continue;
        const start = Math.max(line.alert!.since, seen.get(line.id) ?? -Infinity);
        const frame = alertFrame(line);
        const scale = frame ? scales.get(frame) : undefined;
        for (const [index, candle] of page.candles.entries()) {
          if (candle.time < start) continue;
          const result = checkAlert(line, candle, page.candles[index - 1], scale);
          if (result) {
            fire(ticker, line, result);
            break;
          }
        }
        seen.set(line.id, page.candles.at(-1)!.time);
      }
    }));
    if (!signal.aborted) {
      feedStatus.textContent = '';
      watch();
    }
  }

  function watch(): void {
    const next = [...documents.values()].some(lines => lines.some(isActive));
    if (next === watching) return;
    watching = next;
    poll.setTask(next ? check : undefined);
    if (!next) feedStatus.textContent = '';
  }

  window.addEventListener('storage', event => {
    if (event.key !== storageKey) return;
    Object.assign(fired, readFired());
    watch();
    onUpdate();
  });
  document.querySelector('#alert-notice-dismiss')!.addEventListener('click', () => {
    notice.hidden = true;
    message.replaceChildren();
  });

  function unlockSound(): void {
    try {
      audio ??= new AudioContext();
      void audio.resume().catch(() => undefined);
    } catch {
      // Сообщение на экране остаётся доступным без звука.
    }
  }
  document.addEventListener('click', unlockSound, { once: true });

  return {
    update(ticker: Ticker, lines: readonly Drawing[]): void {
      documents.set(ticker, lines.filter(line => line.alert && supportsAlert(line)));
      watch();
    },
    unlockSound,
    status(line: Drawing): string {
      const last = fired[line.id];
      if (isActive(line)) return 'Включено';
      if (last && last.activation === line.alert?.activation) return 'Сработало · ' + timeLabel.format(last.time * 1000) + ' МСК';
      return 'Выключено';
    },
  };
}
