import { moscowTimeZone } from '../data/moscow-time';
import { recordDebugEntry } from '../debug-log';
import { describeError } from './network-log';

const api = 'https://api.alor.ru/md/v2';
const quoteUrl = `${api}/Securities/MOEX:SBER/quotes`;
const clock = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: moscowTimeZone,
});
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
type Fields = Record<string, string>;

function validTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e12;
}

function quoteFields(payload: unknown): Fields {
  const quote: unknown = Array.isArray(payload) ? payload[0] : undefined;
  if (!quote || typeof quote !== 'object' || !('last_price' in quote)) {
    throw new Error('Алор вернул котировку в неожиданном формате.');
  }

  const price = quote.last_price;
  const timestamp = 'last_price_timestamp' in quote ? quote.last_price_timestamp : undefined;
  return {
    'Последняя цена': typeof price === 'number' && Number.isFinite(price) ? `${number.format(price)} ₽` : 'Недоступна',
    'Время сделки': validTimestamp(timestamp) ? `${clock.format(timestamp * 1000)} МСК` : 'Недоступно',
  };
}

function candleFields(payload: unknown): Fields {
  if (!payload || typeof payload !== 'object' || !('history' in payload) || !Array.isArray(payload.history)) {
    throw new Error('Алор вернул свечи в неожиданном формате.');
  }

  let latest = 0;
  for (const candle of payload.history) {
    if (!candle || !validTimestamp(candle.time)) throw new Error('Алор вернул свечу с некорректным временем.');
    latest = Math.max(latest, candle.time);
  }

  return {
    'Число свечей': String(payload.history.length),
    'Начало последней свечи': latest ? `${clock.format(latest * 1000)} МСК` : 'Нет свечей за последний час',
    'Возраст последней свечи': latest ? `${number.format((Date.now() / 1000 - latest) / 60)} мин` : '—',
  };
}

function renderFields(list: HTMLDListElement, fields: Fields): void {
  list.replaceChildren();
  for (const [label, value] of Object.entries(fields)) {
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = value;
    list.append(term, detail);
  }
}

async function check(
  results: HTMLElement, title: string, url: string, readFields: (payload: unknown) => Fields,
): Promise<void> {
  const section = document.createElement('section');
  const heading = document.createElement('h3');
  const list = document.createElement('dl');
  heading.textContent = title;
  section.append(heading, list);
  results.append(section);

  const fields = { URL: url, 'Статус ответа': 'Ожидаем ответ…' };
  renderFields(list, fields);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);

  let response: Response | undefined;
  try {
    response = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
    fields['Статус ответа'] = `HTTP ${response.status}`;
    if (!response.ok) {
      throw new Error(response.status === 429
        ? 'Алор ограничил частоту запросов (HTTP 429).'
        : `Алор вернул HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}.`);
    }
    renderFields(list, { ...fields, ...readFields(await response.json()) });
  } catch (error) {
    if (!response) fields['Статус ответа'] = 'HTTP-ответ недоступен';
    let message = describeError(error);
    if (controller.signal.aborted) {
      message = 'Алор не ответил за 10 секунд.';
    } else if (!response && error instanceof TypeError) {
      message += ' · Возможная причина: CORS, сертификат HTTPS или сеть. Браузер не уточнил причину.';
    }
    renderFields(list, { ...fields, 'Ошибка': message });
    recordDebugEntry('error', `Алор · GET ${url} · ${fields['Статус ответа']} · ${message}`);
  } finally {
    window.clearTimeout(timer);
  }
}

export function installAlorCheck(): void {
  const button = document.querySelector<HTMLButtonElement>('#alor-check-button')!;
  const results = document.querySelector<HTMLElement>('#alor-check-results')!;

  button.addEventListener('click', async () => {
    const to = Math.floor(Date.now() / 1000);
    const params = new URLSearchParams({ exchange: 'MOEX', symbol: 'SBER', tf: '60', from: String(to - 3600), to: String(to) });
    results.replaceChildren();
    results.hidden = false;
    button.disabled = true;
    try {
      await Promise.all([
        check(results, 'Котировка SBER', quoteUrl, quoteFields),
        check(results, 'Минутные свечи SBER', `${api}/history?${params}`, candleFields),
      ]);
    } finally {
      button.disabled = false;
    }
  });
}
