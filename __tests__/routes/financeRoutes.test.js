import request from 'supertest';
import express from 'express';
import financeRoutes from '../../src/routes/financeRoutes.js';
import Appointment from '../../src/models/Appointment.js';
import Client from '../../src/models/Client.js';

const app = express();
app.use('/finance', financeRoutes);

describe('Finance Routes', () => {
  beforeEach(() => {
    Appointment.findAll.mockResolvedValue([]);
    Client.count = jest.fn().mockResolvedValue(0);
  });

  it('pede login', async () => {
    await request(app)
      .get('/finance/monthly?from=2026-01&to=2026-12')
      .expect(401);
  });

  it('devolve o resumo para a dona', async () => {
    const response = await request(app)
      .get('/finance/monthly?from=2026-01&to=2026-12')
      .set('Authorization', 'Bearer test-token')
      .expect(200);

    expect(response.body.months).toHaveLength(12);
  });
});
