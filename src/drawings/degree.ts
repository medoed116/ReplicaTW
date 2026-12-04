export const degrees = [
  'Супермиллениум', 'Миллениум', 'Субмиллениум', 'Гранд Суперцикл', 'Суперцикл', 'Цикл',
  'Первичная', 'Промежуточная', 'Второстепенная', 'Минута', 'Минуэт', 'Субминуэт', 'Микро', 'Субмикро', 'Минускул',
] as const;

export function waveLabel(label: string, degree?: number): string {
  if (degree === undefined || !degrees[degree] || !label) return label;
  const roman = ['I', 'II', 'III', 'IV', 'V'];
  const circled = '①②③④⑤';
  const group = Math.floor(degree / 3);
  const digit = Number(label);
  const romanNumerals = group % 2 === 1;
  let value = digit && romanNumerals ? roman[digit - 1] : label;
  if (group >= 3) value = value.toLowerCase();
  if (degree % 3 === 1) return '(' + value + ')';
  if (degree % 3 === 0) return digit && value === label ? circled[digit - 1] : value + '\u20dd';
  return value;
}
