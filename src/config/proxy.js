// Quantos proxies ficam entre a internet e a API (api#63). Com o numero certo,
// `req.ip` e o IP de quem chamou; com um numero menor, vira o IP de um proxy que
// todo mundo compartilha, e o limite de tentativas por IP vira um limite global.
//
// Padrao 1 (Render). Conferir depois de todo deploy, com DUAS chamadas:
//   curl -H 'Accept: application/json' <api>/status
//     -> `clientIp` tem de ser o seu IP publico (se for de proxy: saltos de menos);
//   curl -H 'Accept: application/json' -H 'X-Forwarded-For: 1.2.3.4' <api>/status
//     -> continua o seu IP, nunca 1.2.3.4 (se virar 1.2.3.4: saltos demais, e
//        qualquer um forja o IP e escapa do limite por IP).
// Errado, ajustar TRUST_PROXY_HOPS no painel do Render, sem deploy de codigo.
const DEFAULT_TRUST_PROXY_HOPS = 1;

export const getTrustProxyHops = (env = process.env) => {
  const hops = Number.parseInt(env.TRUST_PROXY_HOPS, 10);
  return Number.isInteger(hops) && hops >= 0 ? hops : DEFAULT_TRUST_PROXY_HOPS;
};
