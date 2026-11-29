import request from 'supertest';
import express from 'express';
import authRoutes from '../../src/routes/authRoutes.js';
import User from '../../src/models/User.js';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import {
  LOGIN_FAILURES_PER_ACCOUNT,
  LOGIN_FAILURES_PER_IP,
  resetRateLimits,
} from '../../src/middlewares/rateLimit.js';

const app = express();
app.use(express.json());
app.use('/auth', authRoutes);

const INVALID = { message: 'E-mail ou senha incorretos.' };
const TOO_MANY = { message: 'Muitas tentativas de login. Aguarde alguns minutos e tente de novo.' };

const attempt = (email, password = 'wrongpassword') => request(app)
  .post('/auth/login')
  .send({ email, password });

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

      const response = await attempt('test@example.com', 'password123').expect(200);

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

      const response = await attempt('test@example.com', 'password123').expect(500);

      expect(response.body).toEqual({ message: 'Erro no servidor.' });
      console.error.mockRestore();
    });
  });

  describe('Limite de tentativas', () => {
    beforeEach(() => {
      User.findOne.mockResolvedValue(null);
    });

    it(`bloqueia a conta depois de ${LOGIN_FAILURES_PER_ACCOUNT} falhas seguidas`, async () => {
      for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT; i += 1) {
        await attempt('alvo@example.com').expect(400);
      }

      const blocked = await attempt('alvo@example.com').expect(429);

      expect(blocked.body).toEqual(TOO_MANY);
      expect(blocked.headers).toHaveProperty('ratelimit');
      // A tentativa bloqueada nem chega ao banco.
      expect(User.findOne).toHaveBeenCalledTimes(LOGIN_FAILURES_PER_ACCOUNT);
    });

    it('conta o mesmo e-mail com caixa e espacos diferentes', async () => {
      for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT; i += 1) {
        await attempt(i % 2 ? ' Alvo@Example.com ' : 'alvo@example.com').expect(400);
      }

      await attempt('ALVO@EXAMPLE.COM').expect(429);
    });

    it('o bloqueio de uma conta nao trava a outra', async () => {
      for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT; i += 1) {
        await attempt('alvo@example.com').expect(400);
      }

      await attempt('alvo@example.com').expect(429);
      await attempt('outra@example.com').expect(400);
    });

    it('login certo nao gasta tentativa', async () => {
      User.findOne.mockResolvedValue({ id: 1, email: 'dona@example.com', password: 'hashedPassword' });
      bcrypt.compare.mockResolvedValue(true);

      for (let i = 0; i < LOGIN_FAILURES_PER_ACCOUNT + 5; i += 1) {
        await attempt('dona@example.com', 'password123').expect(200);
      }
    });

    it(`bloqueia o IP depois de ${LOGIN_FAILURES_PER_IP} falhas em contas diferentes`, async () => {
      for (let i = 0; i < LOGIN_FAILURES_PER_IP; i += 1) {
        await attempt(`conta${i}@example.com`).expect(400);
      }

      const blocked = await attempt('mais.uma@example.com').expect(429);

      expect(blocked.body).toEqual(TOO_MANY);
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
