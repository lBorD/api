// Meses no fuso do negocio, e nao em UTC (api#76). Um atendimento de 31/12 as
// 22h em Sao Paulo e 01/01 01h em UTC: no relatorio ele tem de cair em dezembro.
export const BUSINESS_TIME_ZONE = 'America/Sao_Paulo';

const MONTH_KEY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

const formatters = new Map();

const getFormatter = (timeZone) => {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }));
  }

  return formatters.get(timeZone);
};

const getZonedParts = (date, timeZone) => getFormatter(timeZone)
  .formatToParts(date)
  .reduce((parts, { type, value }) => (
    type === 'literal' ? parts : { ...parts, [type]: Number(value) }
  ), {});

// Quanto o relogio do fuso esta a frente (ou atras) de UTC naquele instante.
const getOffsetMs = (date, timeZone) => {
  const parts = getZonedParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const wholeSeconds = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - wholeSeconds;
};

// `{ year, month }` ou `null` quando o texto nao e `YYYY-MM`.
export const parseMonthKey = (value) => {
  const match = typeof value === 'string' ? MONTH_KEY_PATTERN.exec(value) : null;
  return match ? { year: Number(match[1]), month: Number(match[2]) } : null;
};

export const formatMonthKey = ({ year, month }) => `${year}-${String(month).padStart(2, '0')}`;

export const addMonths = ({ year, month }, amount) => {
  const index = year * 12 + (month - 1) + amount;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
};

// Quantos meses de `from` ate `to`, contando os dois.
export const countMonths = (from, to) => (to.year * 12 + to.month) - (from.year * 12 + from.month) + 1;

// Instante em que o mes comeca no fuso (meia-noite do dia 1).
export const getMonthStart = ({ year, month }, timeZone = BUSINESS_TIME_ZONE) => {
  const guess = Date.UTC(year, month - 1, 1);
  const firstOffset = getOffsetMs(new Date(guess), timeZone);
  const result = guess - firstOffset;
  // Se o fuso mudar de horario bem na virada, o segundo calculo acerta.
  const secondOffset = getOffsetMs(new Date(result), timeZone);
  return new Date(secondOffset === firstOffset ? result : guess - secondOffset);
};

// Mes (`YYYY-MM`) em que o instante cai no fuso.
export const getMonthKeyOf = (date, timeZone = BUSINESS_TIME_ZONE) => {
  const parts = getZonedParts(new Date(date), timeZone);
  return formatMonthKey({ year: parts.year, month: parts.month });
};
