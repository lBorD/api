// Ultimo middleware do server.js (api#63). Sem ele, um JSON malformado cai no
// tratador padrao do Express, que responde em HTML e, fora de
// NODE_ENV=production, com a pilha do erro. Aqui a resposta e sempre JSON e sem
// detalhe interno.
//
// Atencao: no Express 4, um handler `async` que rejeita sem try/catch NAO chega
// aqui. Os controllers precisam tratar os proprios erros.
// eslint-disable-next-line no-unused-vars
export const jsonErrorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Corpo da requisição inválido.' });
  }

  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Requisição grande demais.' });
  }

  // Demais erros do cliente que o body-parser marca como exibiveis (charset nao
  // suportado, requisicao abortada...): mantem o status, sem pilha no log.
  const status = Number(err?.status || err?.statusCode);
  if (err?.expose && status >= 400 && status < 500) {
    return res.status(status).json({ message: 'Requisição inválida.' });
  }

  console.error('Erro não tratado:', err);
  return res.status(500).json({ message: 'Erro no servidor.' });
};
