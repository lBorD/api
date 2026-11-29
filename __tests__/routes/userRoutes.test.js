import request from 'supertest';
import express from 'express';
import userRoutes from '../../src/routes/public/userRoutes.js';
import User from '../../src/models/User.js';
import { REGISTRATIONS_PER_IP, resetRateLimits } from '../../src/middlewares/rateLimit.js';

const app = express();
app.use(express.json());
app.use('/users', userRoutes);

const register = (index) => request(app)
  .post('/users/register')
  .send({
    username: `studio${index}`,
    email: `studio${index}@example.com`,
    password: 'cilios2026',
  });

describe('User Routes', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await resetRateLimits();
    User.create.mockImplementation(async (values) => ({ id: 1, ...values }));
  });

  it('cadastra pela rota publica', async () => {
    const response = await register(1).expect(201);

    expect(response.body).toEqual({ id: 1, username: 'studio1', email: 'studio1@example.com' });
  });

  it(`limita a ${REGISTRATIONS_PER_IP} cadastros por IP na janela`, async () => {
    for (let i = 0; i < REGISTRATIONS_PER_IP; i += 1) {
      await register(i).expect(201);
    }

    const blocked = await register(REGISTRATIONS_PER_IP).expect(429);

    expect(blocked.body).toEqual({
      message: 'Muitos cadastros feitos desta rede. Tente de novo mais tarde.',
    });
    expect(User.create).toHaveBeenCalledTimes(REGISTRATIONS_PER_IP);
  });

  it('nao expoe mais GET /users/profile/:id', async () => {
    await request(app)
      .get('/users/profile/1')
      .expect(404);
  });
});
