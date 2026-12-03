import type { Instrument, PublishedInstrument } from '../data/instruments';

const priceSteps: Record<PublishedInstrument['ticker'], { step: number; decimals: number }> = {
  'IRUS.P': { step: 0.5, decimals: 1 },
  'USDRUB.P': { step: 0.01, decimals: 2 },
  GD1: { step: 0.1, decimals: 1 },
  NG1: { step: 0.001, decimals: 3 },
  // Архив XAGUSD публикует цены с точностью до тысячной.
  XAGUSD: { step: 0.001, decimals: 3 },
  SBER: { step: 0.01, decimals: 2 },
};

export function createPriceLabelFormatter(ticker?: Instrument['ticker']) {
  const rule = ticker && ticker !== 'BRENT' ? priceSteps[ticker] : undefined;
  const precision = rule ? { maximumFractionDigits: rule.decimals } : { maximumSignificantDigits: 8 };
  const price = new Intl.NumberFormat('ru-RU', precision);
  const delta = new Intl.NumberFormat('ru-RU', { ...precision, signDisplay: 'exceptZero' });

  return (value: number, signed = false): string => {
    const rounded = rule ? Math.sign(value) * Math.round(Math.abs(value) / rule.step) * rule.step : value;
    return (signed ? delta : price).format(rounded === 0 ? 0 : rounded);
  };
}
