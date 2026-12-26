import request from 'supertest';
import express from 'express';
import { Op } from 'sequelize';
import FinanceController from '../../src/controllers/finance.js';
import { requireOwner } from '../../src/middlewares/auth.js';
import Appointment from '../../src/models/Appointment.js';
import Client from '../../src/models/Client.js';

const OWNER = { id: 1, actorId: 1, role: 'owner' };
const STAFF = { id: 1, actorId: 7, role: 'staff' };

const buildApp = (user) => {
  const app = express();
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  app.get('/finance/monthly', requireOwner, FinanceController.getMonthlySummary);
  return app;
};

// Como o Postgres devolve com `raw: true`: DECIMAL em texto e data como Date.
const row = (values) => ({
  discountType: null,
  discountValue: null,
  depositAmount: '0.00',
  ...values,
  startAt: new Date(values.startAt),
});

// O mesmo dublê atende todos os models: a busca de clientes antigas e a unica
// com `group`.
const mockQueries = ({ rows = [], returningClientIds = [], registeredClients = 0 }) => {
  Appointment.findAll.mockImplementation((options = {}) => (
    options.group
      ? Promise.resolve(returningClientIds.map((clientId) => ({ clientId })))
      : Promise.resolve(rows)
  ));
  Client.count = jest.fn().mockResolvedValue(registeredClients);
};

