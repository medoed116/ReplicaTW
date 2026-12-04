import type { Instrument } from '../data/instruments';

const priceSteps: Record<Instrument['ticker'], { step: number; decimals: number }> = {
  IRUS: { step: 0.01, decimals: 2 },
  'IRUS.P': { step: 0.5, decimals: 1 },
  'USDRUB.P': { step: 0.01, decimals: 2 },
  GD1: { step: 0.1, decimals: 1 },
  NG1: { step: 0.001, decimals: 3 },
  SBER: { step: 0.01, decimals: 2 },
};

export function priceStep(ticker?: Instrument['ticker']): number | undefined {
  return ticker ? priceSteps[ticker].step : undefined;
}

export function createPriceLabelFormatter(ticker?: Instrument['ticker']) {
  const rule = ticker ? priceSteps[ticker] : undefined;
  const precision = rule ? { maximumFractionDigits: rule.decimals } : { maximumSignificantDigits: 8 };
  const price = new Intl.NumberFormat('ru-RU', precision);
  const delta = new Intl.NumberFormat('ru-RU', { ...precision, signDisplay: 'exceptZero' });

  return (value: number, signed = false): string => {
    const rounded = rule ? Math.sign(value) * Math.round(Math.abs(value) / rule.step) * rule.step : value;
    return (signed ? delta : price).format(rounded === 0 ? 0 : rounded);
  };
}
