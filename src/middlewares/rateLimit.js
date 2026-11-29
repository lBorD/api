import { MemoryStore, ipKeyGenerator, rateLimit } from 'express-rate-limit';

// Limites de tentativa do login e do cadastro (api#63).
//
// Ficam em memoria: zeram em deploy/reinicio e valem para uma instancia so. Se a
// API passar a rodar em mais de uma instancia, trocar o store por um compartilhado.
//
// O limite principal e por conta (e-mail), que nao depende do IP. O por IP e mais
// folgado porque o IP depende do `trust proxy` (server.js): se o Render tiver mais
// saltos que o configurado, todo mundo chega com o mesmo IP e um limite apertado
// viraria um limite global.

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

export const LOGIN_FAILURES_PER_ACCOUNT = 10;
export const LOGIN_FAILURES_PER_IP = 30;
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

// Mesma regra de comparacao do login, so que sem caixa: "Maria@x.com" e
// "maria@x.com" contam juntas, para trocar a caixa nao zerar o limite.
const accountKey = (req) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return email ? `email:${email}` : `ip:${ipKeyGenerator(req.ip)}`;
};

const baseOptions = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
};

export const loginIpLimiter = rateLimit({
  ...baseOptions,
  windowMs: FIFTEEN_MINUTES,
  limit: LOGIN_FAILURES_PER_IP,
  // So conta falha: quem entra certo nao gasta tentativa.
  skipSuccessfulRequests: true,
  store: createStore(),
  handler: respondWith(TOO_MANY_LOGIN_ATTEMPTS),
});

export const loginAccountLimiter = rateLimit({
  ...baseOptions,
  windowMs: FIFTEEN_MINUTES,
  limit: LOGIN_FAILURES_PER_ACCOUNT,
  skipSuccessfulRequests: true,
  keyGenerator: accountKey,
  store: createStore(),
  handler: respondWith(TOO_MANY_LOGIN_ATTEMPTS),
});

export const registerIpLimiter = rateLimit({
  ...baseOptions,
  windowMs: ONE_HOUR,
  limit: REGISTRATIONS_PER_IP,
  store: createStore(),
  handler: respondWith(TOO_MANY_REGISTRATIONS),
});

// Para os testes comecarem com os contadores zerados.
export const resetRateLimits = async () => {
  await Promise.all(stores.map((store) => store.resetAll()));
};
