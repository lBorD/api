import request from 'supertest';
import express from 'express';
import login from '../../src/controllers/login.js';
import User from '../../src/models/User.js';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

const app = express();
app.use(express.json());
app.post('/login', login);

const INVALID = { message: 'E-mail ou senha incorretos.' };

describe('Login Controller', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.JWT_SECRET = 'test-secret';
  });

  describe('POST /login', () => {
    it('deve fazer login com sucesso', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123'
      };

      const mockUser = {
        id: 1,
        email: 'test@example.com',
        password: 'hashedPassword'
      };

      const mockToken = 'mock-jwt-token';

      User.findOne.mockResolvedValue(mockUser);
      bcrypt.compare.mockResolvedValue(true);
      jwt.sign.mockReturnValue(mockToken);

      const response = await request(app)
        .post('/login')
        .send(loginData)
        .expect(200);

      expect(User.findOne).toHaveBeenCalledWith({ where: { email: loginData.email } });
      expect(bcrypt.compare).toHaveBeenCalledWith(loginData.password, mockUser.password);
      expect(jwt.sign).toHaveBeenCalledWith(
        { id: mockUser.id, actorId: mockUser.id, role: 'owner' },
        process.env.JWT_SECRET,
        { expiresIn: '12h' },
      );
      expect(response.body).toEqual({
        token: mockToken,
        success: true,
        user: {
          id: mockUser.id,
          name: mockUser.email,
          email: mockUser.email,
          role: 'owner',
        },
      });
    });

    it('apara espacos do e-mail antes de procurar a conta', async () => {
      User.findOne.mockResolvedValue({ id: 1, email: 'test@example.com', password: 'hashedPassword' });
      bcrypt.compare.mockResolvedValue(true);

      await request(app)
        .post('/login')
        .send({ email: ' test@example.com ', password: 'password123' })
        .expect(200);

      expect(User.findOne).toHaveBeenCalledWith({ where: { email: 'test@example.com' } });
    });

    it('deve emitir token da funcionaria apontando para a conta da dona', async () => {
      User.findOne.mockResolvedValue({
        id: 7,
        name: 'Maria',
        email: 'maria@estudio.com',
        password: 'hashedPassword',
        role: 'staff',
        accountOwnerId: 1,
        active: true,
      });
      bcrypt.compare.mockResolvedValue(true);
      jwt.sign.mockReturnValue('staff-token');

      const response = await request(app)
        .post('/login')
        .send({ email: 'maria@estudio.com', password: 'senha123' })
        .expect(200);

      expect(jwt.sign).toHaveBeenCalledWith(
        { id: 1, actorId: 7, role: 'staff' },
        process.env.JWT_SECRET,
        { expiresIn: '12h' },
      );
      expect(response.body.user).toEqual({
        id: 7,
        name: 'Maria',
        email: 'maria@estudio.com',
        role: 'staff',
      });
    });

    it('deve recusar funcionaria desativada', async () => {
      User.findOne.mockResolvedValue({
        id: 7,
        email: 'maria@estudio.com',
        password: 'hashedPassword',
        role: 'staff',
        accountOwnerId: 1,
        active: false,
      });
      bcrypt.compare.mockResolvedValue(true);

      await request(app)
        .post('/login')
        .send({ email: 'maria@estudio.com', password: 'senha123' })
        .expect(403);

      expect(jwt.sign).not.toHaveBeenCalled();
    });

    it('e-mail que nao existe recebe a mesma resposta da senha errada', async () => {
      User.findOne.mockResolvedValue(null);

      const response = await request(app)
        .post('/login')
        .send({ email: 'nonexistent@example.com', password: 'password123' })
        .expect(400);

      expect(response.body).toEqual(INVALID);
      expect(User.findOne).toHaveBeenCalledWith({ where: { email: 'nonexistent@example.com' } });
    });

    it('compara a senha mesmo sem conta, para o tempo nao revelar o e-mail', async () => {
      User.findOne.mockResolvedValue(null);

      await request(app)
        .post('/login')
        .send({ email: 'nonexistent@example.com', password: 'password123' })
        .expect(400);

      expect(bcrypt.compare).toHaveBeenCalledTimes(1);
      expect(bcrypt.compare).toHaveBeenCalledWith('password123', expect.any(String));
      expect(jwt.sign).not.toHaveBeenCalled();
    });

    it('senha errada recebe a mesma resposta do e-mail que nao existe', async () => {
      const mockUser = {
        id: 1,
        email: 'test@example.com',
        password: 'hashedPassword'
      };

      User.findOne.mockResolvedValue(mockUser);
      bcrypt.compare.mockResolvedValue(false);

      const response = await request(app)
        .post('/login')
        .send({ email: 'test@example.com', password: 'wrongpassword' })
        .expect(400);

      expect(response.body).toEqual(INVALID);
      expect(bcrypt.compare).toHaveBeenCalledWith('wrongpassword', mockUser.password);
    });

    it.each([
      ['sem corpo', undefined],
      ['e-mail vazio', { email: '  ', password: 'password123' }],
      ['senha vazia', { email: 'test@example.com', password: '' }],
      ['e-mail que nao e texto', { email: { $gt: '' }, password: 'password123' }],
      ['senha que nao e texto', { email: 'test@example.com', password: ['a'] }],
    ])('recusa %s sem consultar o banco', async (_case, body) => {
      const response = await request(app)
        .post('/login')
        .send(body)
        .expect(400);

      expect(response.body).toEqual(INVALID);
      expect(User.findOne).not.toHaveBeenCalled();
    });

    it('deve retornar 500 sem detalhes internos quando ocorrer erro', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      User.findOne.mockRejectedValue(new Error('Erro de banco de dados'));

      const response = await request(app)
        .post('/login')
        .send({ email: 'test@example.com', password: 'password123' })
        .expect(500);

      expect(response.body).toEqual({ message: 'Erro no servidor.' });
      console.error.mockRestore();
    });
  });
});
