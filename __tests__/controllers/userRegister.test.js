import request from 'supertest';
import express from 'express';
import UserController from '../../src/controllers/userRegister.js';
import User from '../../src/models/User.js';

const app = express();
app.use(express.json());
app.post('/register', UserController.registerUser);

const validUser = {
  username: 'studio.maria',
  email: 'maria@estudio.com',
  password: 'cilios2026',
};

const sequelizeError = (name) => Object.assign(new Error(`detalhe interno do banco (${name})`), { name });

describe('UserController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('registerUser', () => {
    it('cria a conta e devolve so id, usuario e e-mail, nunca o hash', async () => {
      User.create.mockResolvedValue({
        id: 1,
        ...validUser,
        password: '$2b$10$hashQueNaoPodeVazar',
        role: 'owner',
        createdAt: '2026-11-29T12:00:00.000Z',
      });

      const response = await request(app)
        .post('/register')
        .send(validUser)
        .expect(201);

      expect(response.body).toEqual({
        id: 1,
        username: 'studio.maria',
        email: 'maria@estudio.com',
      });
      expect(JSON.stringify(response.body)).not.toContain('hash');
    });

    it('apara espacos e grava so usuario, e-mail e senha', async () => {
      User.create.mockResolvedValue({ id: 1, ...validUser });

      await request(app)
        .post('/register')
        .send({
          username: '  studio.maria ',
          email: ' maria@estudio.com ',
          password: 'cilios2026',
          role: 'staff',
          accountOwnerId: 99,
          active: false,
        })
        .expect(201);

      expect(User.create).toHaveBeenCalledWith({
        username: 'studio.maria',
        email: 'maria@estudio.com',
        password: 'cilios2026',
      });
    });

    it.each([
      ['sem usuario', { ...validUser, username: '' }, 'O nome de usuário deve ter entre 3 e 50 caracteres.'],
      ['usuario curto', { ...validUser, username: 'ab' }, 'O nome de usuário deve ter entre 3 e 50 caracteres.'],
      ['usuario longo', { ...validUser, username: 'a'.repeat(51) }, 'O nome de usuário deve ter entre 3 e 50 caracteres.'],
      ['e-mail invalido', { ...validUser, email: 'maria-estudio.com' }, 'E-mail inválido.'],
      ['e-mail que nao e texto', { ...validUser, email: { $gt: '' } }, 'E-mail inválido.'],
      ['senha curta', { ...validUser, password: 'curta12' }, 'A senha deve ter ao menos 8 caracteres.'],
      ['senha ausente', { username: 'studio.maria', email: 'maria@estudio.com' }, 'A senha deve ter ao menos 8 caracteres.'],
      ['senha comum', { ...validUser, password: 'Senha123' }, 'Essa senha é muito fácil de adivinhar. Escolha outra.'],
      ['senha acima de 72 bytes', { ...validUser, password: 'ç'.repeat(37) }, 'A senha deve ter no máximo 72 caracteres (letras com acento contam como 2).'],
    ])('recusa %s com 400 sem tocar no banco', async (_case, body, message) => {
      const response = await request(app)
        .post('/register')
        .send(body)
        .expect(400);

      expect(response.body).toEqual({ message });
      expect(User.create).not.toHaveBeenCalled();
    });

    it('responde 409 quando e-mail ou usuario ja existem', async () => {
      User.create.mockRejectedValue(sequelizeError('SequelizeUniqueConstraintError'));

      const response = await request(app)
        .post('/register')
        .send(validUser)
        .expect(409);

      expect(response.body).toEqual({
        message: 'Já existe uma conta com esse e-mail ou nome de usuário.',
      });
    });

    it('responde 400 quando o banco recusa os dados', async () => {
      User.create.mockRejectedValue(sequelizeError('SequelizeValidationError'));

      const response = await request(app)
        .post('/register')
        .send(validUser)
        .expect(400);

      expect(response.body).toEqual({ message: 'Dados de cadastro inválidos.' });
    });

    it('nao devolve detalhe interno quando o banco falha', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      User.create.mockRejectedValue(new Error('connection terminated: senha do banco'));

      const response = await request(app)
        .post('/register')
        .send(validUser)
        .expect(500);

      expect(response.body).toEqual({ message: 'Não foi possível concluir o cadastro.' });
      expect(JSON.stringify(response.body)).not.toContain('connection');
      console.error.mockRestore();
    });
  });
});
