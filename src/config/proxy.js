// Quantos proxies ficam entre a internet e a API (api#63). Com o numero certo,
// `req.ip` e o IP de quem chamou; com um numero menor, vira o IP de um proxy que
// todo mundo compartilha, e o limite de tentativas por IP vira um limite global.
//
// Padrao 1 (Render). Se o `/status` mostrar em `clientIp` um IP que nao e o seu,
// ajuste TRUST_PROXY_HOPS no painel do Render, sem precisar de deploy de codigo.
const DEFAULT_TRUST_PROXY_HOPS = 1;

export const getTrustProxyHops = (env = process.env) => {
  const hops = Number.parseInt(env.TRUST_PROXY_HOPS, 10);
  return Number.isInteger(hops) && hops >= 0 ? hops : DEFAULT_TRUST_PROXY_HOPS;
};
