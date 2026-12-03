import { mountTradingViewWidget, supportsWidgetFrame } from '../chart/tradingview-widget';
import type { WidgetTimeframe } from '../chart/tradingview-widget';
import type { mountChart } from '../chart/candlesticks';
import { demoCandles } from '../data/demo';
import { findInstrument, timeframes } from '../data/instruments';
import type { EmbeddedInstrument, Instrument, Timeframe } from '../data/instruments';
import { combineCandles, firstChangedCandle, loadMarketPage } from '../data/market';
import type { MarketPage } from '../data/market';
import { createMarketPoller } from '../data/market-polling';
import { moexClosure } from '../data/market-session';
import { readHistory, readPreferences, saveHistory, savePreferences } from '../data/market-storage';
import type { CachedHistory } from '../data/market-storage';
import { moscowTimeZone } from '../data/moscow-time';
import { describeError } from './network-log';
import { installTickerSearch } from './ticker-search';

const price = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const delta = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4, signDisplay: 'exceptZero' });
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const clock = new Intl.DateTimeFormat('ru-RU', { timeZone: moscowTimeZone, dateStyle: 'short', timeStyle: 'short' });
const minutes = new Intl.NumberFormat('ru-RU');
const refreshError = 'Не удалось обновить свечи.';

interface Selection {
  instrument: Instrument;
  frame: Timeframe;
  key: string;
  history?: CachedHistory;
  loading: boolean;
}