describe('FinanceController.getMonthlySummary', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('soma por mes no fuso de Sao Paulo, com desconto, sem cancelados e com clientes novas', async () => {
    mockQueries({
      registeredClients: 5,
      returningClientIds: [3],
      rows: [
        // Cliente 1, nova: R$ 120 com 10% = R$ 108, sinal R$ 30.
        row({
          id: 1, clientId: 1, status: 'scheduled', startAt: '2025-12-10T13:00:00.000Z',
          price: '120.00', discountType: 'percent', discountValue: '10.00', depositAmount: '30.00',
        }),
        // 31/12 as 22h em Sao Paulo: entra em dezembro.
        row({ id: 2, clientId: 2, status: 'completed', startAt: '2026-01-01T01:00:00.000Z', price: '200.00' }),
        row({ id: 3, clientId: 1, status: 'canceled', startAt: '2026-01-15T13:00:00.000Z', price: '80.00' }),
        row({ id: 4, clientId: 1, status: 'scheduled', startAt: '2026-01-20T13:00:00.000Z', price: '50.00' }),
        // Cliente 3 ja era atendida antes do periodo: nao conta como nova.
        row({ id: 5, clientId: 3, status: 'scheduled', startAt: '2026-01-21T13:00:00.000Z', price: '70.00' }),
      ],
    });

    const response = await request(buildApp(OWNER))
      .get('/finance/monthly?from=2025-12&to=2026-01')
      .expect(200);

    expect(response.body).toEqual({
      timeZone: 'America/Sao_Paulo',
      from: '2025-12',
      to: '2026-01',
      months: [
        {
          month: '2025-12',
          revenue: 308,
          payouts: 0,
          ownerRevenue: 308,
          payoutsByProfessional: [],
          appointments: 2,
          canceled: 0,
          averageTicket: 154,
          clientsServed: 2,
          newClients: 2,
          deposits: 30,
        },
        {
          month: '2026-01',
          revenue: 120,
          payouts: 0,
          ownerRevenue: 120,
          payoutsByProfessional: [],
          appointments: 2,
          canceled: 1,
          averageTicket: 60,
          clientsServed: 2,
          newClients: 0,
          deposits: 0,
        },
      ],
      totals: { registeredClients: 5 },
    });

    const [rangeQuery] = Appointment.findAll.mock.calls[0];
    expect(rangeQuery.where.userId).toBe(1);
    expect(rangeQuery.where.startAt[Op.gte].toISOString()).toBe('2025-12-01T03:00:00.000Z');
    expect(rangeQuery.where.startAt[Op.lt].toISOString()).toBe('2026-02-01T03:00:00.000Z');
    expect(rangeQuery.raw).toBe(true);

    const [returningQuery] = Appointment.findAll.mock.calls[1];
    expect(returningQuery.where).toEqual(expect.objectContaining({ userId: 1 }));
    expect(returningQuery.where.clientId[Op.in]).toEqual([1, 2, 3]);
    expect(returningQuery.where.status[Op.ne]).toBe('canceled');
    expect(returningQuery.where.startAt[Op.lt].toISOString()).toBe('2025-12-01T03:00:00.000Z');
    expect(Client.count).toHaveBeenCalledWith({ where: { userId: 1 } });
  });

  it('cliente que so cancelou nao conta como atendida nem como nova', async () => {
    mockQueries({
      rows: [
        row({ id: 1, clientId: 9, status: 'canceled', startAt: '2026-03-10T13:00:00.000Z', price: '90.00' }),
      ],
    });

    const response = await request(buildApp(OWNER))
      .get('/finance/monthly?from=2026-03&to=2026-03')
      .expect(200);

    expect(response.body.months[0]).toEqual(expect.objectContaining({
      revenue: 0,
      appointments: 0,
      canceled: 1,
      clientsServed: 0,
      newClients: 0,
    }));
    // Sem cliente atendida, nao ha por que procurar historico.
    expect(Appointment.findAll).toHaveBeenCalledTimes(1);
  });

  it('separa os repasses das auxiliares e o que fica com a dona (api#51)', async () => {
    const payoutRows = [
      { appointmentId: 1, professionalId: 5, payoutAmount: '60.00' },
      { appointmentId: 2, professionalId: 5, payoutAmount: '40.50' },
      { appointmentId: 2, professionalId: 6, payoutAmount: '100.00' },
      // Atendimento cancelado: o repasse nao conta.
      { appointmentId: 3, professionalId: 6, payoutAmount: '80.00' },
    ];
    // Mesmo dublê para todos os models: cada busca e separada pela forma.
    Appointment.findAll.mockImplementation((options = {}) => {
      if (options.where?.professionalId) {
        return Promise.resolve(payoutRows);
      }

      if (options.attributes?.includes('name')) {
        return Promise.resolve([{ id: 5, name: 'Ana' }, { id: 6, name: 'Bia' }]);
      }

      if (options.group) {
        return Promise.resolve([]);
      }

      return Promise.resolve([
        // R$ 300 com R$ 50 de desconto: o desconto sai so da parte da dona.
        row({
          id: 1, clientId: 1, status: 'scheduled', startAt: '2026-03-10T13:00:00.000Z',
          price: '300.00', discountType: 'amount', discountValue: '50.00',
        }),
        row({ id: 2, clientId: 2, status: 'completed', startAt: '2026-03-11T13:00:00.000Z', price: '400.00' }),
        row({ id: 3, clientId: 3, status: 'canceled', startAt: '2026-03-12T13:00:00.000Z', price: '200.00' }),
      ]);
    });
    Client.count = jest.fn().mockResolvedValue(3);

    const response = await request(buildApp(OWNER))
      .get('/finance/monthly?from=2026-03&to=2026-03')
      .expect(200);

    expect(response.body.months[0]).toEqual(expect.objectContaining({
      revenue: 650,
      payouts: 200.5,
      ownerRevenue: 449.5,
      payoutsByProfessional: [
        { professionalId: 5, name: 'Ana', amount: 100.5, services: 2 },
        { professionalId: 6, name: 'Bia', amount: 100, services: 1 },
      ],
    }));

    const payoutQuery = Appointment.findAll.mock.calls
      .map(([options]) => options)
      .find((options) => options.where?.professionalId);
    expect(payoutQuery.where.appointmentId[Op.in]).toEqual([1, 2]);
  });

  it('devolve todos os meses pedidos, inclusive os vazios', async () => {
    mockQueries({ registeredClients: 2 });

    const response = await request(buildApp(OWNER))
      .get('/finance/monthly?from=2025-11&to=2026-02')
      .expect(200);

    expect(response.body.months.map((month) => month.month))
      .toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(response.body.months[0]).toEqual({
      month: '2025-11',
      revenue: 0,
      payouts: 0,
      ownerRevenue: 0,
      payoutsByProfessional: [],
      appointments: 0,
      canceled: 0,
      averageTicket: 0,
      clientsServed: 0,
      newClients: 0,
      deposits: 0,
    });
    expect(response.body.totals.registeredClients).toBe(2);
  });

  it('arredonda o ticket medio para o centavo', async () => {
    mockQueries({
      rows: [
        row({ id: 1, clientId: 1, status: 'scheduled', startAt: '2026-05-05T13:00:00.000Z', price: '100.00' }),
        row({ id: 2, clientId: 2, status: 'scheduled', startAt: '2026-05-06T13:00:00.000Z', price: '50.00' }),
        row({ id: 3, clientId: 3, status: 'scheduled', startAt: '2026-05-07T13:00:00.000Z', price: '50.00' }),
      ],
    });

    const response = await request(buildApp(OWNER))
      .get('/finance/monthly?from=2026-05&to=2026-05')
      .expect(200);

    // R$ 200 / 3 = R$ 66,666...
    expect(response.body.months[0].averageTicket).toBe(66.67);
  });

  it('aceita 36 meses', async () => {
    mockQueries({});

    const response = await request(buildApp(OWNER))
      .get('/finance/monthly?from=2024-01&to=2026-12')
      .expect(200);

    expect(response.body.months).toHaveLength(36);
  });

  it.each([
    ['sem parametros', ''],
    ['mes invalido', '?from=2026-13&to=2026-12'],
    ['formato de data completa', '?from=2026-01-01&to=2026-12-31'],
    ['inicio depois do fim', '?from=2026-05&to=2026-04'],
    ['mais de 36 meses', '?from=2024-01&to=2027-01'],
    ['ano sem sentido', '?from=0050-01&to=0050-12'],
  ])('recusa intervalo invalido (%s)', async (_label, query) => {
    mockQueries({});

    await request(buildApp(OWNER))
      .get(`/finance/monthly${query}`)
      .expect(400);

    expect(Appointment.findAll).not.toHaveBeenCalled();
  });

  it('funcionaria nao ve o financeiro', async () => {
    mockQueries({});

    await request(buildApp(STAFF))
      .get('/finance/monthly?from=2026-01&to=2026-12')
      .expect(403);

    expect(Appointment.findAll).not.toHaveBeenCalled();
  });

  it('erro no banco responde 500 sem detalhes', async () => {
    Appointment.findAll.mockRejectedValue(new Error('connection refused'));
    Client.count = jest.fn().mockResolvedValue(0);
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    const response = await request(buildApp(OWNER))
      .get('/finance/monthly?from=2026-01&to=2026-12')
      .expect(500);

    expect(response.body).toEqual({ error: 'Erro ao montar o resumo financeiro.' });
    consoleError.mockRestore();
  });
});
