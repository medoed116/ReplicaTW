import { mkdir, rm, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { timeframes } from '../src/data/instruments';
import type { Timeframe } from '../src/data/instruments';
import type { MarketPage } from '../src/data/market';

const previousBase = 'https://medoed116.github.io/pricesketch/data/market/';

type Get = (path: string) => Promise<unknown>;

async function published(path: string): Promise<unknown> {
  const response = await fetch(previousBase + path, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Предыдущий снимок недоступен: HTTP ${response.status}`);
  return response.json();
}

function page(value: unknown): MarketPage {
  const data = value as MarketPage;
  if (!data || !Number.isSafeInteger(data.pages) || data.pages < 1 || data.pages > 1000
    || !Number.isFinite(Date.parse(data.updatedAt)) || !Array.isArray(data.candles) || !data.candles.length) {
    throw new Error('Предыдущий снимок повреждён');
  }
  return data;
}

export async function preservePrevious(ticker: string, output: string, dataVersion: number, get: Get = published): Promise<string> {
  const staging = join(output, `.previous-${ticker}`);
  await rm(staging, { recursive: true, force: true });
  let success = '';
  try {
    for (const frame of timeframes) {
      const base = `${encodeURIComponent(ticker)}/${frame}`;
      const first = page(await get(`${base}/0.json`));
      if (!success) success = first.updatedAt;
      if (first.updatedAt !== success) throw new Error('Предыдущие интервалы относятся к разным снимкам');
      const pages = [first];
      for (let i = 1; i < first.pages; i++) pages.push(page(await get(`${base}/${i}.json`)));
      const tail = page(await get(`${base}/tail.json`));
      if ([...pages, tail].some(item => item.updatedAt !== success || item.pages !== first.pages)) {
        throw new Error('Предыдущий снимок изменился во время копирования');
      }
      const dir = join(staging, frame as Timeframe);
      await mkdir(dir, { recursive: true });
      await Promise.all(pages.map((item, i) => writeFile(join(dir, `${i}.json`), JSON.stringify({ ...item, dataVersion }))));
      await writeFile(join(dir, 'tail.json'), JSON.stringify({ ...tail, dataVersion }));
    }
    try {
      const tape = await get(`${encodeURIComponent(ticker)}/footprint.json`);
      await writeFile(join(staging, 'footprint.json'), JSON.stringify(tape));
    } catch {
      // Лента сделок не обязательна для показа истории свечей.
    }
    await rm(join(output, ticker), { recursive: true, force: true });
    await rename(staging, join(output, ticker));
    return success;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function copyPreviousDiagnostic(): Promise<void> {
  const response = await fetch('https://medoed116.github.io/pricesketch/data/sber-1h.json', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Прежняя карточка SBER недоступна: HTTP ${response.status}`);
  const text = await response.text();
  const data = JSON.parse(text);
  if (!Array.isArray(data.candles) || !data.candles.length) throw new Error('Прежняя карточка SBER пуста');
  await mkdir('dist/data', { recursive: true });
  await writeFile('dist/data/sber-1h.json', text);
}