export function installMarketScreen(chart: ReturnType<typeof mountChart>): void {
  const preferences = readPreferences();
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
  const frames = $<HTMLDivElement>('timeframes');
  const status = $<HTMLParagraphElement>('market-status');
  const localChart = $('chart-area');
  const velocityChart = $('velocity-chart');
  const marketQuote = $('market-quote');
  const quote = $('market-price');
  const change = $('market-change');
  const updated = $<HTMLTimeElement>('market-updated');
  const delayBadge = $('market-delay');
  const closedBadge = $('market-closed');
  const poll = createMarketPoller(error => setStatus(`${refreshError} ${describeError(error)}`));
  let requested: Selection | undefined;
  let displayed: Selection | undefined;

  function updateCandleStamp(history: CachedHistory): void {
    const date = new Date(history.candles.at(-1)!.time * 1000);
    const age = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
    updated.dateTime = date.toISOString();
    updated.textContent = `Свеча ${clock.format(date)} МСК · ${minutes.format(age)} мин назад`;
    updated.title = 'Время начала последней свечи';
  }

  window.setInterval(() => {
    if (!document.hidden && displayed?.history) updateCandleStamp(displayed.history);
  }, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && displayed?.history) updateCandleStamp(displayed.history);
  });

  function setStatus(message: string): void {
    status.textContent = message;
    status.hidden = !message;
  }

  function setHeading(instrument: Instrument): void {
    $('current-ticker').textContent = instrument.ticker;
    $('instrument-name').textContent = instrument.name;
    const source = $('market-source');
    source.textContent = instrument.source;
    if ('attribution' in instrument) {
      const link = document.createElement('a');
      link.href = instrument.attribution;
      link.textContent = instrument.source;
      source.replaceChildren(link);
    }
  }

  function setActiveFrame(frame: Timeframe, embedded = false): void {
    for (const button of frames.querySelectorAll('button')) {
      const active = button.dataset.frame === frame;
      button.disabled = embedded && !supportsWidgetFrame(button.dataset.frame);
      button.title = button.disabled ? '10m недоступен в виджете TradingView' : '';
      button.setAttribute('aria-pressed', String(active));
      if (active) {
        if (button.offsetLeft < frames.scrollLeft) frames.scrollLeft = button.offsetLeft;
        const right = button.offsetLeft + button.offsetWidth;
        if (right > frames.scrollLeft + frames.clientWidth) frames.scrollLeft = right - frames.clientWidth;
      }
    }
  }

  function showEmbedded(
    selection: Selection, instrument: EmbeddedInstrument, frame: WidgetTimeframe,
  ): void {
    displayed = selection;
    setHeading(instrument);
    setActiveFrame(frame, true);
    updated.removeAttribute('datetime');
    updated.removeAttribute('title');
    updated.textContent = '';
    delayBadge.hidden = closedBadge.hidden = true;
    marketQuote.hidden = true;
    localChart.hidden = true;
    $<HTMLButtonElement>('indicators-toggle').disabled = true;
    $('indicators-toggle').title = 'Индикаторы доступны на графике приложения';
    chart.disableDrawings();
    velocityChart.hidden = false;
    setStatus('');
    mountTradingViewWidget(velocityChart, instrument, frame, () => {
      if (requested === selection) setStatus('График Velocity Trade не загрузился. Откройте его по ссылке TradingView.');
    });
  }

  function updateQuote(selection: Selection, history: CachedHistory): void {
    const last = history.candles.at(-1)!.close;
    const previous = history.candles.at(-2)?.close;
    quote.textContent = price.format(last);
    change.className = previous === undefined ? '' : last > previous ? 'up' : last < previous ? 'down' : '';
    change.textContent = previous === undefined ? '—' : delta.format(last - previous);
    if (previous) change.textContent += ` (${percent.format((last - previous) / previous)})`;
    change.title = `Изменение к закрытию предыдущей свечи · ${selection.frame}`;
    const archived = selection.instrument.ticker === 'XAGUSD';
    updateCandleStamp(history);
    delayBadge.hidden = archived;
    delayBadge.title = 'Задержка источника MOEX. История публикуется отдельными снимками.';
    updateSession(selection, history);
  }

  function updateSession(selection: Selection, history: CachedHistory): void {
    const closure = selection.instrument.ticker === 'XAGUSD' ? undefined : moexClosure(history.updatedAt, history.closed);
    closedBadge.hidden = !closure;
    closedBadge.title = closure === 'hours' ? 'По московскому расписанию торгов' : 'Статус торгов на момент снимка';
  }

  function show(selection: Selection, history: CachedHistory): void {
    const previousFirst = displayed === selection ? selection.history?.candles[0]?.time : undefined;
    const position = previousFirst === undefined ? -1 : history.candles.findIndex(candle => candle.time === previousFirst);
    selection.history = history;
    displayed = selection;
    if (!velocityChart.hidden) {
      velocityChart.hidden = true;
      velocityChart.replaceChildren();
      localChart.hidden = false;
      $<HTMLButtonElement>('indicators-toggle').disabled = false;
      $('indicators-toggle').title = '';
      marketQuote.hidden = false;
    }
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
      const earliest = Math.max(current.candles[0].time, first.candles[0].time);
      const offset = current.candles.findIndex(candle => candle.time >= earliest);
      const tail = combineCandles(current.candles.slice(offset), first.candles.filter(candle => candle.time >= earliest));
      history.candles = [...current.candles.slice(0, offset), ...tail];
      const start = firstChangedCandle(current.candles, history.candles, offset);
      if (start < history.candles.length) chart.updateTail(current.candles, history.candles, start);
      selection.history = history;
      updateQuote(selection, history);
    } else {
      show(selection, history);
    }
    void saveHistory(selection.key, history);
  }

  async function refresh(selection: Selection, signal?: AbortSignal): Promise<void> {
    const { instrument, frame, history } = selection;
    let data = await loadMarketPage(instrument, frame, signal && history ? 'tail' : 0, signal);
    if (signal && history && data.candles[0].time > history.candles.at(-1)!.time) {
      data = await loadMarketPage(instrument, frame, 0, signal);
    }
    if (signal?.aborted) throw signal.reason;
    if (requested === selection) applySnapshot(selection, data);
  }

  async function select(instrument: Instrument, frame: Timeframe): Promise<void> {
    const embeddedFrame = supportsWidgetFrame(frame) ? frame : '4h';
    const effectiveFrame = 'widgetSymbol' in instrument ? embeddedFrame : frame;
    const key = `${instrument.ticker}/${effectiveFrame}`;
    if (requested?.key === key && requested.loading) return;
    if (requested?.key === key && displayed === requested && status.hidden) return;

    poll();
    preferences.ticker = instrument.ticker;
    preferences.timeframe = effectiveFrame;
    savePreferences(preferences);
    const selection: Selection = { instrument, frame: effectiveFrame, key, loading: true };
    requested = selection;
    if ('widgetSymbol' in instrument) {
      selection.loading = false;
      showEmbedded(selection, instrument, embeddedFrame);
      return;
    }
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
      selection.loading = false;
      if (requested === selection) poll(async signal => {
        if (selection.loading) return;
        const recovering = !selection.history;
        selection.loading = true;
        try {
          await refresh(selection, signal);
          if (recovering || status.textContent?.startsWith(refreshError)) setStatus('');
        } finally {
          selection.loading = false;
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
    selection.loading = true;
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
      selection.loading = false;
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
  void select(findInstrument(preferences.ticker)!, preferences.timeframe);
}
