import request from 'supertest';
import express from 'express';
import AccountController from '../../src/controllers/account.js';
import { requireOwner } from '../../src/middlewares/auth.js';
import User from '../../src/models/User.js';

const OWNER = { id: 1, actorId: 1, role: 'owner' };
// A funcionaria 7 opera a conta 1: o `id` do token e o da dona.
const STAFF = { id: 1, actorId: 7, role: 'staff' };

const buildApp = (user) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  app.get('/account/settings', AccountController.getSettings);
  app.patch('/account/settings', requireOwner, AccountController.updateSettings);
  return app;
};

const buildAccount = (settings) => {
  const account = { id: 1, settings };
  account.update = jest.fn(async (values) => Object.assign(account, values));
  return account;
};

describe('AccountController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('conta sem preferencias salvas devolve os recursos desligados e a regua e o faturado ate aqui ligados', async () => {
    User.findByPk.mockResolvedValue(buildAccount({}));

    const response = await request(buildApp(OWNER))
      .get('/account/settings')
      .expect(200);

    expect(response.body).toEqual({
      discountEnabled: false,
      flexibleDurationEnabled: false,
      durationRulerEnabled: true,
      homeServiceEnabled: false,
      monthProgressEnabled: true,
    });
  });

  it('dona escolhe ajustar a duracao so digitando', async () => {
    const account = buildAccount({ flexibleDurationEnabled: true });
    User.findByPk.mockResolvedValue(account);

    const response = await request(buildApp(OWNER))
      .patch('/account/settings')
      .send({ durationRulerEnabled: false })
      .expect(200);

    expect(account.update).toHaveBeenCalledWith({
      settings: { flexibleDurationEnabled: true, durationRulerEnabled: false },
    });
    expect(response.body).toEqual({
      discountEnabled: false,
      flexibleDurationEnabled: true,
      durationRulerEnabled: false,
      homeServiceEnabled: false,
      monthProgressEnabled: true,
    });
  });

  it('funcionaria le as preferencias da conta da dona', async () => {
    User.findByPk.mockResolvedValue(buildAccount({ discountEnabled: true }));

    const response = await request(buildApp(STAFF))
      .get('/account/settings')
      .expect(200);

    expect(User.findByPk).toHaveBeenCalledWith(1);
    expect(response.body).toEqual({
      discountEnabled: true,
      flexibleDurationEnabled: false,
      durationRulerEnabled: true,
      homeServiceEnabled: false,
      monthProgressEnabled: true,
    });
  });

  it('valor invalido salvo cai no padrao e chave desconhecida nao vaza', async () => {
    User.findByPk.mockResolvedValue(buildAccount({
      discountEnabled: 'sim',
      durationRulerEnabled: 'nao',
      legado: true,
    }));

    const response = await request(buildApp(OWNER))
      .get('/account/settings')
      .expect(200);

    expect(response.body).toEqual({
      discountEnabled: false,
      flexibleDurationEnabled: false,
      durationRulerEnabled: true,
      homeServiceEnabled: false,
      monthProgressEnabled: true,
    });
  });

  it('dona liga um recurso e as outras preferencias ficam como estavam', async () => {
    const account = buildAccount({ flexibleDurationEnabled: true, legado: 'x' });
    User.findByPk.mockResolvedValue(account);

    const response = await request(buildApp(OWNER))
      .patch('/account/settings')
      .send({ discountEnabled: true })
      .expect(200);

    expect(account.update).toHaveBeenCalledWith({
      settings: { flexibleDurationEnabled: true, legado: 'x', discountEnabled: true },
    });
    expect(response.body).toEqual({
      discountEnabled: true,
      flexibleDurationEnabled: true,
      durationRulerEnabled: true,
      homeServiceEnabled: false,
      monthProgressEnabled: true,
    });
  });

  it('dona desliga um recurso', async () => {
    const account = buildAccount({ discountEnabled: true });
    User.findByPk.mockResolvedValue(account);

    const response = await request(buildApp(OWNER))
      .patch('/account/settings')
      .send({ discountEnabled: false })
      .expect(200);

    expect(response.body.discountEnabled).toBe(false);
  });

  it('dona liga o atendimento a domicilio', async () => {
    const account = buildAccount({ discountEnabled: true });
    User.findByPk.mockResolvedValue(account);

    const response = await request(buildApp(OWNER))
      .patch('/account/settings')
      .send({ homeServiceEnabled: true })
      .expect(200);

    expect(account.update).toHaveBeenCalledWith({
      settings: { discountEnabled: true, homeServiceEnabled: true },
    });
    expect(response.body.homeServiceEnabled).toBe(true);
    expect(response.body.discountEnabled).toBe(true);
  });

  it('dona desliga o faturado ate aqui e depois liga de novo', async () => {
    const account = buildAccount({ discountEnabled: true });
    User.findByPk.mockResolvedValue(account);

    const off = await request(buildApp(OWNER))
      .patch('/account/settings')
      .send({ monthProgressEnabled: false })
      .expect(200);

    expect(account.update).toHaveBeenCalledWith({
      settings: { discountEnabled: true, monthProgressEnabled: false },
    });
    expect(off.body.monthProgressEnabled).toBe(false);
    expect(off.body.discountEnabled).toBe(true);

    const on = await request(buildApp(OWNER))
      .patch('/account/settings')
      .send({ monthProgressEnabled: true })
      .expect(200);

    expect(on.body.monthProgressEnabled).toBe(true);
  });

  it('faturado ate aqui salvo com valor invalido volta a ficar ligado', async () => {
    User.findByPk.mockResolvedValue(buildAccount({ monthProgressEnabled: 'nao' }));

    const response = await request(buildApp(OWNER))
      .get('/account/settings')
      .expect(200);

    expect(response.body.monthProgressEnabled).toBe(true);
  });

  it('funcionaria nao altera as preferencias', async () => {
    await request(buildApp(STAFF))
      .patch('/account/settings')
      .send({ discountEnabled: true })
      .expect(403);

    expect(User.findByPk).not.toHaveBeenCalled();
  });

  it.each([
    [{ foo: true }],
    [{ discountEnabled: 'sim' }],
    [{ homeServiceEnabled: 'true' }],
    [{ monthProgressEnabled: 0 }],
    [{ discountEnabled: true, foo: false }],
    [{}],
    [[true]],
  ])('recusa preferencias invalidas %j', async (body) => {
    await request(buildApp(OWNER))
      .patch('/account/settings')
      .send(body)
      .expect(400);

    expect(User.findByPk).not.toHaveBeenCalled();
  });

  it('conta inexistente devolve 404', async () => {
    User.findByPk.mockResolvedValue(null);

    await request(buildApp(OWNER))
      .get('/account/settings')
      .expect(404);
  });
});
