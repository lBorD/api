import request from 'supertest';
import express from 'express';
import { getTrustProxyHops } from '../../src/config/proxy.js';

describe('getTrustProxyHops', () => {
  it('usa 3 saltos (cadeia do Render) quando nada foi configurado', () => {
    expect(getTrustProxyHops({})).toBe(3);
  });

  it.each([
    ['0', 0],
    ['1', 1],
    [' 2 ', 2],
  ])('respeita TRUST_PROXY_HOPS=%j', (value, expected) => {
    expect(getTrustProxyHops({ TRUST_PROXY_HOPS: value })).toBe(expected);
  });

  it.each(['', 'true', '-1', 'abc'])('ignora valor invalido %j e fica no padrao', (value) => {
    expect(getTrustProxyHops({ TRUST_PROXY_HOPS: value })).toBe(3);
  });
});

// Reproduz a cadeia medida no Render: conexao do proxy local e
// X-Forwarded-For "<cliente>, <Cloudflare>, <10.x do Render>".
describe('IP de quem chamou atras da cadeia do Render', () => {
  const app = express();
  app.set('trust proxy', getTrustProxyHops({}));
  app.get('/ip', (req, res) => res.json({ ip: req.ip }));

  it('enxerga o cliente, e nao a Cloudflare nem o 10.x', async () => {
    const response = await request(app)
      .get('/ip')
      .set('X-Forwarded-For', '177.10.20.30, 172.71.195.123, 10.226.90.65')
      .expect(200);

    expect(response.body.ip).toBe('177.10.20.30');
  });

  it('ignora o IP que o cliente forjou a esquerda do real', async () => {
    const response = await request(app)
      .get('/ip')
      .set('X-Forwarded-For', '1.2.3.4, 177.10.20.30, 172.71.195.123, 10.226.90.65')
      .expect(200);

    expect(response.body.ip).toBe('177.10.20.30');
  });
});
