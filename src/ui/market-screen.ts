import { installLevels } from './gerchik-levels';
import { installHunter } from './harmonic-scanner';
import type { mountChart } from '../chart/candlesticks';
import { demoCandles } from '../data/demo';
import { findInstrument, minuteGridVersion, usesMinuteGrid } from '../data/instruments';
import type { Instrument, Timeframe } from '../data/instruments';
import { combineCandles, firstChangedCandle, loadMarketPage } from '../data/market';
import type { MarketPage } from '../data/market';
import { createMarketPoller } from '../data/market-polling';
import { moexClosure } from '../data/market-session';
import { readHistory, readPreferences, saveHistory, savePreferences } from '../data/market-storage';
import type { CachedHistory } from '../data/market-storage';
import { moscowTimeZone } from '../data/moscow-time';
import { installMarketCollection } from './market-collection';
import { installElderPanel } from './elder-panel';
import { installMarketLegend } from './market-legend';
import { describeError } from './network-log';
import { installTickerSearch } from './ticker-search';
import { installTimeframePicker } from './timeframe-picker';

const clock = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscowTimeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
const refreshError = 'Не удалось обновить свечи.';
const demoHistory = demoCandles.map(candle => ({ ...candle, volume: 0 }));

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
  $('strategies-open').addEventListener('click', () => {
    $<HTMLDialogElement>('indicators').close();
    $<HTMLDialogElement>('strategies').showModal();
  });
  const hunter = installHunter(chart.harmonic,select);
  installElderPanel(chart, select);
  installLevels(chart);
  const legend = installMarketLegend();
  const showFrame = installTimeframePicker(preferences.timeframe, frame => void select(findInstrument(preferences.ticker)!, frame));
  const status = $<HTMLParagraphElement>('market-status');
  const candleTime = $<HTMLTimeElement>('market-candle-time');
  const minuteTime = $<HTMLTimeElement>('market-minute-time');
  const checkTime = $<HTMLTimeElement>('market-check-time');
  const refreshButton = $<HTMLButtonElement>('market-refresh');
  const refreshStamp = $('market-refresh-status');
  const delayBadge = $('market-delay');
  const staleBadge = $('market-stale');
  const closedBadge = $('market-closed');
  const poll = createMarketPoller(error => setStatus(`${refreshError} ${describeError(error)}`));
  let requested: Selection | undefined;
  let displayed: Selection | undefined;
  let demo = false;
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

  function updateQuote(selection: Selection, history: CachedHistory): void {
    hunter(selection.instrument,selection.frame,history);
    chart.setTapeMarket(selection.instrument.ticker, selection.frame, history.updatedAt);
    const last = history.candles.at(-1)!;
    const selected = selection.selectedCandle === undefined ? undefined : history.candles.find(candle => candle.time === selection.selectedCandle);
    selection.selectedCandle = selected?.time;
    legend.showQuote(last, history.candles.at(-2), selection.frame);
    legend.showCandle(selected ?? last, Boolean(selected));
    setTime(candleTime, (selected ?? last).time);
    const lastMinute = history.lastMinute ?? (selection.frame === '1m' ? last.time : undefined);
    chart.alertSnapshot(selection.instrument.ticker, lastMinute);
    setTime(minuteTime, lastMinute);
    setTime(checkTime, selection.checkedAt);
    updateSession(selection, history);
  }

  function updateSession(selection: Selection, history: CachedHistory): void {
    const closure = moexClosure(history.updatedAt, history.closed);
    const lastMinute = history.lastMinute ?? (selection.frame === '1m' ? history.candles.at(-1)?.time : undefined);
    const age = lastMinute === undefined ? undefined : Math.max(0, Math.floor((Date.now() / 1000 - lastMinute) / 60));
    delayBadge.hidden = false;
    delayBadge.textContent = age === undefined ? 'возраст неизвестен' : `${age} мин назад`;
    delayBadge.title = 'Возраст начала последней опубликованной минутной свечи';
    staleBadge.hidden = Boolean(closure) || lastMinute === undefined || Date.now() - lastMinute * 1000 <= 20 * 60_000;
    closedBadge.hidden = !closure;
    closedBadge.title = closure === 'hours' ? 'По московскому расписанию торгов' : 'Статус торгов на момент снимка';
    chart.setCountdown(history.candles.at(-1)!, selection.frame, history);
  }

  function show(selection: Selection, history: CachedHistory): void {
    const previousFirst = displayed === selection ? selection.history?.candles[0]?.time : undefined;
    const position = previousFirst === undefined ? -1 : history.candles.findIndex(candle => candle.time === previousFirst);
    selection.history = history;
    displayed = selection;
    demo = false;
    chart.show(history.candles, selection.frame, position >= 0 ? position : null, selection.instrument.ticker);
    legend.showInstrument(selection.instrument);
    updateQuote(selection, history);
    showFrame(selection.frame);
  }

  function applySnapshot(selection: Selection, first: MarketPage): void {
    const current = selection.history?.dataVersion === first.dataVersion ? selection.history : undefined;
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
      if (tail && (!history || data.dataVersion !== history.dataVersion || data.candles[0].time > history.candles.at(-1)!.time)) {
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
      chart.checkAlerts();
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
    if (!displayed) {
      legend.showInstrument(instrument);
      showFrame(frame);
    }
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
        demo = true;
        chart.setTapeMarket(undefined, 'D');
        chart.show(demoHistory, 'D', null);
        const last = demoHistory.at(-1)!;
        legend.showCandle(last);
        setTime(candleTime, last.time);
        showFrame('D');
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
            updateSession(selection, selection.history);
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
        if (page.dataVersion !== history.dataVersion || page.updatedAt !== history.updatedAt) {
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

  installTickerSearch(preferences, instrument => void select(instrument, preferences.timeframe), () => savePreferences(preferences));
  chart.onNearStart(() => void loadEarlier());
  chart.onCandleSelection(candle => {
    if (displayed) {
      if (displayed.selectedCandle === candle?.time) return;
      displayed.selectedCandle = candle?.time;
    }
    const shown = candle ?? displayed?.history?.candles.at(-1) ?? (demo ? demoHistory.at(-1) : undefined);
    legend.showCandle(shown, Boolean(candle));
    setTime(candleTime, shown?.time);
  });
  window.setInterval(() => {
    if (displayed?.history) updateSession(displayed, displayed.history);
  }, 30_000);
  void select(findInstrument(preferences.ticker)!, preferences.timeframe);
}
