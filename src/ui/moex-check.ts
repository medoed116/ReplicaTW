import type { MoexCandle } from '../data/moex';
import { moscowTimeZone } from '../data/moscow-time';
import { describeError } from './network-log';

const candleTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscowTimeZone,
  dateStyle: 'short',
  timeStyle: 'short',
});
const candleNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 });

function renderCandle(title: string, candle: MoexCandle): HTMLLIElement {
  const item = document.createElement('li');
  const heading = document.createElement('h3');
  heading.textContent = title;

  const time = document.createElement('time');
  const date = new Date(candle.time * 1000);
  time.dateTime = date.toISOString();
  time.textContent = `${candleTime.format(date)} МСК`;

  const metrics = document.createElement('dl');
  const values = [
    ['Открытие', candle.open],
    ['Максимум', candle.high],
    ['Минимум', candle.low],
    ['Закрытие', candle.close],
    ['Объём', candle.volume],
  ] as const;
  for (const [name, value] of values) {
    const label = document.createElement('dt');
    label.textContent = name;
    const number = document.createElement('dd');
    number.textContent = candleNumber.format(value);
    metrics.append(label, number);
  }

  item.append(heading, time, metrics);
  return item;
}

export function installMoexCheck(): void {
  const button = document.querySelector<HTMLButtonElement>('#moex-check-button')!;
  const card = document.querySelector<HTMLElement>('#moex-check')!;
  const status = document.querySelector<HTMLParagraphElement>('#moex-check-status')!;
  const details = document.querySelector<HTMLUListElement>('#moex-check-candles')!;

  button.addEventListener('click', async () => {
    button.disabled = true;
    card.hidden = false;
    card.scrollIntoView({ block: 'nearest' });
    status.classList.remove('moex-error');
    status.textContent = 'Запрашиваем часовые свечи SBER…';
    details.replaceChildren();

    try {
      const response = await fetch(`${import.meta.env.BASE_URL}data/sber-1h.json`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Данные MOEX недоступны (HTTP ${response.status}).`);
      const data = await response.json() as { updatedAt: string; candles: MoexCandle[] };
      if (!Array.isArray(data.candles) || !Number.isFinite(Date.parse(data.updatedAt))) {
        throw new Error('Некорректный файл данных MOEX.');
      }
      const candles = data.candles;
      const updatedAt = candleTime.format(new Date(data.updatedAt));
      status.textContent = `SBER · 1 ч · Получено свечей — ${candles.length}. Обновлено ${updatedAt} МСК`;

      const first = candles[0];
      const last = candles.at(-1);
      if (first && last) {
        details.append(renderCandle('Первая свеча', first), renderCandle('Последняя свеча', last));
      }
    } catch (error) {
      status.classList.add('moex-error');
      status.textContent = describeError(error);
    } finally {
      button.disabled = false;
    }
  });
}
