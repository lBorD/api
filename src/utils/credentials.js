// Regras de credencial de quem faz login (dona e funcionaria). Mudou aqui, muda
// no cadastro da dona e na senha da funcionaria ao mesmo tempo (api#63).

export const MIN_PASSWORD_LENGTH = 8;

// O bcrypt so le os primeiros 72 bytes: acima disso, o resto seria ignorado sem
// aviso e duas senhas diferentes passariam a valer como a mesma.
export const MAX_PASSWORD_BYTES = 72;

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_EMAIL_LENGTH = 254;

// Sem baixar a caixa: o login compara o e-mail exatamente como foi gravado.
export const normalizeEmail = (value) => (typeof value === 'string' ? value.trim() : '');

export const isValidEmail = (value) => (
  typeof value === 'string'
  && value.length <= MAX_EMAIL_LENGTH
  && EMAIL_PATTERN.test(value)
);

// As primeiras que alguem tenta num ataque de forca bruta. Comparadas sem caixa.
const COMMON_PASSWORDS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  '12345678910',
  '12341234',
  '87654321',
  '123123123',
  '1q2w3e4r',
  '1q2w3e4r5t',
  'qwer1234',
  'qwerty123',
  'qwertyuiop',
  'asdf1234',
  'asdfghjk',
  'abc12345',
  'abcd1234',
  'a1b2c3d4',
  'password',
  'password1',
  'password123',
  'iloveyou',
  'admin123',
  'administrador',
  'senha123',
  'senha1234',
  'senha12345',
  'senhasenha',
  'mudar123',
  '123mudar',
  'teamo123',
  'brasil123',
  'flamengo',
  'corinthians',
  'palmeiras',
  'beleza123',
  'beautyapp',
]);

// Mesma letra ou numero repetido: "aaaaaaaa", "11111111".
const SINGLE_CHARACTER = /^(.)\1+$/u;

// Devolve a mensagem para mostrar a quem cadastra, ou `null` se a senha serve.
export const getPasswordError = (value) => {
  if (typeof value !== 'string' || value.length < MIN_PASSWORD_LENGTH) {
    return `A senha deve ter ao menos ${MIN_PASSWORD_LENGTH} caracteres.`;
  }

  if (Buffer.byteLength(value, 'utf8') > MAX_PASSWORD_BYTES) {
    return `A senha deve ter no máximo ${MAX_PASSWORD_BYTES} caracteres (letras com acento contam como 2).`;
  }

  if (COMMON_PASSWORDS.has(value.toLowerCase()) || SINGLE_CHARACTER.test(value)) {
    return 'Essa senha é muito fácil de adivinhar. Escolha outra.';
  }

  return null;
};
