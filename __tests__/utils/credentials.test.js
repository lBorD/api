import {
  MIN_PASSWORD_LENGTH,
  getPasswordError,
  isValidEmail,
  normalizeEmail,
} from '../../src/utils/credentials.js';

describe('credenciais', () => {
  describe('getPasswordError', () => {
    it.each([
      'cilios2026',
      'Unha&Esmalte',
      'minha senha longa com espacos',
      'çé'.repeat(18),
    ])('aceita %j', (password) => {
      expect(getPasswordError(password)).toBeNull();
    });

    it.each([
      [undefined],
      [null],
      [12345678],
      [''],
      ['a'.repeat(MIN_PASSWORD_LENGTH - 1)],
    ])('pede o minimo de caracteres para %j', (password) => {
      expect(getPasswordError(password)).toBe('A senha deve ter ao menos 8 caracteres.');
    });

    it('recusa acima de 72 bytes, que o bcrypt cortaria sem avisar', () => {
      expect(getPasswordError('ab'.repeat(36))).toBeNull();
      expect(getPasswordError(`${'ab'.repeat(36)}c`)).toBe('A senha deve ter no máximo 72 caracteres (letras com acento contam como 2).');
      // "ç" e "é" ocupam 2 bytes cada: 37 caracteres ja passam de 72 bytes.
      expect(getPasswordError(`${'çé'.repeat(18)}ç`)).toBe('A senha deve ter no máximo 72 caracteres (letras com acento contam como 2).');
    });

    it.each(['12345678', 'senha123', 'SENHA123', 'Password1', 'aaaaaaaa', '11111111'])(
      'recusa senha facil de adivinhar %j',
      (password) => {
        expect(getPasswordError(password)).toBe('Essa senha é muito fácil de adivinhar. Escolha outra.');
      },
    );
  });

  describe('e-mail', () => {
    it('apara espacos sem mudar a caixa', () => {
      expect(normalizeEmail('  Maria@Estudio.com ')).toBe('Maria@Estudio.com');
      expect(normalizeEmail(undefined)).toBe('');
    });

    it('valida formato e tamanho', () => {
      expect(isValidEmail('maria@estudio.com')).toBe(true);
      expect(isValidEmail('maria@estudio')).toBe(false);
      expect(isValidEmail('maria estudio@x.com')).toBe(false);
      expect(isValidEmail(`${'a'.repeat(250)}@x.com`)).toBe(false);
      expect(isValidEmail({})).toBe(false);
    });
  });
});
