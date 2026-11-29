import request from 'supertest';
import express from 'express';
import authRoutes from '../../src/routes/authRoutes.js';
import User from '../../src/models/User.js';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import {
  LOGIN_FAILURES_PER_ACCOUNT,
  LOGIN_FAILURES_PER_ACCOUNT_AND_IP,
  LOGIN_FAILURES_PER_IP,
  resetRateLimits,
} from '../../src/middlewares/rateLimit.js';

// Igual ao server.js: 1 proxy na frente, entao o IP de quem chamou e o ultimo do
// X-Forwarded-For.
const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use('/auth', authRoutes);

const INVALID = { message: 'E-mail ou senha incorretos.' };
const TOO_MANY = { message: 'Muitas tentativas de login. Aguarde alguns minutos e tente de novo.' };
const DEFAULT_IP = '198.51.100.1';

const attempt = (email, { password = 'wrongpassword', ip = DEFAULT_IP, forwardedFor } = {}) => request(app)
  .post('/auth/login')
  .set('X-Forwarded-For', forwardedFor ?? ip)
  .send({ email, password });

const fail = async (times, email, options) => {
  for (let i = 0; i < times; i += 1) {
    await attempt(email, options).expect(400);
  }
};

describe('Auth Routes', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    process.env.JWT_SECRET = 'test-secret';
    await resetRateLimits();
  });

  describe('POST /auth/login', () => {
    it('deve fazer login com sucesso', async () => {
      User.findOne.mockResolvedValue({
        id: 1,
        email: 'test@example.com',
        password: 'hashedPassword'
      });
      bcrypt.compare.mockResolvedValue(true);
      jwt.sign.mockReturnValue('mock-jwt-token');

      const response = await attempt('test@example.com', { password: 'password123' }).expect(200);

      expect(response.body).toEqual({
        token: 'mock-jwt-token',
        success: true,
        user: {
          id: 1,
          name: 'test@example.com',
          email: 'test@example.com',
          role: 'owner',
        },
      });
    });

    it('responde igual para e-mail inexistente e senha errada', async () => {
      User.findOne.mockResolvedValueOnce(null);
      const missing = await attempt('nonexistent@example.com').expect(400);

      User.findOne.mockResolvedValueOnce({ id: 1, email: 'test@example.com', password: 'hashedPassword' });
      bcrypt.compare.mockResolvedValueOnce(false);
      const wrong = await attempt('test@example.com').expect(400);

      expect(missing.body).toEqual(INVALID);
      expect(wrong.body).toEqual(INVALID);
    });

    it('deve retornar 500 sem detalhes internos', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      User.findOne.mockRejectedValue(new Error('Erro de banco de dados'));

      const response = await attempt('test@example.com', { password: 'password123' }).expect(500);

      expect(response.body).toEqual({ message: 'Erro no servidor.' });
      console.error.mockRestore();
    });
  });

  describe('Limite de tentativas', () => {
    beforeEach(() => {
      User.findOne.mockResolvedValue(null);
    });

    it(`bloqueia a conta naquela rede depois de ${LOGIN_FAILURES_PER_ACCOUNT_AND_IP} falhas`, async () => {
      await fail(LOGIN_FAILURES_PER_ACCOUNT_AND_IP, 'alvo@example.com');

      const blocked = await attempt('alvo@example.com').expect(429);

      expect(blocked.body).toEqual(TOO_MANY);
      expect(blocked.headers).toHaveProperty('ratelimit');
      // A tentativa bloqueada nem chega ao banco.
      expect(User.findOne).toHaveBeenCalledTimes(LOGIN_FAILURES_PER_ACCOUNT_AND_IP);
    });

    it('quem sabe o e-mail da dona nao trava o acesso dela de outra rede', async () => {
      await fail(LOGIN_FAILURES_PER_ACCOUNT_AND_IP, 'dona@example.com', { ip: '203.0.113.66' });
      await attempt('dona@example.com', { ip: '203.0.113.66' }).expect(429);

      await attempt('dona@example.com', { ip: '198.51.100.20' }).expect(400);
    });

    it('conta o mesmo e-mail com caixa e espacos diferentes', async () => {
      for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT_AND_IP; i += 1) {
        await attempt(i % 2 ? ' Alvo@Example.com ' : 'alvo@example.com').expect(400);
      }

      await attempt('ALVO@EXAMPLE.COM').expect(429);
    });

    it('o bloqueio de uma conta nao trava a outra', async () => {
      await fail(LOGIN_FAILURES_PER_ACCOUNT_AND_IP, 'alvo@example.com');

      await attempt('alvo@example.com').expect(429);
      await attempt('outra@example.com').expect(400);
    });

    it('login certo nao gasta tentativa', async () => {
      User.findOne.mockResolvedValue({ id: 1, email: 'dona@example.com', password: 'hashedPassword' });
      bcrypt.compare.mockResolvedValue(true);

      for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT_AND_IP + 5; i += 1) {
        await attempt('dona@example.com', { password: 'password123' }).expect(200);
      }
    });

    it('erro do servidor nao gasta tentativa', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      User.findOne.mockRejectedValue(new Error('banco fora do ar'));

      for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT_AND_IP + 2; i += 1) {
        await attempt('dona@example.com').expect(500);
      }

      // O banco voltou: a senha errada responde 400, nao 429.
      User.findOne.mockResolvedValue(null);
      await attempt('dona@example.com').expect(400);
      console.error.mockRestore();
    });

    it('funcionaria desativada continua vendo "acesso desativado", nao "muitas tentativas"', async () => {
      User.findOne.mockResolvedValue({
        id: 7, email: 'maria@estudio.com', password: 'hash', role: 'staff', accountOwnerId: 1, active: false,
      });
      bcrypt.compare.mockResolvedValue(true);

      for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT_AND_IP + 2; i += 1) {
        await attempt('maria@estudio.com', { password: 'cilios2026' }).expect(403);
      }
    });

    it(`bloqueia a rede depois de ${LOGIN_FAILURES_PER_IP} falhas em contas diferentes`, async () => {
      for (let i = 0; i < LOGIN_FAILURES_PER_IP; i += 1) {
        await attempt(`conta${i}@example.com`).expect(400);
      }

      const blocked = await attempt('mais.uma@example.com').expect(429);

      expect(blocked.body).toEqual(TOO_MANY);
      await attempt('mais.uma@example.com', { ip: '198.51.100.99' }).expect(400);
    });

    it('ignora IP forjado no comeco do X-Forwarded-For', async () => {
      for (let i = 0; i < LOGIN_FAILURES_PER_IP; i += 1) {
        await attempt(`conta${i}@example.com`, { forwardedFor: `10.0.0.${i}, 203.0.113.9` }).expect(400);
      }

      await attempt('mais.uma@example.com', { forwardedFor: '10.9.9.9, 203.0.113.9' }).expect(429);
    });

    it(`bloqueia a conta atacada de muitas redes depois de ${LOGIN_FAILURES_PER_ACCOUNT} falhas`, async () => {
      const perNetwork = LOGIN_FAILURES_PER_ACCOUNT_AND_IP - 1;
      let failures = 0;

      for (let network = 0; failures < LOGIN_FAILURES_PER_ACCOUNT; network += 1) {
        const batch = Math.min(perNetwork, LOGIN_FAILURES_PER_ACCOUNT - failures);
        await fail(batch, 'dona@example.com', { ip: `192.0.2.${network + 1}` });
        failures += batch;
      }

      await attempt('dona@example.com', { ip: '192.0.2.200' }).expect(429);
    });
  });

  describe('Métodos HTTP não suportados', () => {
    it('deve retornar 404 para GET /auth/login', async () => {
      await request(app)
        .get('/auth/login')
        .expect(404);
    });

    it('deve retornar 404 para PUT /auth/login', async () => {
      await request(app)
        .put('/auth/login')
        .expect(404);
    });

    it('deve retornar 404 para DELETE /auth/login', async () => {
      await request(app)
        .delete('/auth/login')
        .expect(404);
    });
  });

  describe('Validação de entrada', () => {
    it('deve aceitar JSON válido', async () => {
      User.findOne.mockResolvedValue(null);

      const response = await request(app)
        .post('/auth/login')
        .set('Content-Type', 'application/json')
        .send({ email: 'test@example.com', password: 'password123' })
        .expect(400);

      expect(response.body).toEqual(INVALID);
    });

    it('deve rejeitar dados não-JSON', async () => {
      const response = await request(app)
        .post('/auth/login')
        .set('Content-Type', 'text/plain')
        .send('invalid data')
        .expect(400);

      expect(response.body).toEqual(INVALID);
      expect(User.findOne).not.toHaveBeenCalled();
    });
  });
});
