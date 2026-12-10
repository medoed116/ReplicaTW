import type { mountChart, ChartMarketState } from '../chart/candlesticks';
import { elderScanSignal, elderWarmupBars } from '../chart/elder-signals';
import type { ElderOscillator, ElderSignal } from '../chart/elder-signals';
import { installElderHistory } from './elder-history';
import { instruments, intradaySeconds, timeframes } from '../data/instruments';
import type { Instrument, Timeframe } from '../data/instruments';
import { loadDataVersion, loadMarketPage } from '../data/market';
import type { MoexCandle } from '../data/moex';
import './elder-panel.css';

const preferenceKey = 'pricesketch.elder.oscillator';
const stylePreferenceKey = 'pricesketch.elder.trading-style';
const flatPreferenceKey = 'pricesketch.elder.flat-filter';
const scanInterval = 30_000;
const price = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 });
type TradingStyle = 'intraday' | 'swing';
const styleFrames: Record<TradingStyle, Timeframe[]> = {
  intraday: timeframes.filter(frame => (intradaySeconds[frame] ?? 0) >= 300 && (intradaySeconds[frame] ?? Infinity) <= 3600),
  swing: timeframes.filter(frame => ['1h', '3h', '4h', 'D'].includes(frame)),
};
const styleNames: Record<TradingStyle, string> = { intraday: 'Внутри дня', swing: 'Неделя (свинг)' };
type ScanRow = { instrument: Instrument; timeframe: Timeframe; signal: ElderSignal; candles: MoexCandle[]; historical: boolean; flatFiltered: boolean; ready: boolean; warmup: number };

