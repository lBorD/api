import crypto from 'crypto';

// O cadastro publico de dona fica fechado ate existir o cadastro de verdade, com
// teste gratis e verificacao de e-mail (api#63, api#67). Aberto, ele deixava
// qualquer um criar conta, descobrir quais e-mails ja tem conta (409) e, como
// dona, ocupar e-mails de terceiros como funcionaria.
//
// Enquanto isso, quem opera a API cria conta mandando o cabecalho
// `X-Registration-Key` com o valor de REGISTRATION_KEY (variavel do Render).
// Sem a variavel, o cadastro fica fechado para todos.
const digest = (value) => crypto.createHash('sha256').update(String(value)).digest();

export const requireRegistrationKey = (req, res, next) => {
  const expected = process.env.REGISTRATION_KEY;
  const received = req.get('X-Registration-Key');

  // Mesma resposta de rota inexistente: quem nao tem a chave nao sabe que ela existe.
  if (!expected || !received || !crypto.timingSafeEqual(digest(expected), digest(received))) {
    return res.status(404).json({ message: 'Não encontrado.' });
  }

  return next();
};
