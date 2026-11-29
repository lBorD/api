import { getTrustProxyHops } from '../../src/config/proxy.js';

describe('getTrustProxyHops', () => {
  it('usa 1 salto (Render) quando nada foi configurado', () => {
    expect(getTrustProxyHops({})).toBe(1);
  });

  it.each([
    ['0', 0],
    ['2', 2],
    [' 3 ', 3],
  ])('respeita TRUST_PROXY_HOPS=%j', (value, expected) => {
    expect(getTrustProxyHops({ TRUST_PROXY_HOPS: value })).toBe(expected);
  });

  it.each(['', 'true', '-1', 'abc'])('ignora valor invalido %j e fica em 1', (value) => {
    expect(getTrustProxyHops({ TRUST_PROXY_HOPS: value })).toBe(1);
  });
});