export function installElderPanel(chart: ReturnType<typeof mountChart>, select: (instrument: Instrument, frame: Timeframe) => Promise<void>): void {
  document.querySelector<HTMLButtonElement>('#elder-open')!.addEventListener('click', () => {
    document.querySelector<HTMLDialogElement>('#strategies')!.close();
    dialog.showModal();
  });

  const dialog = document.createElement('dialog');
  dialog.className = 'drawing-style elder-sheet';
  dialog.setAttribute('aria-labelledby', 'elder-title');
  dialog.innerHTML = `
    <header class="debug-heading"><div class="elder-heading-main"><h2 id="elder-title">Три экрана Элдера</h2>
      <div class="elder-modes" role="group" aria-label="Стиль торговли">
        <button type="button" data-style="intraday" aria-pressed="true">Внутри дня</button>
        <button type="button" data-style="swing" aria-pressed="false">Неделя (свинг)</button>
      </div></div>
      <div><button type="button" data-action="collapse" aria-label="Свернуть панель">−</button>
      <button type="button" data-action="close" aria-label="Закрыть">×</button></div>
    </header>
    <nav class="elder-tabs" role="tablist" aria-label="Режим панели">
      <button type="button" role="tab" aria-selected="true" data-tab="scanner">Сканер</button>
      <button type="button" role="tab" aria-selected="false" data-tab="history">История</button>
    </nav>
    <label class="elder-flat-filter"><input type="checkbox"> Фильтр боковика</label>
    <section class="elder-scanner" data-panel="scanner">
    <div class="elder-controls">
      <label>Осциллятор <select aria-label="Осциллятор">
        <option value="stochastic">Stochastic (5,3)</option><option value="force">Force Index (2)</option>
      </select></label>
      <button type="button" data-action="start">Запустить обход</button>
      <button type="button" data-action="stop" disabled>Остановить</button>
    </div>
    <p class="elder-summary" role="status">Выберите инструмент или запустите обход.</p>
    <p class="elder-method">Старший экран: EMA 65/130 и MACD (60,130,45). Сильный сигнал требует разворота осциллятора и закрытия за экстремумом предыдущей свечи. Если на последней закрытой свече сигнала нет, показывается последнее найденное срабатывание в загруженной истории; нажмите строку, чтобы перейти к нему на графике.</p>
    <div class="elder-list"><div class="elder-list-head"><span>Инструмент · период</span><span>Сигнал</span><span>Вход · стоп</span></div><ul></ul></div>
    </section>`;
  document.body.append(dialog);

  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = 'elder-badge';
  badge.textContent = 'Элдер';
  badge.hidden = true;
  badge.addEventListener('click', () => { badge.hidden = true; dialog.showModal(); });
  document.body.append(badge);

  const summary = dialog.querySelector<HTMLElement>('.elder-summary')!;
  const list = dialog.querySelector<HTMLUListElement>('.elder-list ul')!;
  const oscillatorSelect = dialog.querySelector<HTMLSelectElement>('select')!;
  const startButton = dialog.querySelector<HTMLButtonElement>('[data-action="start"]')!;
  const stopButton = dialog.querySelector<HTMLButtonElement>('[data-action="stop"]')!;
  const flatFilterInput = dialog.querySelector<HTMLInputElement>('.elder-flat-filter input')!;
  const styleButtons = [...dialog.querySelectorAll<HTMLButtonElement>('[data-style]')];
  const rows = new Map<string, ScanRow>();
  const lastSeen = new Map<string, number>();
  let current: ChartMarketState = { timeframe: '1h', candles: [] };
  let scanController: AbortController | undefined;
  let restartRequested = false;
  let tradingStyle: TradingStyle = 'intraday';
  let collapseRequested = false;
  let audio: AudioContext | undefined;
  let titleTimer = 0;
  const originalTitle = document.title;
  const updateHistory = installElderHistory(dialog, chart, () => oscillatorSelect.value as ElderOscillator, () => flatFilterInput.checked);
  const tabButtons = [...dialog.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  for (const button of tabButtons) button.addEventListener('click', () => {
    const tab = button.dataset.tab;
    for (const item of tabButtons) item.setAttribute('aria-selected', String(item === button));
    for (const panel of dialog.querySelectorAll<HTMLElement>('[data-panel]')) panel.hidden = panel.dataset.panel !== tab;
  });

  try { oscillatorSelect.value = localStorage.getItem(preferenceKey) === 'force' ? 'force' : 'stochastic'; } catch { /* Используется осциллятор по умолчанию. */ }
  try { tradingStyle = localStorage.getItem(stylePreferenceKey) === 'swing' ? 'swing' : 'intraday'; } catch { /* Используется режим по умолчанию. */ }
  try { flatFilterInput.checked = localStorage.getItem(flatPreferenceKey) !== 'false'; } catch { flatFilterInput.checked = true; }

  const stateKey = (ticker: string, frame: Timeframe) => `${ticker}/${frame}`;
  function displayPrice(value?: number): string { return value === undefined ? '—' : price.format(value); }
  function visibleFrames(): Timeframe[] { return styleFrames[tradingStyle]; }
  function signalFor(candles: MoexCandle[]): Pick<ScanRow, 'signal'|'historical'|'flatFiltered'|'ready'|'warmup'> {
    const result = elderScanSignal(candles, oscillatorSelect.value as ElderOscillator, flatFilterInput.checked);
    const { historical, flatFiltered, ready, warmup, ...signal } = result;
    return { signal, historical, flatFiltered, ready, warmup };
  }

  function updateStyleButtons(): void {
    for (const button of styleButtons) button.setAttribute('aria-pressed', String(button.dataset.style === tradingStyle));
  }

  function refreshModeRows(): void {
    const frames = visibleFrames();
    for (const [key, row] of rows) if (!frames.includes(row.timeframe)) rows.delete(key);
    const instrument = instruments.find(candidate => candidate.ticker === current.ticker);
    if (instrument && frames.includes(current.timeframe) && current.candles.length) {
      rows.set(stateKey(instrument.ticker, current.timeframe), {
        instrument, timeframe: current.timeframe, candles: current.candles, ...signalFor(current.candles),
      });
    }
    renderRows();
    summary.textContent = scanController
      ? `Обход (${styleNames[tradingStyle]}): 0 из ${instruments.length * frames.length}`
      : `${rows.size} строк · ${styleNames[tradingStyle]}`;
  }

  updateStyleButtons();
  for (const button of styleButtons) button.addEventListener('click', () => {
    const nextStyle = button.dataset.style as TradingStyle;
    if (nextStyle === tradingStyle) return;
    tradingStyle = nextStyle;
    try { localStorage.setItem(stylePreferenceKey, tradingStyle); } catch { /* Выбор действует до закрытия страницы. */ }
    updateStyleButtons();
    refreshModeRows();
    if (scanController) {
      restartRequested = true;
      scanController.abort();
    }
  });

  oscillatorSelect.addEventListener('change', () => {
    try { localStorage.setItem(preferenceKey, oscillatorSelect.value); } catch { /* Выбор действует до закрытия страницы. */ }
    for (const row of rows.values()) Object.assign(row, signalFor(row.candles));
    renderRows();
    updateHistory(current);
  });

  flatFilterInput.addEventListener('change', () => {
    try { localStorage.setItem(flatPreferenceKey, String(flatFilterInput.checked)); } catch { /* Выбор действует до закрытия страницы. */ }
    for (const row of rows.values()) Object.assign(row, signalFor(row.candles));
    renderRows();
    updateHistory(current);
  });

  function showAlert(row: ScanRow): void {
    if (row.signal.status !== 'STRONG BUY' && row.signal.status !== 'STRONG SELL') return;
    summary.textContent = `${row.signal.status} · ${row.instrument.ticker} · ${row.timeframe}`;
    const heading = dialog.querySelector<HTMLElement>('.debug-heading')!;
    heading.classList.remove('elder-flash');
    void heading.offsetWidth;
    heading.classList.add('elder-flash');
    window.clearTimeout(titleTimer);
    document.title = `● ${row.signal.status} · pricesketch`;
    titleTimer = window.setTimeout(() => { document.title = originalTitle; }, 8_000);
    if (audio?.state === 'running') {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.frequency.value = row.signal.status === 'STRONG BUY' ? 880 : 440;
      gain.gain.setValueAtTime(0.0001, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.15, audio.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.3);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + 0.32);
    }
  }

  function updateRow(instrument: Instrument, timeframe: Timeframe, candles: MoexCandle[], notify: boolean): void {
    const key = stateKey(instrument.ticker, timeframe);
    const computed = signalFor(candles);
    const { signal } = computed;
    const seen = lastSeen.get(key);
    const row = { instrument, timeframe, candles, ...computed };
    rows.set(key, row);
    if (seen !== undefined && signal.candleTime > seen
      && (signal.status === 'STRONG BUY' || signal.status === 'STRONG SELL')) showAlert(row);
    if (notify && signal.candleTime > (seen ?? 0)) lastSeen.set(key, signal.candleTime);
    renderRows();
  }

  function renderRows(): void {
    list.replaceChildren();
    const ordered = [...rows.values()].sort((a, b) => {
      const priority = (status: ElderSignal['status']) => status === 'STRONG BUY' || status === 'STRONG SELL' ? 0 : status === 'EARLY BUY' ? 1 : 2;
      return priority(a.signal.status) - priority(b.signal.status)
        || a.instrument.ticker.localeCompare(b.instrument.ticker)
        || visibleFrames().indexOf(a.timeframe) - visibleFrames().indexOf(b.timeframe);
    });
    for (const row of ordered) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `elder-row elder-${row.signal.status.toLowerCase().replace(' ', '-')}`;
      const signalTime = row.historical ? new Date(row.signal.candleTime * 1000).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
      const note = row.historical ? `Срабатывание · ${signalTime}` : row.signal.status === 'WAIT' && !row.ready ? `Прогрев ${Math.max(0, row.candles.length - 1)}/${row.warmup}` : row.signal.status === 'WAIT' && row.flatFiltered ? 'Отфильтровано: боковик' : '';
      button.innerHTML = `<span>${row.instrument.ticker} <small>${row.timeframe}</small></span>
        <span class="elder-row-signal"><strong>${row.signal.status}</strong>${note ? `<small>${note}</small>` : ''}</span>
        <span>${row.signal.entry === undefined ? '—' : `${displayPrice(row.signal.entry)} · ${displayPrice(row.signal.stop)}`}</span>`;
      button.addEventListener('click', () => {
        void (async () => {
          await select(row.instrument, row.timeframe);
          if (row.signal.status !== 'WAIT') chart.focusCandle(row.signal.candleTime);
        })();
      });
      item.append(button);
      list.append(item);
    }
  }

  function applyCurrent(state: ChartMarketState): void {
    current = state;
    updateHistory(state);
    const instrument = instruments.find(candidate => candidate.ticker === state.ticker);
    if (instrument && visibleFrames().includes(state.timeframe) && state.candles.length) {
      updateRow(instrument, state.timeframe, state.candles, false);
      const row = rows.get(stateKey(instrument.ticker, state.timeframe));
      summary.textContent = `${instrument.ticker} · ${state.timeframe} · ${row?.signal.status ?? 'WAIT'}${row?.historical ? ' · последнее срабатывание в истории' : ''}`;
    }
  }

  async function scan(signal: AbortSignal): Promise<void> {
    const frames = visibleFrames();
    const jobs = instruments.flatMap(instrument => frames.map(timeframe => ({ instrument, timeframe })));
    let next = 0;
    let completed = 0;
    const version = await loadDataVersion(signal);
    summary.textContent = `Обход (${styleNames[tradingStyle]}): 0 из ${jobs.length}`;
    async function worker(): Promise<void> {
      while (!signal.aborted) {
        const job = jobs[next++];
        if (!job) return;
        const { instrument, timeframe } = job;
        try {
          const candles = current.ticker === instrument.ticker && current.timeframe === timeframe && current.candles.length - 1 >= elderWarmupBars
            ? current.candles
            : (await loadMarketPage(instrument, timeframe, 0, signal, 'no-cache', version)).candles;
          if (signal.aborted) return;
          updateRow(instrument, timeframe, candles, true);
        } catch {
          if (signal.aborted) return;
          rows.delete(stateKey(instrument.ticker, timeframe));
        }
        completed++;
        summary.textContent = `Обход (${styleNames[tradingStyle]}): ${completed} из ${jobs.length}`;
        renderRows();
      }
    }
    await Promise.all([worker(), worker(), worker()]);
  }

  async function runLoop(controller: AbortController): Promise<void> {
    while (!controller.signal.aborted && (dialog.open || !badge.hidden)) {
      try { await scan(controller.signal); } catch { if (!controller.signal.aborted) summary.textContent = 'Не удалось загрузить список свечей.'; }
      if (controller.signal.aborted || (!dialog.open && badge.hidden)) return;
      await new Promise<void>(resolve => {
        const timer = window.setTimeout(done, scanInterval);
        function done(): void {
          window.clearTimeout(timer);
          controller.signal.removeEventListener('abort', done);
          resolve();
        }
        controller.signal.addEventListener('abort', done, { once: true });
      });
    }
  }

  function startScan(): void {
    if (scanController) return;
    audio ??= new AudioContext();
    void audio.resume();
    const controller = new AbortController();
    scanController = controller;
    startButton.disabled = true;
    stopButton.disabled = false;
    void runLoop(controller).finally(() => {
      if (scanController === controller) {
        scanController = undefined;
        startButton.disabled = false;
        stopButton.disabled = true;
      }
      if (restartRequested) {
        restartRequested = false;
        if (dialog.open || !badge.hidden) startScan();
      }
    });
  }
  startButton.addEventListener('click', startScan);
  stopButton.addEventListener('click', () => { restartRequested = false; scanController?.abort(); });
  dialog.querySelector<HTMLButtonElement>('[data-action="collapse"]')!.addEventListener('click', () => {
    badge.hidden = false;
    collapseRequested = true;
    dialog.close();
  });
  dialog.querySelector<HTMLButtonElement>('[data-action="close"]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (collapseRequested) collapseRequested = false;
    else { restartRequested = false; scanController?.abort(); }
  });
  chart.subscribeMarketState(applyCurrent);
}
