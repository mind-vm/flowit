import { type Timestamp, timestampDate } from '@bufbuild/protobuf/wkt';

const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['second', 60],
  ['minute', 60],
  ['hour', 24],
  ['day', 30],
  ['month', 12],
  ['year', Number.POSITIVE_INFINITY],
];

/** "vor 5 Minuten" */
export function relative(ts: Timestamp | undefined, now = Date.now()): string {
  if (!ts) return '';
  let v = (timestampDate(ts).getTime() - now) / 1000;
  for (const [unit, size] of STEPS) {
    if (Math.abs(v) < size) return rtf.format(Math.round(v), unit);
    v /= size;
  }
  return '';
}

export const MODE_LABEL: Record<string, string> = { standard: 'Ablauf', blueprint: 'Blueprint' };
