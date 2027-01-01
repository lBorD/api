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
      whatsappConfirmationEnabled: false,
      whatsappConfirmationTemplate: '',
      whatsappConfirmationTemplates: [],
      financeDisplay: {
        comparePreviousYear: true,
        monthlyChart: true,
        yearAccumulated: true,
        dayByDay: true,
        monthProgressSignals: true,
        monthProgressNetUpcoming: false,
        summaryNet: false,
        clientData: false,
        hideValues: false,
      },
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
      whatsappConfirmationEnabled: false,
      whatsappConfirmationTemplate: '',
      whatsappConfirmationTemplates: [],
      financeDisplay: {
        comparePreviousYear: true,
        monthlyChart: true,
        yearAccumulated: true,
        dayByDay: true,
        monthProgressSignals: true,
        monthProgressNetUpcoming: false,
        summaryNet: false,
        clientData: false,
        hideValues: false,
      },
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
      whatsappConfirmationEnabled: false,
      whatsappConfirmationTemplate: '',
      whatsappConfirmationTemplates: [],
      financeDisplay: {
        comparePreviousYear: true,
        monthlyChart: true,
        yearAccumulated: true,
        dayByDay: true,
        monthProgressSignals: true,
        monthProgressNetUpcoming: false,
        summaryNet: false,
        clientData: false,
        hideValues: false,
      },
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
      whatsappConfirmationEnabled: false,
      whatsappConfirmationTemplate: '',
      whatsappConfirmationTemplates: [],
      financeDisplay: {
        comparePreviousYear: true,
        monthlyChart: true,
        yearAccumulated: true,
        dayByDay: true,
        monthProgressSignals: true,
        monthProgressNetUpcoming: false,
        summaryNet: false,
        clientData: false,
        hideValues: false,
      },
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
      whatsappConfirmationEnabled: false,
      whatsappConfirmationTemplate: '',
      whatsappConfirmationTemplates: [],
      financeDisplay: {
        comparePreviousYear: true,
        monthlyChart: true,
        yearAccumulated: true,
        dayByDay: true,
        monthProgressSignals: true,
        monthProgressNetUpcoming: false,
        summaryNet: false,
        clientData: false,
        hideValues: false,
      },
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

  describe('confirmacao pelo WhatsApp (api#85)', () => {
    it('dona liga a confirmacao e salva a mensagem sem os espacos das pontas', async () => {
      const account = buildAccount({ discountEnabled: true });
      User.findByPk.mockResolvedValue(account);

      const response = await request(buildApp(OWNER))
        .patch('/account/settings')
        .send({
          whatsappConfirmationEnabled: true,
          whatsappConfirmationTemplate: '  Oi, [Nome]! Confirma [Dia], às [Horário]?  ',
        })
        .expect(200);

      expect(account.update).toHaveBeenCalledWith({
        settings: {
          discountEnabled: true,
          whatsappConfirmationEnabled: true,
          whatsappConfirmationTemplate: 'Oi, [Nome]! Confirma [Dia], às [Horário]?',
        },
      });
      expect(response.body.whatsappConfirmationEnabled).toBe(true);
      expect(response.body.whatsappConfirmationTemplate).toBe('Oi, [Nome]! Confirma [Dia], às [Horário]?');
      expect(response.body.discountEnabled).toBe(true);
    });

    it('mensagem vazia volta ao texto padrao do app', async () => {
      const account = buildAccount({ whatsappConfirmationTemplate: 'Texto antigo' });
      User.findByPk.mockResolvedValue(account);

      const response = await request(buildApp(OWNER))
        .patch('/account/settings')
        .send({ whatsappConfirmationTemplate: '   ' })
        .expect(200);

      expect(account.update).toHaveBeenCalledWith({
        settings: { whatsappConfirmationTemplate: '' },
      });
      expect(response.body.whatsappConfirmationTemplate).toBe('');
    });

    it('aceita mensagem com 1000 caracteres e quebra de linha', async () => {
      const template = `Oi, [Nome]!\n${'a'.repeat(988)}`;
      expect(template).toHaveLength(1000);
      User.findByPk.mockResolvedValue(buildAccount({}));

      const response = await request(buildApp(OWNER))
        .patch('/account/settings')
        .send({ whatsappConfirmationTemplate: template })
        .expect(200);

      expect(response.body.whatsappConfirmationTemplate).toBe(template);
    });

    it('funcionaria le a mensagem que a dona salvou', async () => {
      User.findByPk.mockResolvedValue(buildAccount({
        whatsappConfirmationEnabled: true,
        whatsappConfirmationTemplate: 'Oi, [Nome]!',
      }));

      const response = await request(buildApp(STAFF))
        .get('/account/settings')
        .expect(200);

      expect(response.body.whatsappConfirmationEnabled).toBe(true);
      expect(response.body.whatsappConfirmationTemplate).toBe('Oi, [Nome]!');
    });

    it('mensagem salva que nao e texto cai no padrao', async () => {
      User.findByPk.mockResolvedValue(buildAccount({
        whatsappConfirmationEnabled: 'sim',
        whatsappConfirmationTemplate: 42,
      }));

      const response = await request(buildApp(OWNER))
        .get('/account/settings')
        .expect(200);

      expect(response.body.whatsappConfirmationEnabled).toBe(false);
      expect(response.body.whatsappConfirmationTemplate).toBe('');
    });

    it.each([
      [{ whatsappConfirmationEnabled: 'true' }],
      [{ whatsappConfirmationTemplate: 42 }],
      [{ whatsappConfirmationTemplate: null }],
      [{ whatsappConfirmationTemplate: true }],
      [{ whatsappConfirmationTemplate: 'a'.repeat(1001) }],
      [{ whatsappConfirmationEnabled: true, whatsappConfirmationTemplate: ['Oi'] }],
    ])('recusa %j', async (body) => {
      await request(buildApp(OWNER))
        .patch('/account/settings')
        .send(body)
        .expect(400);

      expect(User.findByPk).not.toHaveBeenCalled();
    });

    describe('varias mensagens', () => {
      const studio = { id: 'padrao', name: 'Studio', text: 'Oi, [Nome]! Te espero [Dia], às [Horário].', use: 'default' };
      const home = { id: 'domicilio', name: 'Domicílio', text: 'Oi, [Nome]! Chego [Dia], às [Horário].', use: 'home' };
      const lash = { id: 'lash-1', name: 'Lash', text: 'Venha sem rímel, [Nome].', use: null };

      it('dona salva a lista, com trim e so os campos conhecidos', async () => {
        const account = buildAccount({ discountEnabled: true });
        User.findByPk.mockResolvedValue(account);

        const response = await request(buildApp(OWNER))
          .patch('/account/settings')
          .send({
            whatsappConfirmationTemplates: [
              { ...studio, name: '  Studio  ', text: `  ${studio.text}  `, extra: 'x' },
              home,
              { id: lash.id, name: lash.name, text: lash.text },
            ],
          })
          .expect(200);

        expect(account.update).toHaveBeenCalledWith({
          settings: { discountEnabled: true, whatsappConfirmationTemplates: [studio, home, lash] },
        });
        expect(response.body.whatsappConfirmationTemplates).toEqual([studio, home, lash]);
      });

      it('lista vazia volta as mensagens padrao do app', async () => {
        const account = buildAccount({ whatsappConfirmationTemplates: [studio] });
        User.findByPk.mockResolvedValue(account);

        const response = await request(buildApp(OWNER))
          .patch('/account/settings')
          .send({ whatsappConfirmationTemplates: [] })
          .expect(200);

        expect(response.body.whatsappConfirmationTemplates).toEqual([]);
      });

      it('lista salva invalida sai vazia, sem vazar', async () => {
        User.findByPk.mockResolvedValue(buildAccount({
          whatsappConfirmationTemplates: [{ id: 'x', name: 'Sem padrao', text: 'Oi', use: null }],
        }));

        const response = await request(buildApp(OWNER))
          .get('/account/settings')
          .expect(200);

        expect(response.body.whatsappConfirmationTemplates).toEqual([]);
      });

      it('funcionaria le a lista da dona', async () => {
        User.findByPk.mockResolvedValue(buildAccount({ whatsappConfirmationTemplates: [studio, home] }));

        const response = await request(buildApp(STAFF))
          .get('/account/settings')
          .expect(200);

        expect(response.body.whatsappConfirmationTemplates).toEqual([studio, home]);
      });

      it.each([
        ['nao e lista', 'texto'],
        ['mais de 5', [studio, home, lash, { ...lash, id: 'a' }, { ...lash, id: 'b' }, { ...lash, id: 'c' }]],
        ['item que nao e objeto', [studio, 'oi']],
        ['id invalido', [{ ...studio, id: 'Com Espaco' }]],
        ['nome vazio', [{ ...studio, name: '   ' }]],
        ['nome longo', [{ ...studio, name: 'a'.repeat(41) }]],
        ['texto vazio', [{ ...studio, text: ' ' }]],
        ['texto longo', [{ ...studio, text: 'a'.repeat(1001) }]],
        ['uso desconhecido', [{ ...studio, use: 'vip' }]],
        ['id repetido', [studio, { ...home, id: 'padrao' }]],
        ['sem padrao', [home]],
        ['duas padrao', [studio, { ...lash, use: 'default' }]],
        ['dois de domicilio', [studio, home, { ...lash, use: 'home' }]],
      ])('recusa lista com %s', async (_label, list) => {
        await request(buildApp(OWNER))
          .patch('/account/settings')
          .send({ whatsappConfirmationTemplates: list })
          .expect(400);

        expect(User.findByPk).not.toHaveBeenCalled();
      });
    });

    it('funcionaria nao altera a mensagem', async () => {
      await request(buildApp(STAFF))
        .patch('/account/settings')
        .send({ whatsappConfirmationTemplate: 'Oi' })
        .expect(403);

      expect(User.findByPk).not.toHaveBeenCalled();
    });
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

  describe('financeDisplay', () => {
    const defaults = {
      comparePreviousYear: true,
      monthlyChart: true,
      yearAccumulated: true,
      dayByDay: true,
      monthProgressSignals: true,
      monthProgressNetUpcoming: false,
      summaryNet: false,
      clientData: false,
      hideValues: false,
    };

    it('GET devolve todos os padroes', async () => {
      User.findByPk.mockResolvedValue(buildAccount({}));
      const response = await request(buildApp(OWNER)).get('/account/settings').expect(200);
      expect(response.body.financeDisplay).toEqual(defaults);
    });

    it('PATCH parcial mescla com o que ja estava salvo', async () => {
      const account = buildAccount({ financeDisplay: { monthlyChart: false, clientData: true, extra: true } });
      User.findByPk.mockResolvedValue(account);
      const response = await request(buildApp(OWNER))
        .patch('/account/settings').send({ financeDisplay: { hideValues: true } }).expect(200);
      expect(account.update).toHaveBeenCalledWith({ settings: {
        financeDisplay: { ...defaults, monthlyChart: false, clientData: true, hideValues: true },
      } });
      expect(response.body.financeDisplay).toEqual({ ...defaults, monthlyChart: false, clientData: true, hideValues: true });
    });

    it.each([
      [{ unknown: true }],
      [{ monthlyChart: 'sim' }],
      [{}],
      ['texto'],
      [null],
    ])('recusa financeDisplay invalido %j', async (financeDisplay) => {
      await request(buildApp(OWNER)).patch('/account/settings').send({ financeDisplay }).expect(400);
      expect(User.findByPk).not.toHaveBeenCalled();
    });

    it('subchaves salvas invalidas caem no padrao e desconhecidas nao vazam', async () => {
      User.findByPk.mockResolvedValue(buildAccount({ financeDisplay: {
        monthlyChart: 'sim', clientData: true, legado: true,
      } }));
      const response = await request(buildApp(OWNER)).get('/account/settings').expect(200);
      expect(response.body.financeDisplay).toEqual({ ...defaults, clientData: true });
    });
  });

  it('conta inexistente devolve 404', async () => {
    User.findByPk.mockResolvedValue(null);

    await request(buildApp(OWNER))
      .get('/account/settings')
      .expect(404);
  });
});
