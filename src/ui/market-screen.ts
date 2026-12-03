import type { mountChart } from '../chart/candlesticks';
import { demoCandles } from '../data/demo';
import { findInstrument, minuteGridVersion, timeframes, usesMinuteGrid } from '../data/instruments';
import type { Instrument, Timeframe } from '../data/instruments';
import { combineCandles, firstChangedCandle, loadMarketPage } from '../data/market';
import type { MarketPage } from '../data/market';
import { createMarketPoller } from '../data/market-polling';
import { moexClosure } from '../data/market-session';
import { readHistory, readPreferences, saveHistory, savePreferences } from '../data/market-storage';
import type { CachedHistory } from '../data/market-storage';
import { moscowTimeZone } from '../data/moscow-time';
import { installMarketCollection } from './market-collection';
import { describeError } from './network-log';
import { installTickerSearch } from './ticker-search';

const price = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const delta = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4, signDisplay: 'exceptZero' });
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const clock = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscowTimeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
const refreshError = 'Не удалось обновить свечи.';

interface Selection {
  instrument: Instrument;
  frame: Timeframe;
  key: string;
  history?: CachedHistory;
  selectedCandle?: number;
  checkedAt?: number;
  loading: boolean;
}

export function installMarketScreen(chart: ReturnType<typeof mountChart>): void {
  const preferences = readPreferences();
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
  const frames = $<HTMLDivElement>('timeframes');
  const status = $<HTMLParagraphElement>('market-status');
  const quote = $('market-price');
  const change = $('market-change');
  const candleTime = $<HTMLTimeElement>('market-candle-time');
  const minuteTime = $<HTMLTimeElement>('market-minute-time');
  const checkTime = $<HTMLTimeElement>('market-check-time');
  const refreshButton = $<HTMLButtonElement>('market-refresh');
  const refreshStamp = $('market-refresh-status');
  const delayBadge = $('market-delay');
  const closedBadge = $('market-closed');
  const poll = createMarketPoller(error => setStatus(`${refreshError} ${describeError(error)}`));
  let requested: Selection | undefined;
  let displayed: Selection | undefined;
  const collection = installMarketCollection(() => requested?.history?.updatedAt, poll.setRapid);

  function setTime(element: HTMLTimeElement, seconds?: number): void {
    if (seconds === undefined) {
      element.removeAttribute('datetime');
      element.textContent = '—';
      return;
    }
    const date = new Date(seconds * 1000);
    element.dateTime = date.toISOString();
    element.textContent = clock.format(date);
  }

  function setStatus(message: string): void {
    status.textContent = message;
    status.hidden = !message;
  }

  function setLoading(selection: Selection, loading: boolean): void {
    selection.loading = loading;
    if (requested === selection) refreshButton.disabled = loading;
  }

  function setHeading(instrument: Instrument): void {
    $('current-ticker').textContent = instrument.ticker;
    $('instrument-name').textContent = instrument.name;
    $('market-source').textContent = instrument.source;
  }

  function setActiveFrame(frame: Timeframe): void {
    for (const button of frames.querySelectorAll('button')) {
      const active = button.dataset.frame === frame;
      button.setAttribute('aria-pressed', String(active));
      if (active) {
        if (button.offsetLeft < frames.scrollLeft) frames.scrollLeft = button.offsetLeft;
        const right = button.offsetLeft + button.offsetWidth;
        if (right > frames.scrollLeft + frames.clientWidth) frames.scrollLeft = right - frames.clientWidth;
      }
    }
  }

  function updateQuote(selection: Selection, history: CachedHistory): void {
    const last = history.candles.at(-1)!.close;
    const previous = history.candles.at(-2)?.close;
    quote.textContent = price.format(last);
    change.className = previous === undefined ? '' : last > previous ? 'up' : last < previous ? 'down' : '';
    change.textContent = previous === undefined ? '—' : delta.format(last - previous);
    if (previous) change.textContent += ` (${percent.format((last - previous) / previous)})`;
    change.title = `Изменение к закрытию предыдущей свечи · ${selection.frame}`;
    if (selection.selectedCandle !== undefined && !history.candles.some(candle => candle.time === selection.selectedCandle)) {
      selection.selectedCandle = undefined;
    }
    setTime(candleTime, selection.selectedCandle ?? history.candles.at(-1)!.time);
    setTime(minuteTime, history.lastMinute ?? (selection.frame === '1m' ? history.candles.at(-1)!.time : undefined));
    setTime(checkTime, selection.checkedAt);
    delayBadge.hidden = false;
    delayBadge.title = 'Задержка источника MOEX. История публикуется отдельными снимками.';
    updateSession(history);
  }

  function updateSession(history: CachedHistory): void {
    const closure = moexClosure(history.updatedAt, history.closed);
    closedBadge.hidden = !closure;
    closedBadge.title = closure === 'hours' ? 'По московскому расписанию торгов' : 'Статус торгов на момент снимка';
  }

  function show(selection: Selection, history: CachedHistory): void {
    const previousFirst = displayed === selection ? selection.history?.candles[0]?.time : undefined;
    const position = previousFirst === undefined ? -1 : history.candles.findIndex(candle => candle.time === previousFirst);
    selection.history = history;
    displayed = selection;
    chart.show(history.candles, selection.frame, position >= 0 ? position : null, selection.instrument.ticker);
    setHeading(selection.instrument);
    updateQuote(selection, history);
    setActiveFrame(selection.frame);
  }

  function applySnapshot(selection: Selection, first: MarketPage): void {
    const current = selection.history;
    if (current && Date.parse(current.updatedAt) >= Date.parse(first.updatedAt)) return;
    const history = { ...first, nextPage: 1 };
    if (current && displayed === selection && current.candles.at(-1)!.time >= first.candles[0].time) {
      const offset = current.candles.findIndex(candle => candle.time >= first.candles[0].time);
      history.candles = [...current.candles.slice(0, offset), ...first.candles];
      const start = firstChangedCandle(current.candles, history.candles, offset);
      if (start < Math.max(history.candles.length, current.candles.length)) {
        chart.updateTail(current.candles, history.candles, start);
      }
      selection.history = history;
      updateQuote(selection, history);
    } else {
      show(selection, history);
    }
    void saveHistory(selection.key, history);
  }

  async function refresh(selection: Selection, signal?: AbortSignal, fresh = false): Promise<void> {
    const { instrument, frame, history } = selection;
    const tail = fresh || Boolean(signal && history);
    const cache = fresh ? 'no-store' : 'no-cache';
    try {
      let data = await loadMarketPage(instrument, frame, tail ? 'tail' : 0, signal, cache);
      if (tail && (!history || data.candles[0].time > history.candles.at(-1)!.time)) {
        data = await loadMarketPage(instrument, frame, 0, signal, cache);
      }
      if (signal?.aborted) throw signal.reason;
      if (requested === selection) {
        applySnapshot(selection, data);
        collection.observeSnapshot(selection.history?.updatedAt ?? data.updatedAt);
      }
    } finally {
      if (requested === selection) {
        selection.checkedAt = Date.now() / 1000;
        if (!displayed || displayed === selection) setTime(checkTime, selection.checkedAt);
      }
    }
  }

  refreshButton.addEventListener('click', async () => {
    const selection = requested;
    if (!selection || selection.loading) return;
    setLoading(selection, true);
    refreshStamp.textContent = 'Обновляем…';
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      await refresh(selection, controller.signal, true);
      if (requested === selection) {
        refreshStamp.textContent = '';
        setStatus('');
      }
    } catch (error) {
      if (requested === selection) {
        refreshStamp.textContent = '';
        setStatus(`${refreshError} ${controller.signal.aborted ? 'Истекло время ожидания.' : describeError(error)}`);
      }
    } finally {
      window.clearTimeout(timeout);
      setLoading(selection, false);
    }
  });

  async function select(instrument: Instrument, frame: Timeframe): Promise<void> {
    const key = `${instrument.ticker}/${frame}${usesMinuteGrid(frame) ? `@${minuteGridVersion}` : ''}`;
    if (requested?.key === key && requested.loading) return;
    if (requested?.key === key && displayed === requested && status.hidden) return;

    poll.setTask();
    refreshStamp.textContent = '';
    preferences.ticker = instrument.ticker;
    preferences.timeframe = frame;
    savePreferences(preferences);
    const selection: Selection = { instrument, frame, key, loading: true };
    requested = selection;
    setLoading(selection, true);
    if (!displayed) setHeading(instrument);
    setStatus(`Загрузка ${instrument.ticker} · ${frame}…`);

    try {
      const cached = await readHistory(key);
      if (requested !== selection) return;
      if (cached?.candles.length) {
        show(selection, cached);
        setStatus('');
      }
      await refresh(selection);
      if (requested === selection) setStatus('');
    } catch (error) {
      if (requested !== selection) return;
      if (!displayed) {
        chart.show(demoCandles.map(candle => ({ ...candle, volume: 0 })), 'D', null);
        $('market-source').textContent = 'Демо-данные · МСК';
      }
      setStatus(`${instrument.ticker} · ${frame}. ${describeError(error)}`);
    } finally {
      setLoading(selection, false);
      if (requested === selection) poll.setTask(async signal => {
        if (selection.loading) return;
        const recovering = !selection.history;
        setLoading(selection, true);
        try {
          await refresh(selection, signal, collection.isWaiting());
          if (recovering || status.textContent?.startsWith(refreshError)) setStatus('');
        } finally {
          setLoading(selection, false);
          if (requested === selection && displayed === selection && selection.history) {
            updateSession(selection.history);
          }
        }
      });
    }
  }

  async function loadEarlier(): Promise<void> {
    const selection = requested;
    let history = selection?.history;
    if (!selection || selection !== displayed || selection.loading || !history || history.nextPage >= history.pages) return;
    setLoading(selection, true);
    setStatus('Загрузка ранних свечей…');

    try {
      const firstTime = history.candles[0].time;
      while (history.nextPage < history.pages) {
        const page = await loadMarketPage(selection.instrument, selection.frame, history.nextPage);
        if (requested !== selection) return;
        if (page.updatedAt !== history.updatedAt) {
          await refresh(selection);
          break;
        }

        history = {
          ...history,
          nextPage: history.nextPage + 1,
          candles: combineCandles(page.candles, history.candles),
        };
        if (history.candles[0].time < firstTime) break;
      }
      if (requested !== selection) return;
      if (history.updatedAt === selection.history?.updatedAt) {
        show(selection, history);
        void saveHistory(selection.key, history);
      }
      setStatus('');
    } catch (error) {
      if (requested === selection) setStatus(describeError(error));
    } finally {
      setLoading(selection, false);
    }
  }

  for (const frame of timeframes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = frame;
    button.dataset.frame = frame;
    button.setAttribute('aria-pressed', String(frame === preferences.timeframe));
    button.addEventListener('click', () => void select(findInstrument(preferences.ticker)!, frame));
    frames.append(button);
  }

  installTickerSearch(preferences, instrument => void select(instrument, preferences.timeframe), () => savePreferences(preferences));
  chart.onNearStart(() => void loadEarlier());
  chart.onCandleSelection(time => {
    if (!displayed || displayed.selectedCandle === time) return;
    displayed.selectedCandle = time;
    setTime(candleTime, time);
  });
  void select(findInstrument(preferences.ticker)!, preferences.timeframe);
}
