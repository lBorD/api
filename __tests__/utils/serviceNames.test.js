import { formatServiceNames } from '../../src/utils/serviceNames.js';

describe('formatServiceNames', () => {
  it('junta servicos diferentes com +', () => {
    expect(formatServiceNames(['Maquiagem', 'Penteado'])).toBe('Maquiagem + Penteado');
  });

  it('agrupa o servico repetido na primeira vez em que aparece', () => {
    expect(formatServiceNames(['Maquiagem', 'Penteado', 'Maquiagem'])).toBe('2x Maquiagem + Penteado');
  });

  it('ignora nome vazio e devolve texto vazio sem servico', () => {
    expect(formatServiceNames(['Maquiagem', null, 'Maquiagem'])).toBe('2x Maquiagem');
    expect(formatServiceNames([])).toBe('');
  });
});
