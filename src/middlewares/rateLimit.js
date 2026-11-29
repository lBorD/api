import { MemoryStore, ipKeyGenerator, rateLimit } from 'express-rate-limit';

// Limites de tentativa do login e do cadastro (api#63).
//
// Ficam em memoria: zeram em deploy ou reinicio e valem para uma instancia so. Se
// a API passar a rodar em mais de uma instancia, trocar o store por um compartilhado.
//
// No login, tres limites somam forcas:
// - conta + IP (apertado): quem erra a senha a partir de uma rede para logo;
// - IP (medio): uma rede testando muitas contas;
// - conta (folgado, 100 em 1 h): muitas redes atacando a mesma conta.
// O apertado e por conta + IP para que alguem que sabe o e-mail da dona nao
// consiga travar o acesso dela so errando a senha de outra rede.
//
// So conta como falha o 400 (e-mail ou senha incorretos). Erro do servidor (500)
// nao pode gastar tentativa, senao uma queda do banco deixa todo mundo bloqueado
// depois que ele volta. O 403 (funcionaria desativada) tambem nao: a senha estava
// certa e a mensagem certa e "acesso desativado", nao "muitas tentativas".

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

export const LOGIN_FAILURES_PER_ACCOUNT_AND_IP = 10;
export const LOGIN_FAILURES_PER_IP = 30;
// Folgado de proposito: e a defesa contra muitas redes atacando a mesma conta,
// mas tambem e o unico limite que um terceiro consegue usar para travar a dona
// (precisa de ~10 redes em 1 h). Mais apertado, travar fica facil demais.
export const LOGIN_FAILURES_PER_ACCOUNT = 100;
export const REGISTRATIONS_PER_IP = 10;

const TOO_MANY_LOGIN_ATTEMPTS = 'Muitas tentativas de login. Aguarde alguns minutos e tente de novo.';
const TOO_MANY_REGISTRATIONS = 'Muitos cadastros feitos desta rede. Tente de novo mais tarde.';

const stores = [];

const createStore = () => {
  const store = new MemoryStore();
  stores.push(store);
  return store;
};

const respondWith = (message) => (req, res, next, options) => (
  res.status(options.statusCode).json({ message })
);

// "Sem caixa": "Maria@x.com" e "maria@x.com" contam juntas, para trocar a caixa
// nao zerar o limite.
const emailOf = (req) => (
  typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
);

const ipOf = (req) => ipKeyGenerator(req.ip);

const isNotInvalidCredentials = (req, res) => res.statusCode !== 400;

const loginOptions = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: isNotInvalidCredentials,
  handler: respondWith(TOO_MANY_LOGIN_ATTEMPTS),
};

export const loginIpLimiter = rateLimit({
  ...loginOptions,
  windowMs: FIFTEEN_MINUTES,
  limit: LOGIN_FAILURES_PER_IP,
  keyGenerator: (req) => `ip:${ipOf(req)}`,
  store: createStore(),
});

export const loginAccountAndIpLimiter = rateLimit({
  ...loginOptions,
  windowMs: FIFTEEN_MINUTES,
  limit: LOGIN_FAILURES_PER_ACCOUNT_AND_IP,
  keyGenerator: (req) => `email-ip:${emailOf(req)}|${ipOf(req)}`,
  store: createStore(),
});

export const loginAccountLimiter = rateLimit({
  ...loginOptions,
  windowMs: ONE_HOUR,
  limit: LOGIN_FAILURES_PER_ACCOUNT,
  // Sem e-mail no corpo, a chave cai no IP: o controller recusa com 400 do mesmo jeito.
  keyGenerator: (req) => (emailOf(req) ? `email:${emailOf(req)}` : `ip:${ipOf(req)}`),
  store: createStore(),
});

export const registerIpLimiter = rateLimit({
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  windowMs: ONE_HOUR,
  limit: REGISTRATIONS_PER_IP,
  keyGenerator: (req) => `ip:${ipOf(req)}`,
  store: createStore(),
  handler: respondWith(TOO_MANY_REGISTRATIONS),
});

// Para os testes comecarem com os contadores zerados.
export const resetRateLimits = async () => {
  await Promise.all(stores.map((store) => store.resetAll()));
};
