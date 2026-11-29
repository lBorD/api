// Ultimo middleware do server.js. Sem ele, um JSON malformado cai no tratador
// padrao do Express, que responde em HTML e, fora de NODE_ENV=production, com a
// pilha do erro (api#63). Aqui toda resposta de erro e JSON e sem detalhe interno.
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

  console.error('Erro não tratado:', err);
  return res.status(500).json({ message: 'Erro no servidor.' });
};
