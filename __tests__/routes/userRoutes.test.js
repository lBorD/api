import request from 'supertest';
import express from 'express';
import userRoutes from '../../src/routes/public/userRoutes.js';
import User from '../../src/models/User.js';
import { REGISTRATIONS_PER_IP, resetRateLimits } from '../../src/middlewares/rateLimit.js';

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use('/users', userRoutes);

const KEY = 'chave-de-operador-de-teste';

const register = (index, key = KEY) => {
  const req = request(app)
    .post('/users/register')
    .set('X-Forwarded-For', '198.51.100.7');

  if (key !== null) {
    req.set('X-Registration-Key', key);
  }

  return req.send({
    username: `studio${index}`,
    email: `studio${index}@example.com`,
    password: 'cilios2026',
  });
};

describe('User Routes', () => {
  const originalKey = process.env.REGISTRATION_KEY;

  beforeEach(async () => {
    jest.clearAllMocks();
    await resetRateLimits();
    process.env.REGISTRATION_KEY = KEY;
    User.create.mockImplementation(async (values) => ({ id: 1, ...values }));
  });

  afterAll(() => {
    if (originalKey === undefined) {
      delete process.env.REGISTRATION_KEY;
    } else {
      process.env.REGISTRATION_KEY = originalKey;
    }
  });

  it('cadastra com a chave de operador', async () => {
    const response = await register(1).expect(201);

    expect(response.body).toEqual({ id: 1, username: 'studio1', email: 'studio1@example.com' });
  });

  it.each([
    ['sem a chave', null],
    ['com a chave errada', 'chute'],
  ])('fica fechado %s, como rota inexistente', async (_case, key) => {
    const response = await register(1, key).expect(404);

    expect(response.body).toEqual({ message: 'Não encontrado.' });
    expect(User.create).not.toHaveBeenCalled();
  });

  it('fica fechado para todos quando REGISTRATION_KEY nao existe', async () => {
    delete process.env.REGISTRATION_KEY;

    await register(1).expect(404);
    await register(2, '').expect(404);
    expect(User.create).not.toHaveBeenCalled();
  });

  it(`limita a ${REGISTRATIONS_PER_IP} tentativas por IP, inclusive chutes de chave`, async () => {
    for (let i = 0; i < REGISTRATIONS_PER_IP - 1; i += 1) {
      await register(i, 'chute').expect(404);
    }
    await register(REGISTRATIONS_PER_IP - 1).expect(201);

    const blocked = await register(REGISTRATIONS_PER_IP).expect(429);

    expect(blocked.body).toEqual({
      message: 'Muitos cadastros feitos desta rede. Tente de novo mais tarde.',
    });
    expect(User.create).toHaveBeenCalledTimes(1);
  });

  it('nao expoe mais GET /users/profile/:id', async () => {
    await request(app)
      .get('/users/profile/1')
      .expect(404);
  });
});
