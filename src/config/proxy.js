// Quantos proxies ficam entre a internet e a API (api#63). Com o numero certo,
// `req.ip` e o IP de quem chamou; com um numero menor, vira o IP de um proxy que
// todo mundo compartilha, e o limite de tentativas por IP vira um limite global.
//
// No Render sao 3, medido em producao em 2026-11-29 (com 1, o `/status` mostrou
// um IP interno 10.x). A requisicao chega assim:
//   cliente -> Cloudflare -> balanceador do Render (10.x) -> proxy local -> API
// A conexao vem do proxy local, e o X-Forwarded-For chega como
//   "<cliente>, <Cloudflare>, <10.x do Render>"
// Confiar em 3 saltos (proxy local, 10.x e Cloudflare) deixa `req.ip` = cliente.
// Um IP forjado pelo cliente fica a esquerda do real (a Cloudflare acrescenta o
// IP verdadeiro depois dele), entao continua ignorado.
//
// Conferir depois de todo deploy, com DUAS chamadas:
//   curl -H 'Accept: application/json' <api>/status
//     -> `clientIp` tem de ser o seu IP publico (se for de proxy: saltos de menos);
//   curl -H 'Accept: application/json' -H 'X-Forwarded-For: 1.2.3.4' <api>/status
//     -> continua o seu IP, nunca 1.2.3.4 (se virar 1.2.3.4: saltos demais, e
//        qualquer um forja o IP e escapa do limite por IP).
// Se o Render mudar a cadeia, ajustar TRUST_PROXY_HOPS no painel, sem deploy.
const DEFAULT_TRUST_PROXY_HOPS = 3;

export const getTrustProxyHops = (env = process.env) => {
  const hops = Number.parseInt(env.TRUST_PROXY_HOPS, 10);
  return Number.isInteger(hops) && hops >= 0 ? hops : DEFAULT_TRUST_PROXY_HOPS;
};
