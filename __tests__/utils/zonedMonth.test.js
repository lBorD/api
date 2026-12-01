import {
  addMonths,
  countMonths,
  formatMonthKey,
  getMonthKeyOf,
  getMonthStart,
  parseMonthKey,
} from '../../src/utils/zonedMonth.js';

describe('zonedMonth', () => {
  it('o mes comeca a meia-noite de Sao Paulo, 03h em UTC', () => {
    expect(getMonthStart({ year: 2026, month: 1 }).toISOString()).toBe('2026-01-01T03:00:00.000Z');
    expect(getMonthStart({ year: 2025, month: 12 }).toISOString()).toBe('2025-12-01T03:00:00.000Z');
  });

  it('respeita o horario de verao de outro fuso', () => {
    // Nova York em abril esta em UTC-4; em janeiro, em UTC-5.
    expect(getMonthStart({ year: 2026, month: 4 }, 'America/New_York').toISOString())
      .toBe('2026-04-01T04:00:00.000Z');
    expect(getMonthStart({ year: 2026, month: 1 }, 'America/New_York').toISOString())
      .toBe('2026-01-01T05:00:00.000Z');
    expect(getMonthStart({ year: 2026, month: 1 }, 'UTC').toISOString())
      .toBe('2026-01-01T00:00:00.000Z');
  });

  it('horario de verao que pula a meia-noite do dia 1 nao joga o mes para tras', () => {
    // Em 1949-12 e 1966-11 o relogio de Sao Paulo pulou de 00h para 01h no dia 1.
    ['1949-12', '1966-11'].forEach((key) => {
      const [year, month] = key.split('-').map(Number);
      const start = getMonthStart({ year, month });

      expect(start.toISOString()).toBe(`${key}-01T03:00:00.000Z`);
      expect(getMonthKeyOf(start)).toBe(key);
      expect(getMonthKeyOf(new Date(start.getTime() - 1))).not.toBe(key);
    });

    // Fevereiro de 2019 ainda estava no horario de verao (UTC-2).
    expect(getMonthStart({ year: 2019, month: 2 }).toISOString()).toBe('2019-02-01T02:00:00.000Z');
  });

  it('31/12 as 22h em Sao Paulo ainda e dezembro', () => {
    expect(getMonthKeyOf('2026-01-01T01:00:00.000Z')).toBe('2025-12');
    expect(getMonthKeyOf('2026-01-01T02:59:59.999Z')).toBe('2025-12');
    expect(getMonthKeyOf('2026-01-01T03:00:00.000Z')).toBe('2026-01');
    expect(getMonthKeyOf(new Date('2026-06-15T12:00:00.000Z'))).toBe('2026-06');
  });

  it('le e escreve YYYY-MM', () => {
    expect(parseMonthKey('2026-01')).toEqual({ year: 2026, month: 1 });
    expect(parseMonthKey('2026-12')).toEqual({ year: 2026, month: 12 });
    expect(formatMonthKey({ year: 2026, month: 3 })).toBe('2026-03');
  });

  it.each(['2026-13', '2026-00', '2026-1', '26-01', '2026/01', '', null, 202601, '0050-01', '1999-12', '2101-01'])(
    'recusa mes invalido %j',
    (value) => {
      expect(parseMonthKey(value)).toBeNull();
    },
  );

  it('soma e conta meses atravessando o ano', () => {
    expect(addMonths({ year: 2025, month: 12 }, 1)).toEqual({ year: 2026, month: 1 });
    expect(addMonths({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(addMonths({ year: 2026, month: 5 }, 24)).toEqual({ year: 2028, month: 5 });
    expect(countMonths({ year: 2025, month: 1 }, { year: 2026, month: 12 })).toBe(24);
    expect(countMonths({ year: 2026, month: 3 }, { year: 2026, month: 3 })).toBe(1);
    expect(countMonths({ year: 2026, month: 3 }, { year: 2026, month: 2 })).toBe(0);
  });
});
