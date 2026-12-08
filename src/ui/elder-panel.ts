import type { mountChart, ChartMarketState } from '../chart/candlesticks';
import { elderSignal } from '../chart/elder-signals';
import type { ElderOscillator, ElderSignal } from '../chart/elder-signals';
import { instruments, timeframes } from '../data/instruments';
import type { Instrument, Timeframe } from '../data/instruments';
import { loadDataVersion, loadMarketPage } from '../data/market';
import type { MoexCandle } from '../data/moex';
import './elder-panel.css';

const preferenceKey = 'pricesketch.elder.oscillator';
const scanInterval = 30_000;
const price = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 });
type ScanRow = { instrument: Instrument; timeframe: Timeframe; signal: ElderSignal; candles: MoexCandle[]; failed?: boolean };

export function installElderPanel(chart: ReturnType<typeof mountChart>, select: (instrument: Instrument, frame: Timeframe) => Promise<void>): void {
  document.querySelector<HTMLButtonElement>('#elder-open')!.addEventListener('click', () => {
    document.querySelector<HTMLDialogElement>('#indicators')!.close();
    dialog.showModal();
  });

  const dialog = document.createElement('dialog');
  dialog.className = 'drawing-style elder-sheet';
  dialog.setAttribute('aria-labelledby', 'elder-title');
  dialog.innerHTML = `
    <header class="debug-heading"><h2 id="elder-title">Три экрана Элдера</h2>
      <div><button type="button" data-action="collapse" aria-label="Свернуть панель">−</button>
      <button type="button" data-action="close" aria-label="Закрыть">×</button></div>
    </header>
    <div class="elder-controls">
      <label>Осциллятор <select aria-label="Осциллятор">
        <option value="stochastic">Stochastic (5,3)</option><option value="force">Force Index (2)</option>
      </select></label>
      <button type="button" data-action="start">Запустить обход</button>
      <button type="button" data-action="stop" disabled>Остановить</button>
    </div>
    <p class="elder-summary" role="status">Выберите инструмент или запустите обход.</p>
    <p class="elder-method">Старший экран: EMA 65/130 и рост или снижение гистограммы MACD (60,130,45), рассчитанные по текущим свечам. Сильный сигнал требует разворота осциллятора и закрытия за экстремумом предыдущей свечи. Данные считаются по последней закрытой свече.</p>
    <div class="elder-list"><div class="elder-list-head"><span>Инструмент · период</span><span>Сигнал</span><span>Вход · стоп</span></div><ul></ul></div>`;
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
  const rows = new Map<string, ScanRow>();
  const lastSeen = new Map<string, number>();
  let current: ChartMarketState = { timeframe: '1h', candles: [] };
  let scanController: AbortController | undefined;
  let collapseRequested = false;
  let audio: AudioContext | undefined;
  let titleTimer = 0;
  const originalTitle = document.title;

  try { oscillatorSelect.value = localStorage.getItem(preferenceKey) === 'force' ? 'force' : 'stochastic'; } catch { /* Используется осциллятор по умолчанию. */ }
  oscillatorSelect.addEventListener('change', () => {
    try { localStorage.setItem(preferenceKey, oscillatorSelect.value); } catch { /* Выбор действует до закрытия страницы. */ }
    for (const row of rows.values()) row.signal = elderSignal(row.candles, oscillatorSelect.value as ElderOscillator);
    renderRows();
  });

  const stateKey = (ticker: string, frame: Timeframe) => `${ticker}/${frame}`;
  function displayPrice(value?: number): string { return value === undefined ? '—' : price.format(value); }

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
    const signal = elderSignal(candles, oscillatorSelect.value as ElderOscillator);
    const seen = lastSeen.get(key);
    const row = { instrument, timeframe, candles, signal };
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
        || timeframes.indexOf(a.timeframe) - timeframes.indexOf(b.timeframe);
    });
    for (const row of ordered) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `elder-row elder-${row.signal.status.toLowerCase().replace(' ', '-')}`;
      button.innerHTML = `<span>${row.instrument.ticker} <small>${row.timeframe}</small></span>
        <strong>${row.failed ? 'нет данных' : row.signal.status}</strong>
        <span>${row.signal.entry === undefined ? '—' : `${displayPrice(row.signal.entry)} · ${displayPrice(row.signal.stop)}`}</span>`;
      button.addEventListener('click', () => void select(row.instrument, row.timeframe));
      item.append(button);
      list.append(item);
    }
  }

  function applyCurrent(state: ChartMarketState): void {
    current = state;
    const instrument = instruments.find(candidate => candidate.ticker === state.ticker);
    if (instrument && state.candles.length) {
      updateRow(instrument, state.timeframe, state.candles, false);
      summary.textContent = `${instrument.ticker} · ${state.timeframe} · ${rows.get(stateKey(instrument.ticker, state.timeframe))?.signal.status ?? 'WAIT'}`;
    }
  }

  async function scan(signal: AbortSignal): Promise<void> {
    const jobs = instruments.flatMap(instrument => timeframes.map(timeframe => ({ instrument, timeframe })));
    let next = 0;
    let completed = 0;
    const version = await loadDataVersion(signal);
    summary.textContent = `Обход: 0 из ${jobs.length}`;
    async function worker(): Promise<void> {
      while (!signal.aborted) {
        const job = jobs[next++];
        if (!job) return;
        const { instrument, timeframe } = job;
        try {
          const candles = current.ticker === instrument.ticker && current.timeframe === timeframe && current.candles.length
            ? current.candles
            : (await loadMarketPage(instrument, timeframe, 'tail', signal, 'no-cache', version)).candles;
          if (signal.aborted) return;
          updateRow(instrument, timeframe, candles, true);
        } catch {
          if (signal.aborted) return;
          rows.set(stateKey(instrument.ticker, timeframe), {
            instrument, timeframe, candles: [], signal: { status: 'WAIT', candleTime: 0 }, failed: true,
          });
        }
        completed++;
        summary.textContent = `Обход: ${completed} из ${jobs.length}`;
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

  startButton.addEventListener('click', () => {
    if (scanController) return;
    audio ??= new AudioContext();
    void audio.resume();
    scanController = new AbortController();
    startButton.disabled = true;
    stopButton.disabled = false;
    void runLoop(scanController).finally(() => {
      scanController = undefined;
      startButton.disabled = false;
      stopButton.disabled = true;
    });
  });
  stopButton.addEventListener('click', () => scanController?.abort());
  dialog.querySelector<HTMLButtonElement>('[data-action="collapse"]')!.addEventListener('click', () => {
    badge.hidden = false;
    collapseRequested = true;
    dialog.close();
  });
  dialog.querySelector<HTMLButtonElement>('[data-action="close"]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (collapseRequested) collapseRequested = false;
    else scanController?.abort();
  });
  chart.subscribeMarketState(applyCurrent);
}
