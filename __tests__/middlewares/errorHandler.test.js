import request from 'supertest';
import express from 'express';
import { jsonErrorHandler } from '../../src/middlewares/errorHandler.js';

const buildApp = () => {
  const app = express();
  app.use(express.json({ limit: '1kb' }));
  app.post('/echo', (req, res) => res.json(req.body));
  app.get('/boom', () => {
    throw new Error('segredo interno: conexao do banco');
  });
  app.use(jsonErrorHandler);
  return app;
};

describe('jsonErrorHandler', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    console.error.mockRestore();
  });

  it('responde 400 em JSON para corpo malformado, sem pilha', async () => {
    const response = await request(buildApp())
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{"email": ')
      .expect(400);

    expect(response.headers['content-type']).toMatch(/json/);
    expect(response.body).toEqual({ message: 'Corpo da requisição inválido.' });
    expect(response.text).not.toMatch(/at |SyntaxError/);
  });

  it('responde 413 para corpo grande demais', async () => {
    const response = await request(buildApp())
      .post('/echo')
      .send({ notes: 'x'.repeat(2048) })
      .expect(413);

    expect(response.body).toEqual({ message: 'Requisição grande demais.' });
  });

  it('mantem o status de outros erros do cliente, sem pilha no log', async () => {
    const response = await request(buildApp())
      .post('/echo')
      .set('Content-Type', 'application/json; charset=latin1')
      .send('{"a":1}')
      .expect(415);

    expect(response.body).toEqual({ message: 'Requisição inválida.' });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('responde 500 generico para erro inesperado', async () => {
    const response = await request(buildApp())
      .get('/boom')
      .expect(500);

    expect(response.body).toEqual({ message: 'Erro no servidor.' });
    expect(response.text).not.toContain('segredo');
  });
});
