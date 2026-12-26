import request from 'supertest';
import express from 'express';
import { Op } from 'sequelize';
import AppointmentController from '../../src/controllers/appointment.js';
import Appointment from '../../src/models/Appointment.js';
import AppointmentService from '../../src/models/AppointmentService.js';
import CalendarConnection from '../../src/models/CalendarConnection.js';
import Client from '../../src/models/Client.js';
import Service from '../../src/models/Service.js';
import { encryptToken } from '../../src/services/googleTokenCrypto.js';

// Token antigo da dona, so com `{ id }`. Os testes de autoria trocam pela funcionaria.
const ownerUser = { id: 1 };
const staffUser = { id: 1, actorId: 7, role: 'staff' };
let currentUser = ownerUser;

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.user = currentUser;
  next();
});

app.get('/appointments', AppointmentController.listAppointments);
app.post('/appointments', AppointmentController.createAppointment);
app.patch('/appointments/:id', AppointmentController.updateAppointment);
app.patch('/appointments/:id/status', AppointmentController.updateAppointmentStatus);
app.patch('/appointments/:id/archive', AppointmentController.archiveAppointment);
app.patch('/appointments/:id/confirmation', AppointmentController.updateAppointmentConfirmation);

const service = {
  id: 2,
  name: 'Maquiagem',
  price: 200,
  estimatedTime: 60,
};

const buildLoadedAppointment = (depositAmount, googleSyncStatus = 'disabled') => ({
  id: 10,
  startAt: new Date('2026-06-01T14:00:00.000Z'),
  endAt: new Date('2026-06-01T15:00:00.000Z'),
  clientId: 1,
  serviceId: service.id,
  price: service.price,
  depositAmount,
  status: 'scheduled',
  archivedAt: null,
  notes: '',
  googleSyncStatus,
  googleEventId: null,
  googleCalendarId: null,
  lastSyncedAt: null,
  syncError: null,
  client: { id: 1, name: 'Ana', lastName: 'Silva' },
  services: [{
    id: 1,
    serviceId: service.id,
    serviceName: service.name,
    price: service.price,
    estimatedTime: service.estimatedTime,
    sortOrder: 0,
  }],
});

const configureFindOneMocks = (loadedAppointment) => {
  // The Sequelize test double can return the same model object for all models.
  if (Client.findOne === Appointment.findOne) {
    Appointment.findOne.mockImplementation((options = {}) => {
      if (options.include) {
        return Promise.resolve(loadedAppointment);
      }

      if (options.where?.startAt && options.where?.endAt) {
        return Promise.resolve(null);
      }

      return Promise.resolve({ id: 1, userId: 1 });
    });
    return;
  }

  Client.findOne.mockImplementation(() => Promise.resolve({ id: 1, userId: 1 }));
  Appointment.findOne.mockImplementation((options = {}) => {
    if (options.include) {
      return Promise.resolve(loadedAppointment);
    }

    return Promise.resolve(null);
  });
};

// O agendamento guardado com o preco da epoca, que e o que a edicao deve preservar.
const snapshotOfService = {
  serviceId: service.id,
  serviceName: service.name,
  price: 200,
  estimatedTime: 60,
  sortOrder: 0,
};

// O mesmo servico depois do reajuste anual.
const readjustedService = { ...service, price: 260, estimatedTime: 90 };

// O mesmo dublê de model pode atender Service e AppointmentService, entao o
// findAll tem de ser discriminado pela forma da query, nao pelo model: so a
// busca de snapshot filtra por appointmentId.
const configureFindAllMocks = ({ snapshotRows, catalogServices }) => {
  const findAll = (options = {}) => (
    options.where?.appointmentId !== undefined
      ? Promise.resolve(snapshotRows)
      : Promise.resolve(catalogServices)
  );

  Service.findAll.mockImplementation(findAll);
  AppointmentService.findAll.mockImplementation(findAll);
};

const configureUpdateMocks = ({ snapshotRows, catalogServices, stored = {} }) => {
  const loadedAppointment = buildLoadedAppointment(0);
  const appointment = {
    ...loadedAppointment,
    ...stored,
    update: jest.fn().mockResolvedValue({}),
  };

  Client.findOne.mockResolvedValue({ id: 1, userId: 1 });
  Appointment.findOne.mockImplementation((options = {}) => {
    if (options.include) {
      return Promise.resolve(loadedAppointment);
    }

    if (options.where?.startAt && options.where?.endAt) {
      return Promise.resolve(null);
    }

    return Promise.resolve(appointment);
  });
  AppointmentService.destroy.mockResolvedValue(1);
  configureFindAllMocks({ snapshotRows, catalogServices });

  return appointment;
};

describe('AppointmentController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    currentUser = ownerUser;
    configureFindAllMocks({ snapshotRows: [], catalogServices: [service] });
    AppointmentService.bulkCreate.mockImplementation(() => Promise.resolve([]));
    CalendarConnection.findOne.mockResolvedValue(null);
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'google-client-id';
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = '12345678901234567890123456789012';
    global.fetch = jest.fn();
  });

  it('usa 30% do valor total como sinal padrão ao criar agendamento', async () => {
    configureFindOneMocks(buildLoadedAppointment(60));
    Appointment.create.mockResolvedValue({ id: 10 });

    const response = await request(app)
      .post('/appointments')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-06-01T14:00:00.000Z',
      })
      .expect(201);

    expect(Appointment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 200,
        depositAmount: 60,
      }),
      expect.any(Object),
    );
    expect(response.body.depositAmount).toBe(60);
  });

  it('respeita sinal informado explicitamente ao criar agendamento', async () => {
    configureFindOneMocks(buildLoadedAppointment(0));
    Appointment.create.mockResolvedValue({ id: 10 });

    const response = await request(app)
      .post('/appointments')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-06-01T14:00:00.000Z',
        depositAmount: 0,
      })
      .expect(201);

    expect(Appointment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 200,
        depositAmount: 0,
      }),
      expect.any(Object),
    );
    expect(response.body.depositAmount).toBe(0);
  });

  it('bloqueia conflito de horario sem confirmacao explicita', async () => {
    Client.findOne.mockResolvedValue({ id: 1, userId: 1 });
    Appointment.findOne.mockResolvedValue({ id: 99, userId: 1 });

    await request(app)
      .post('/appointments')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-06-01T14:00:00.000Z',
      })
      .expect(409);

    expect(Appointment.create).not.toHaveBeenCalled();
  });

  it('permite criar agendamento em conflito quando confirmado', async () => {
    const loadedAppointment = buildLoadedAppointment(0);
    Client.findOne.mockResolvedValue({ id: 1, userId: 1 });
    Appointment.findOne.mockImplementation((options = {}) => (
      Promise.resolve(options.include ? loadedAppointment : { id: 99, userId: 1 })
    ));
    Appointment.create.mockResolvedValue({ id: 10 });

    await request(app)
      .post('/appointments')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-06-01T14:00:00.000Z',
        depositAmount: 0,
        allowConflict: true,
      })
      .expect(201);

    expect(Appointment.create).toHaveBeenCalled();
  });

  it('bloqueia conflito ao editar sem confirmacao explicita', async () => {
    const appointment = {
      ...buildLoadedAppointment(0),
      update: jest.fn(),
    };
    Client.findOne.mockResolvedValue({ id: 1, userId: 1 });
    Appointment.findOne.mockImplementation((options = {}) => {
      if (options.where?.startAt && options.where?.endAt) {
        return Promise.resolve({ id: 99, userId: 1 });
      }

      return Promise.resolve(appointment);
    });

    await request(app)
      .patch('/appointments/10')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-06-01T14:30:00.000Z',
      })
      .expect(409);

    expect(appointment.update).not.toHaveBeenCalled();
  });

  it('permite editar agendamento em conflito quando confirmado', async () => {
    const loadedAppointment = buildLoadedAppointment(0);
    const appointment = {
      ...loadedAppointment,
      update: jest.fn().mockResolvedValue({}),
    };
    Client.findOne.mockResolvedValue({ id: 1, userId: 1 });
    Appointment.findOne.mockImplementation((options = {}) => {
      if (options.include) {
        return Promise.resolve(loadedAppointment);
      }

      if (options.where?.startAt && options.where?.endAt) {
        return Promise.resolve({ id: 99, userId: 1 });
      }

      return Promise.resolve(appointment);
    });
    AppointmentService.destroy.mockResolvedValue(1);

    await request(app)
      .patch('/appointments/10')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-06-01T14:30:00.000Z',
        allowConflict: true,
      })
      .expect(200);

    expect(appointment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        startAt: new Date('2026-06-01T14:30:00.000Z'),
      }),
      expect.any(Object),
    );
  });

  it('preserva preco e duracao congelados ao editar agendamento depois do reajuste', async () => {
    const appointment = configureUpdateMocks({
      snapshotRows: [snapshotOfService],
      catalogServices: [readjustedService],
    });

    await request(app)
      .patch('/appointments/10')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-11-03T14:00:00.000Z',
      })
      .expect(200);

    expect(appointment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 200,
        endAt: new Date('2026-11-03T15:00:00.000Z'),
      }),
      expect.any(Object),
    );
    expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
      [expect.objectContaining({ price: 200, estimatedTime: 60 })],
      expect.any(Object),
    );
    // O catalogo nao chega a ser consultado: o snapshot cobre todos os ids
    // enviados. Como o dublê e compartilhado entre os models, a checagem olha a
    // forma da query - so a busca de catalogo filtra por id.
    const catalogQueries = Service.findAll.mock.calls
      .filter(([options = {}]) => options.where?.id !== undefined);
    expect(catalogQueries).toHaveLength(0);
  });

  it('adota preco e duracao de hoje quando a usuaria pede o reajuste', async () => {
    const appointment = configureUpdateMocks({
      snapshotRows: [snapshotOfService],
      catalogServices: [readjustedService],
    });

    await request(app)
      .patch('/appointments/10')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-11-03T14:00:00.000Z',
        refreshPrices: true,
      })
      .expect(200);

    expect(appointment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 260,
        endAt: new Date('2026-11-03T15:30:00.000Z'),
      }),
      expect.any(Object),
    );
    expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
      [expect.objectContaining({ price: 260, estimatedTime: 90 })],
      expect.any(Object),
    );
  });

  it('cai no snapshot quando o servico do agendamento saiu do catalogo', async () => {
    const appointment = configureUpdateMocks({
      snapshotRows: [snapshotOfService],
      catalogServices: [],
    });

    await request(app)
      .patch('/appointments/10')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-11-03T14:00:00.000Z',
        refreshPrices: true,
      })
      .expect(200);

    expect(appointment.update).toHaveBeenCalledWith(
      expect.objectContaining({ price: 200 }),
      expect.any(Object),
    );
  });

  it('recusa servico novo que nao esta ativo no catalogo', async () => {
    const appointment = configureUpdateMocks({
      snapshotRows: [snapshotOfService],
      catalogServices: [],
    });

    await request(app)
      .patch('/appointments/10')
      .send({
        clientId: 1,
        serviceIds: [service.id, 99],
        startAt: '2026-11-03T14:00:00.000Z',
      })
      .expect(404);

    expect(appointment.update).not.toHaveBeenCalled();
  });

  it('mantem criacao local quando Google Calendar falha depois do salvamento', async () => {
    const connection = {
      userId: 1,
      provider: 'google',
      enabled: true,
      calendarId: 'primary',
      accessTokenEncrypted: encryptToken('access-token'),
      refreshTokenEncrypted: encryptToken('refresh-token'),
      accessTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
      update: jest.fn().mockResolvedValue({}),
    };
    CalendarConnection.findOne.mockResolvedValue(connection);
    configureFindOneMocks(buildLoadedAppointment(60, 'pending'));
    Appointment.create.mockResolvedValue({ id: 10 });
    global.fetch.mockResolvedValueOnce({
      ok: false,
      text: async () => JSON.stringify({ error: { message: 'Google indisponivel' } }),
    });

    const response = await request(app)
      .post('/appointments')
      .send({
        clientId: 1,
        serviceIds: [service.id],
        startAt: '2026-06-01T14:00:00.000Z',
      })
      .expect(201);

    expect(response.body.googleSyncStatus).toBe('pending');

    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(Appointment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        googleSyncStatus: 'failed',
        syncError: expect.any(String),
      }),
      expect.objectContaining({ where: { id: 10 } }),
    );
  });

  it('oculta agendamentos arquivados das listagens normais', async () => {
    Appointment.findAll.mockResolvedValue([]);

    await request(app)
      .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
      .expect(200);

    expect(Appointment.findAll).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 1,
        archivedAt: null,
      }),
    }));
  });

  it('permite consulta autorizada com arquivados para historico', async () => {
    Appointment.findAll.mockResolvedValue([]);

    await request(app)
      .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z&includeArchived=true')
      .expect(200);

    const [{ where }] = Appointment.findAll.mock.calls.at(-1);
    expect(where).toEqual(expect.objectContaining({ userId: 1 }));
    expect(where).not.toHaveProperty('archivedAt');
  });

  it('arquiva somente atendimento cancelado sem disparar sincronizacao Google', async () => {
    const canceledAppointment = {
      ...buildLoadedAppointment(0),
      status: 'canceled',
      archivedAt: null,
    };
    canceledAppointment.update = jest.fn(async (values) => Object.assign(canceledAppointment, values));
    Appointment.findOne.mockResolvedValue(canceledAppointment);

    const response = await request(app)
      .patch('/appointments/10/archive')
      .expect(200);

    expect(canceledAppointment.update).toHaveBeenCalledWith({
      archivedAt: expect.any(Date),
      updatedByUserId: 1,
    });
    expect(response.body).toEqual(expect.objectContaining({
      id: 10,
      status: 'canceled',
      archivedAt: expect.any(String),
    }));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejeita arquivamento de atendimento que nao esta cancelado', async () => {
    const scheduledAppointment = {
      ...buildLoadedAppointment(0),
      update: jest.fn(),
    };
    Appointment.findOne.mockResolvedValue(scheduledAppointment);

    await request(app)
      .patch('/appointments/10/archive')
      .expect(409);

    expect(scheduledAppointment.update).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  describe('quem agendou', () => {
    it('grava a funcionaria como autora, mas o agendamento continua na conta da dona', async () => {
      currentUser = staffUser;
      configureFindOneMocks({
        ...buildLoadedAppointment(0),
        createdBy: { id: 7, name: 'Maria', username: 'maria@estudio.com' },
      });
      Appointment.create.mockResolvedValue({ id: 10 });

      const response = await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          serviceIds: [service.id],
          startAt: '2026-06-01T14:00:00.000Z',
        })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 1, createdByUserId: 7 }),
        expect.any(Object),
      );
      expect(response.body.createdBy).toEqual({ id: 7, name: 'Maria' });
      expect(response.body.updatedBy).toBeNull();
    });

    it('grava a dona como autora quando o token e antigo, so com id', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));
      Appointment.create.mockResolvedValue({ id: 10 });

      await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          serviceIds: [service.id],
          startAt: '2026-06-01T14:00:00.000Z',
        })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ createdByUserId: 1 }),
        expect.any(Object),
      );
    });

    it('registra quem alterou na edicao sem mexer em quem criou', async () => {
      currentUser = staffUser;
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [service],
      });

      await request(app)
        .patch('/appointments/10')
        .send({ notes: 'Chega 10 min antes' })
        .expect(200);

      const [values] = appointment.update.mock.calls[0];
      expect(values.updatedByUserId).toBe(7);
      expect(values).not.toHaveProperty('createdByUserId');
    });

    it('registra quem alterou ao mudar o status', async () => {
      currentUser = staffUser;
      const appointment = {
        ...buildLoadedAppointment(0),
        update: jest.fn().mockResolvedValue({}),
      };
      Appointment.findOne.mockResolvedValue(appointment);

      await request(app)
        .patch('/appointments/10/status')
        .send({ status: 'completed' })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'completed', updatedByUserId: 7 }),
      );
    });

    it('devolve autores nulos para agendamentos anteriores ao registro', async () => {
      Appointment.findAll.mockResolvedValue([buildLoadedAppointment(0)]);

      const response = await request(app)
        .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
        .expect(200);

      expect(response.body[0].createdBy).toBeNull();
      expect(response.body[0].updatedBy).toBeNull();
    });
  });

  describe('duracao ajustada no atendimento', () => {
    const createPayload = {
      clientId: 1,
      serviceIds: [service.id],
      startAt: '2026-06-01T14:00:00.000Z',
    };

    // A busca de conflito e a unica que filtra por startAt e endAt ao mesmo tempo.
    const findConflictQuery = () => Appointment.findOne.mock.calls
      .map(([options = {}]) => options.where)
      .find((where) => where?.startAt && where?.endAt);

    it('mantem a soma dos servicos quando a duracao nao e informada', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));
      Appointment.create.mockResolvedValue({ id: 10 });

      await request(app).post('/appointments').send(createPayload).expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          endAt: new Date('2026-06-01T15:00:00.000Z'),
          durationMinutes: null,
        }),
        expect.any(Object),
      );
    });

    it('encurta o atendimento sem mexer no preco', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));
      Appointment.create.mockResolvedValue({ id: 10 });

      await request(app)
        .post('/appointments')
        .send({ ...createPayload, durationMinutes: 30 })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          endAt: new Date('2026-06-01T14:30:00.000Z'),
          durationMinutes: 30,
          price: 200,
          depositAmount: 60,
        }),
        expect.any(Object),
      );
      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [expect.objectContaining({ estimatedTime: 60 })],
        expect.any(Object),
      );
    });

    it('confere conflito pelo fim ajustado e mantem o 409 sem confirmacao', async () => {
      Client.findOne.mockResolvedValue({ id: 1, userId: 1 });
      Appointment.findOne.mockResolvedValue({ id: 99, userId: 1 });

      await request(app)
        .post('/appointments')
        .send({ ...createPayload, durationMinutes: 90 })
        .expect(409);

      expect(findConflictQuery().startAt[Op.lt]).toEqual(new Date('2026-06-01T15:30:00.000Z'));
      expect(Appointment.create).not.toHaveBeenCalled();
    });

    it.each([
      ['zero', 0],
      ['negativo', -10],
      ['nao inteiro', 30.5],
      ['acima de 12h', 721],
      ['texto', '30'],
    ])('recusa duracao invalida (%s)', async (_label, durationMinutes) => {
      await request(app)
        .post('/appointments')
        .send({ ...createPayload, durationMinutes })
        .expect(400);

      expect(Appointment.create).not.toHaveBeenCalled();
    });

    it('preserva a duracao ajustada quando a edicao mexe so na observacao', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [service],
        stored: { durationMinutes: 30, endAt: new Date('2026-06-01T14:30:00.000Z') },
      });

      await request(app)
        .patch('/appointments/10')
        .send({ notes: 'Chega 10 min antes' })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({
          endAt: new Date('2026-06-01T14:30:00.000Z'),
          durationMinutes: 30,
        }),
        expect.any(Object),
      );
    });

    it('volta a soma dos servicos com durationMinutes null', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [service],
        stored: { durationMinutes: 30, endAt: new Date('2026-06-01T14:30:00.000Z') },
      });

      await request(app)
        .patch('/appointments/10')
        .send({ durationMinutes: null })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({
          endAt: new Date('2026-06-01T15:00:00.000Z'),
          durationMinutes: null,
        }),
        expect.any(Object),
      );
    });

    it('recusa duracao invalida na edicao', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [service],
      });

      await request(app)
        .patch('/appointments/10')
        .send({ durationMinutes: 0 })
        .expect(400);

      expect(appointment.update).not.toHaveBeenCalled();
    });

    it('devolve a duracao efetiva e se ela foi ajustada', async () => {
      Appointment.findAll.mockResolvedValue([
        {
          ...buildLoadedAppointment(0),
          durationMinutes: 30,
          endAt: new Date('2026-06-01T14:30:00.000Z'),
        },
        { ...buildLoadedAppointment(0), id: 11 },
      ]);

      const response = await request(app)
        .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
        .expect(200);

      expect(response.body[0]).toEqual(expect.objectContaining({
        durationMinutes: 30,
        hasCustomDuration: true,
      }));
      expect(response.body[1]).toEqual(expect.objectContaining({
        durationMinutes: 60,
        hasCustomDuration: false,
      }));
    });
  });

  describe('desconto no atendimento', () => {
    const createPayload = {
      clientId: 1,
      serviceIds: [service.id],
      startAt: '2026-06-01T14:00:00.000Z',
    };
    // Servico de R$ 120, o exemplo dos criterios de aceite.
    const service120 = { ...service, price: 120 };
    const snapshot120 = { ...snapshotOfService, price: 120 };

    // O Postgres devolve DECIMAL como texto, entao o valor gravado vem assim.
    const loadedWithDiscount = (discountType, discountValue, overrides = {}) => ({
      ...buildLoadedAppointment(0),
      price: 120,
      discountType,
      discountValue,
      ...overrides,
    });

    beforeEach(() => {
      configureFindAllMocks({ snapshotRows: [], catalogServices: [service120] });
      Appointment.create.mockResolvedValue({ id: 10 });
    });

    it('sem desconto mantem o comportamento e devolve subtotal igual ao total', async () => {
      configureFindOneMocks({ ...buildLoadedAppointment(0), price: 120 });

      const response = await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: 0 })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ price: 120, discountType: null, discountValue: null }),
        expect.any(Object),
      );
      expect(response.body).toEqual(expect.objectContaining({
        price: 120,
        subtotal: 120,
        discount: null,
        total: 120,
      }));
    });

    it('10% sobre R$ 120 abate R$ 12 e fecha em R$ 108', async () => {
      configureFindOneMocks(loadedWithDiscount('percent', '10.00'));

      const response = await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: 0, discount: { type: 'percent', value: 10 } })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ price: 120, discountType: 'percent', discountValue: 10 }),
        expect.any(Object),
      );
      expect(response.body).toEqual(expect.objectContaining({
        price: 120,
        subtotal: 120,
        discount: { type: 'percent', value: 10, amount: 12 },
        total: 108,
      }));
    });

    it('R$ 20 sobre R$ 120 fecha em R$ 100', async () => {
      configureFindOneMocks(loadedWithDiscount('amount', '20.00'));

      const response = await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: 0, discount: { type: 'amount', value: '20,00' } })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ discountType: 'amount', discountValue: 20 }),
        expect.any(Object),
      );
      expect(response.body).toEqual(expect.objectContaining({
        discount: { type: 'amount', value: 20, amount: 20 },
        total: 100,
      }));
    });

    it('arredonda o percentual para o centavo', async () => {
      configureFindAllMocks({ snapshotRows: [], catalogServices: [{ ...service, price: 99.99 }] });
      configureFindOneMocks(loadedWithDiscount('percent', '15.00', { price: 99.99 }));

      const response = await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: 0, discount: { type: 'percent', value: 15 } })
        .expect(201);

      // 15% de R$ 99,99 = R$ 14,9985, arredondado para R$ 15,00.
      expect(response.body.discount.amount).toBe(15);
      expect(response.body.total).toBe(84.99);
    });

    it('meio centavo exato arredonda para cima', async () => {
      configureFindAllMocks({ snapshotRows: [], catalogServices: [{ ...service, price: 7.5 }] });
      configureFindOneMocks(loadedWithDiscount('percent', '17.40', { price: 7.5 }));

      const response = await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: 0, discount: { type: 'percent', value: 17.4 } })
        .expect(201);

      // 17,4% de R$ 7,50 = R$ 1,305. Em ponto flutuante a conta dava R$ 1,30.
      expect(response.body.discount.amount).toBe(1.31);
      expect(response.body.total).toBe(6.19);
    });

    it('grava o sinal ja em centavos, o mesmo valor que validou', async () => {
      configureFindOneMocks(loadedWithDiscount('percent', '10.00'));

      await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: '33.333', discount: { type: 'percent', value: 10 } })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ depositAmount: 33.33 }),
        expect.any(Object),
      );
    });

    it('sinal padrao sai do total com desconto', async () => {
      configureFindOneMocks(loadedWithDiscount('percent', '10.00'));

      await request(app)
        .post('/appointments')
        .send({ ...createPayload, discount: { type: 'percent', value: 10 } })
        .expect(201);

      // 30% de R$ 108, e nao de R$ 120.
      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ depositAmount: 32.4 }),
        expect.any(Object),
      );
    });

    it('recusa desconto em R$ maior que o valor dos servicos', async () => {
      configureFindOneMocks(loadedWithDiscount(null, null));

      await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: 0, discount: { type: 'amount', value: 130 } })
        .expect(400);

      expect(Appointment.create).not.toHaveBeenCalled();
    });

    it.each([
      ['tipo desconhecido', { type: 'brinde', value: 10 }],
      ['valor zero', { type: 'amount', value: 0 }],
      ['valor negativo', { type: 'percent', value: -5 }],
      ['percentual acima de 100', { type: 'percent', value: 101 }],
      ['valor que nao e numero', { type: 'amount', value: 'dez' }],
      ['formato invalido', 'dez por cento'],
      ['texto hexadecimal', { type: 'amount', value: '0x10' }],
      ['notacao cientifica', { type: 'percent', value: '1e2' }],
    ])('recusa desconto invalido (%s)', async (_label, discount) => {
      configureFindOneMocks(loadedWithDiscount(null, null));

      await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: 0, discount })
        .expect(400);

      expect(Appointment.create).not.toHaveBeenCalled();
    });

    it('recusa sinal maior que o total com desconto', async () => {
      configureFindOneMocks(loadedWithDiscount(null, null));

      await request(app)
        .post('/appointments')
        .send({ ...createPayload, depositAmount: 115, discount: { type: 'percent', value: 10 } })
        .expect(400);

      expect(Appointment.create).not.toHaveBeenCalled();
    });

    it('preserva o desconto quando a edicao mexe so na observacao', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshot120],
        catalogServices: [service120],
        stored: { price: 120, discountType: 'percent', discountValue: '10.00' },
      });

      await request(app)
        .patch('/appointments/10')
        .send({ notes: 'Pagou no pix' })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ price: 120, discountType: 'percent', discountValue: 10 }),
        expect.any(Object),
      );
    });

    it('remove o desconto com discount null', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshot120],
        catalogServices: [service120],
        stored: { price: 120, discountType: 'amount', discountValue: '20.00' },
      });

      await request(app)
        .patch('/appointments/10')
        .send({ discount: null })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ discountType: null, discountValue: null }),
        expect.any(Object),
      );
    });

    it('desconto em % acompanha o preco de hoje', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [readjustedService],
        stored: { discountType: 'percent', discountValue: '10.00' },
      });

      await request(app)
        .patch('/appointments/10')
        .send({ refreshPrices: true })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ price: 260, discountType: 'percent', discountValue: 10 }),
        expect.any(Object),
      );
    });

    it('desconto em R$ que passa do preco de hoje recusa a edicao', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [{ ...service, price: 150 }],
        stored: { discountType: 'amount', discountValue: '180.00' },
      });

      await request(app)
        .patch('/appointments/10')
        .send({ refreshPrices: true })
        .expect(400);

      expect(appointment.update).not.toHaveBeenCalled();
    });

    it('recusa desconto invalido na edicao', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshot120],
        catalogServices: [service120],
      });

      await request(app)
        .patch('/appointments/10')
        .send({ discount: { type: 'percent', value: 150 } })
        .expect(400);

      expect(appointment.update).not.toHaveBeenCalled();
    });

    it('devolve subtotal, desconto e total na listagem', async () => {
      Appointment.findAll.mockResolvedValue([
        loadedWithDiscount('amount', '20.00'),
        { ...buildLoadedAppointment(0), id: 11 },
      ]);

      const response = await request(app)
        .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
        .expect(200);

      expect(response.body[0]).toEqual(expect.objectContaining({
        price: 120,
        subtotal: 120,
        discount: { type: 'amount', value: 20, amount: 20 },
        total: 100,
      }));
      expect(response.body[1]).toEqual(expect.objectContaining({
        price: 200,
        subtotal: 200,
        discount: null,
        total: 200,
      }));
    });
  });

  describe('atendimento a domicilio', () => {
    const createPayload = {
      clientId: 1,
      serviceIds: [service.id],
      startAt: '2026-06-01T14:00:00.000Z',
      depositAmount: 0,
    };

    beforeEach(() => {
      Appointment.create.mockResolvedValue({ id: 10 });
    });

    it('cria no espaco quando o campo nao vem', async () => {
      configureFindOneMocks({ ...buildLoadedAppointment(0), isHomeService: false });

      const response = await request(app)
        .post('/appointments')
        .send(createPayload)
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ isHomeService: false }),
        expect.any(Object),
      );
      expect(response.body.isHomeService).toBe(false);
    });

    it('cria marcado como a domicilio', async () => {
      configureFindOneMocks({ ...buildLoadedAppointment(0), isHomeService: true });

      const response = await request(app)
        .post('/appointments')
        .send({ ...createPayload, isHomeService: true })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ isHomeService: true }),
        expect.any(Object),
      );
      expect(response.body.isHomeService).toBe(true);
    });

    it.each([
      ['texto', 'true'],
      ['numero', 1],
      ['nulo', null],
    ])('recusa valor que nao e booleano ao criar (%s)', async (_label, value) => {
      configureFindOneMocks(buildLoadedAppointment(0));

      await request(app)
        .post('/appointments')
        .send({ ...createPayload, isHomeService: value })
        .expect(400);

      expect(Appointment.create).not.toHaveBeenCalled();
    });

    it('preserva a marcacao quando a edicao mexe so na observacao', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [service],
        stored: { isHomeService: true },
      });

      await request(app)
        .patch('/appointments/10')
        .send({ notes: 'Portao azul' })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ isHomeService: true }),
        expect.any(Object),
      );
    });

    it('desmarca na edicao', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [service],
        stored: { isHomeService: true },
      });

      await request(app)
        .patch('/appointments/10')
        .send({ isHomeService: false })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ isHomeService: false }),
        expect.any(Object),
      );
    });

    it('recusa valor que nao e booleano na edicao', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [service],
      });

      await request(app)
        .patch('/appointments/10')
        .send({ isHomeService: 'sim' })
        .expect(400);

      expect(appointment.update).not.toHaveBeenCalled();
    });

    it('agendamento antigo, sem a coluna preenchida, sai como false na listagem', async () => {
      Appointment.findAll.mockResolvedValue([
        { ...buildLoadedAppointment(0), isHomeService: true },
        { ...buildLoadedAppointment(0), id: 11 },
      ]);

      const response = await request(app)
        .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
        .expect(200);

      expect(response.body[0].isHomeService).toBe(true);
      expect(response.body[1].isHomeService).toBe(false);
    });
  });

  // Mae e filha na mesma maquiagem: cada repeticao e uma linha propria (api#81).
  describe('servico repetido no agendamento', () => {
    const repeatedSnapshotRows = [
      { ...snapshotOfService, sortOrder: 0 },
      { ...snapshotOfService, sortOrder: 1 },
    ];

    const getConflictQuery = () => Appointment.findOne.mock.calls
      .map(([options = {}]) => options)
      .find((options) => options.where?.startAt?.[Op.lt] !== undefined);

    it('cria com a repeticao somando preco e duracao, uma linha por ocorrencia', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));
      Appointment.create.mockResolvedValue({ id: 10 });

      await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          serviceIds: [service.id, service.id],
          startAt: '2026-06-01T14:00:00.000Z',
          depositAmount: 0,
        })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          price: 400,
          endAt: new Date('2026-06-01T16:00:00.000Z'),
        }),
        expect.any(Object),
      );
      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({ serviceId: service.id, price: 200, sortOrder: 0 }),
          expect.objectContaining({ serviceId: service.id, price: 200, sortOrder: 1 }),
        ],
        expect.any(Object),
      );
      // O conflito de horario olha o fim com as duas maquiagens.
      expect(getConflictQuery().where.startAt[Op.lt]).toEqual(new Date('2026-06-01T16:00:00.000Z'));
    });

    it('devolve as ocorrencias e o nome agrupado', async () => {
      Appointment.findAll.mockResolvedValue([{
        ...buildLoadedAppointment(0),
        price: 400,
        services: [
          { id: 1, ...snapshotOfService, sortOrder: 0 },
          { id: 2, ...snapshotOfService, sortOrder: 1 },
        ],
      }]);

      const response = await request(app)
        .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
        .expect(200);

      expect(response.body[0].serviceIds).toEqual([service.id, service.id]);
      expect(response.body[0].services).toHaveLength(2);
      expect(response.body[0].serviceName).toBe('2x Maquiagem');
    });

    it('a repeticao nova usa o preco de hoje e a que ja existia fica congelada', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [readjustedService],
      });

      await request(app)
        .patch('/appointments/10')
        .send({
          serviceIds: [service.id, service.id],
          startAt: '2026-11-03T14:00:00.000Z',
        })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({
          price: 460,
          endAt: new Date('2026-11-03T16:30:00.000Z'),
        }),
        expect.any(Object),
      );
      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({ price: 200, estimatedTime: 60, sortOrder: 0 }),
          expect.objectContaining({ price: 260, estimatedTime: 90, sortOrder: 1 }),
        ],
        expect.any(Object),
      );
    });

    it('tirar uma repeticao mantem a primeira, sem consultar o catalogo', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: [
          { ...snapshotOfService, sortOrder: 0 },
          { ...snapshotOfService, price: 230, sortOrder: 1 },
        ],
        catalogServices: [readjustedService],
      });

      await request(app)
        .patch('/appointments/10')
        .send({ serviceIds: [service.id] })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ price: 200 }),
        expect.any(Object),
      );
      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [expect.objectContaining({ price: 200 })],
        expect.any(Object),
      );
      const catalogQueries = Service.findAll.mock.calls
        .filter(([options = {}]) => options.where?.id !== undefined);
      expect(catalogQueries).toHaveLength(0);
    });

    it('editar so a observacao preserva as duas ocorrencias', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: repeatedSnapshotRows,
        catalogServices: [readjustedService],
      });

      await request(app)
        .patch('/appointments/10')
        .send({ notes: 'Filha: Julia' })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ price: 400, notes: 'Filha: Julia' }),
        expect.any(Object),
      );
      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({ price: 200, sortOrder: 0 }),
          expect.objectContaining({ price: 200, sortOrder: 1 }),
        ],
        expect.any(Object),
      );
    });

    it('com o reajuste, todas as ocorrencias passam ao preco de hoje', async () => {
      const appointment = configureUpdateMocks({
        snapshotRows: repeatedSnapshotRows,
        catalogServices: [readjustedService],
      });

      await request(app)
        .patch('/appointments/10')
        .send({
          serviceIds: [service.id, service.id],
          refreshPrices: true,
        })
        .expect(200);

      expect(appointment.update).toHaveBeenCalledWith(
        expect.objectContaining({ price: 520 }),
        expect.any(Object),
      );
    });

    it('recusa mais servicos que o limite por agendamento (com auxiliar tambem)', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));

      await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          services: Array(21).fill({ serviceId: service.id, professionalId: null }),
          startAt: '2026-06-01T14:00:00.000Z',
        })
        .expect(400);
    });

    it('recusa mais servicos que o limite por agendamento', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));

      const response = await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          serviceIds: Array(21).fill(service.id),
          startAt: '2026-06-01T14:00:00.000Z',
        })
        .expect(400);

      expect(response.body.error).toBe('Limite de 20 servicos por agendamento.');
      expect(Appointment.create).not.toHaveBeenCalled();
    });
  });

  // Auxiliar que faz parte do atendimento e recebe repasse (api#51).
  // `professionalId = null` e a dona.
  describe('auxiliares no atendimento', () => {
    const auxiliary = { id: 5, name: 'Ana' };

    // A busca de auxiliar ativa e a unica que pede so `attributes: ['id']`.
    const configureFindAllWithProfessionals = ({
      snapshotRows = [],
      catalogServices = [service],
      activeProfessionals = [auxiliary],
      lastPayoutRows = [],
    } = {}) => {
      const findAll = (options = {}) => {
        if (options.where?.appointmentId !== undefined) {
          return Promise.resolve(snapshotRows);
        }

        // Busca do ultimo repasse (repasse sugerido para a funcionaria).
        if (options.where?.professionalId !== undefined) {
          return Promise.resolve(lastPayoutRows);
        }

        if (options.attributes?.length === 1 && options.attributes[0] === 'id') {
          return Promise.resolve(activeProfessionals);
        }

        return Promise.resolve(catalogServices);
      };

      Service.findAll.mockImplementation(findAll);
      AppointmentService.findAll.mockImplementation(findAll);
    };

    const professionalQueries = () => Service.findAll.mock.calls
      .filter(([options = {}]) => options.attributes?.length === 1 && options.attributes[0] === 'id');

    const auxiliarySnapshot = {
      ...snapshotOfService,
      sortOrder: 1,
      professionalId: auxiliary.id,
      payoutAmount: '60.00',
    };

    it('mae com a dona e filha com a auxiliar: cada linha com quem faz e o repasse', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));
      configureFindAllWithProfessionals();
      Appointment.create.mockResolvedValue({ id: 10 });

      await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          services: [
            { serviceId: service.id, professionalId: null },
            { serviceId: service.id, professionalId: auxiliary.id, payoutAmount: '60,50' },
          ],
          startAt: '2026-06-01T14:00:00.000Z',
          depositAmount: 0,
        })
        .expect(201);

      expect(Appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({ price: 400 }),
        expect.any(Object),
      );
      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({ professionalId: null, payoutAmount: null }),
          expect.objectContaining({ professionalId: auxiliary.id, payoutAmount: 60.5 }),
        ],
        expect.any(Object),
      );
      const [[query]] = professionalQueries();
      expect(query.where).toEqual(expect.objectContaining({ userId: 1, active: true }));
      expect(query.where.id[Op.in]).toEqual([auxiliary.id]);
    });

    it('auxiliar sem repasse informado e recusada', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));
      configureFindAllWithProfessionals();

      const response = await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          services: [{ serviceId: service.id, professionalId: auxiliary.id }],
          startAt: '2026-06-01T14:00:00.000Z',
        })
        .expect(400);

      expect(response.body.error).toBe('Informe o repasse da auxiliar em R$ (0 ou mais).');
    });

    it('repasse zero vale', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));
      configureFindAllWithProfessionals();
      Appointment.create.mockResolvedValue({ id: 10 });

      await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          services: [{ serviceId: service.id, professionalId: auxiliary.id, payoutAmount: 0 }],
          startAt: '2026-06-01T14:00:00.000Z',
          depositAmount: 0,
        })
        .expect(201);

      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [expect.objectContaining({ professionalId: auxiliary.id, payoutAmount: 0 })],
        expect.any(Object),
      );
    });

    it('auxiliar removida ou de outra conta nao entra em agendamento novo', async () => {
      configureFindOneMocks(buildLoadedAppointment(0));
      configureFindAllWithProfessionals({ activeProfessionals: [] });

      const response = await request(app)
        .post('/appointments')
        .send({
          clientId: 1,
          services: [{ serviceId: service.id, professionalId: 99, payoutAmount: 50 }],
          startAt: '2026-06-01T14:00:00.000Z',
        })
        .expect(404);

      expect(response.body.error).toBe('Auxiliar nao encontrada ou removida.');
      expect(Appointment.create).not.toHaveBeenCalled();
    });

    it('editar so a observacao mantem quem faz e o repasse, sem consultar auxiliar', async () => {
      configureUpdateMocks({ snapshotRows: [snapshotOfService, auxiliarySnapshot], catalogServices: [service] });
      configureFindAllWithProfessionals({ snapshotRows: [snapshotOfService, auxiliarySnapshot] });

      await request(app)
        .patch('/appointments/10')
        .send({ notes: 'Filha: Julia' })
        .expect(200);

      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({ professionalId: null, payoutAmount: null }),
          expect.objectContaining({ professionalId: auxiliary.id, payoutAmount: '60.00' }),
        ],
        expect.any(Object),
      );
      expect(professionalQueries()).toHaveLength(0);
    });

    it('app antigo mandando so serviceIds nao apaga a auxiliar da linha', async () => {
      configureUpdateMocks({ snapshotRows: [snapshotOfService, auxiliarySnapshot], catalogServices: [service] });
      configureFindAllWithProfessionals({ snapshotRows: [snapshotOfService, auxiliarySnapshot] });

      await request(app)
        .patch('/appointments/10')
        .send({ serviceIds: [service.id, service.id], startAt: '2026-06-01T15:00:00.000Z' })
        .expect(200);

      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [
          expect.objectContaining({ professionalId: null }),
          expect.objectContaining({ professionalId: auxiliary.id, payoutAmount: '60.00' }),
        ],
        expect.any(Object),
      );
    });

    it('auxiliar ja removida continua editavel na linha em que ja estava', async () => {
      configureUpdateMocks({ snapshotRows: [auxiliarySnapshot], catalogServices: [service] });
      configureFindAllWithProfessionals({ snapshotRows: [auxiliarySnapshot], activeProfessionals: [] });

      await request(app)
        .patch('/appointments/10')
        .send({ services: [{ serviceId: service.id, professionalId: auxiliary.id, payoutAmount: 70 }] })
        .expect(200);

      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [expect.objectContaining({ professionalId: auxiliary.id, payoutAmount: 70 })],
        expect.any(Object),
      );
      expect(professionalQueries()).toHaveLength(0);
    });

    it('voltar a linha para a dona tira o repasse', async () => {
      configureUpdateMocks({ snapshotRows: [auxiliarySnapshot], catalogServices: [service] });
      configureFindAllWithProfessionals({ snapshotRows: [auxiliarySnapshot] });

      await request(app)
        .patch('/appointments/10')
        .send({ services: [{ serviceId: service.id, professionalId: null, payoutAmount: 70 }] })
        .expect(200);

      expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
        [expect.objectContaining({ professionalId: null, payoutAmount: null })],
        expect.any(Object),
      );
    });

    it('devolve quem faz, o repasse por linha e o total de repasses', async () => {
      Appointment.findAll.mockResolvedValue([{
        ...buildLoadedAppointment(0),
        price: 400,
        services: [
          { id: 1, ...snapshotOfService, sortOrder: 0, professionalId: null, payoutAmount: null },
          { id: 2, ...auxiliarySnapshot, professional: { id: auxiliary.id, name: 'Ana' } },
        ],
      }]);

      const response = await request(app)
        .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
        .expect(200);

      const [first, second] = response.body[0].services;
      expect(first).toEqual(expect.objectContaining({ professionalId: null, professional: null, payoutAmount: null }));
      expect(second).toEqual(expect.objectContaining({
        professionalId: auxiliary.id,
        professional: { id: auxiliary.id, name: 'Ana' },
        payoutAmount: 60,
      }));
      expect(response.body[0].payoutTotal).toBe(60);
      // O desconto sai da parte da dona: o total da cliente nao muda por causa do repasse.
      expect(response.body[0].total).toBe(400);
    });

    // Repasse e assunto da dona (decisao de 2026-12-25): a funcionaria ve e
    // escolhe quem faz, mas nao ve nem decide o valor.
    describe('funcionaria', () => {
      beforeEach(() => {
        currentUser = staffUser;
      });

      it('nao recebe o repasse da linha nem o total de repasses', async () => {
        Appointment.findAll.mockResolvedValue([{
          ...buildLoadedAppointment(0),
          price: 400,
          services: [
            { id: 1, ...snapshotOfService, sortOrder: 0, professionalId: null, payoutAmount: null },
            { id: 2, ...auxiliarySnapshot, professional: { id: auxiliary.id, name: 'Ana' } },
          ],
        }]);

        const response = await request(app)
          .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
          .expect(200);

        const [, second] = response.body[0].services;
        expect(second).toEqual(expect.objectContaining({ professionalId: auxiliary.id, professional: { id: auxiliary.id, name: 'Ana' } }));
        expect(second).not.toHaveProperty('payoutAmount');
        expect(response.body[0]).not.toHaveProperty('payoutTotal');
      });

      it('escolhe a auxiliar sem informar o repasse: vale o ultimo dela naquele servico', async () => {
        configureFindOneMocks(buildLoadedAppointment(0));
        configureFindAllWithProfessionals({
          lastPayoutRows: [{ id: 3, professionalId: auxiliary.id, serviceId: service.id, payoutAmount: '55.00' }],
        });
        Appointment.create.mockResolvedValue({ id: 10 });

        const response = await request(app)
          .post('/appointments')
          .send({
            clientId: 1,
            // O valor que vier e ignorado.
            services: [{ serviceId: service.id, professionalId: auxiliary.id, payoutAmount: 999 }],
            startAt: '2026-06-01T14:00:00.000Z',
            depositAmount: 0,
          })
          .expect(201);

        expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
          [expect.objectContaining({ professionalId: auxiliary.id, payoutAmount: 55 })],
          expect.any(Object),
        );
        expect(response.body).not.toHaveProperty('payoutTotal');
      });

      it('auxiliar sem historico naquele servico: a linha fica sem repasse para a dona completar', async () => {
        configureFindOneMocks(buildLoadedAppointment(0));
        configureFindAllWithProfessionals({ lastPayoutRows: [] });
        Appointment.create.mockResolvedValue({ id: 10 });

        await request(app)
          .post('/appointments')
          .send({
            clientId: 1,
            services: [{ serviceId: service.id, professionalId: auxiliary.id }],
            startAt: '2026-06-01T14:00:00.000Z',
            depositAmount: 0,
          })
          .expect(201);

        expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
          [expect.objectContaining({ professionalId: auxiliary.id, payoutAmount: null })],
          expect.any(Object),
        );
      });

      it('editando, a mesma auxiliar mantem o repasse que a dona gravou', async () => {
        configureUpdateMocks({ snapshotRows: [snapshotOfService, auxiliarySnapshot], catalogServices: [service] });
        configureFindAllWithProfessionals({ snapshotRows: [snapshotOfService, auxiliarySnapshot] });

        await request(app)
          .patch('/appointments/10')
          .send({
            services: [
              { serviceId: service.id, professionalId: null },
              { serviceId: service.id, professionalId: auxiliary.id, payoutAmount: 1 },
            ],
          })
          .expect(200);

        expect(AppointmentService.bulkCreate).toHaveBeenCalledWith(
          [
            expect.objectContaining({ professionalId: null, payoutAmount: null }),
            expect.objectContaining({ professionalId: auxiliary.id, payoutAmount: '60.00' }),
          ],
          expect.any(Object),
        );
        expect(professionalQueries()).toHaveLength(0);
      });
    });
  });

  describe('confirmacao pelo WhatsApp (api#85)', () => {
    const SENT_AT = new Date('2026-05-31T18:00:00.000Z');
    const CONFIRMED_AT = new Date('2026-05-31T19:30:00.000Z');

    // O mesmo objeto atende as duas buscas da rota: a do atendimento e a que
    // carrega as relacoes para a resposta. O `update` grava nele.
    const configureConfirmationMocks = (stored = {}) => {
      const appointment = {
        ...buildLoadedAppointment(0),
        client: { id: 1, name: 'Ana', lastName: 'Silva', phone: '+55 (11) 98765-4321' },
        confirmationSentAt: null,
        confirmedAt: null,
        ...stored,
      };
      appointment.update = jest.fn(async (values) => Object.assign(appointment, values));
      Appointment.findOne.mockResolvedValue(appointment);
      return appointment;
    };

    const patchConfirmation = (state) => request(app)
      .patch('/appointments/10/confirmation')
      .send({ state });

    it('listagem devolve o telefone da cliente e a situacao nao enviada', async () => {
      Appointment.findAll.mockResolvedValue([
        {
          ...buildLoadedAppointment(0),
          client: { id: 1, name: 'Ana', lastName: 'Silva', phone: '+55 (11) 98765-4321' },
        },
        { ...buildLoadedAppointment(0), id: 11, client: { id: 2, name: 'Bia', phone: null } },
      ]);

      const response = await request(app)
        .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
        .expect(200);

      expect(response.body[0]).toEqual(expect.objectContaining({
        clientPhone: '+55 (11) 98765-4321',
        confirmationStatus: 'not_sent',
        confirmationSentAt: null,
        confirmedAt: null,
      }));
      expect(response.body[1].clientPhone).toBeNull();
    });

    it('listagem devolve as datas e a situacao confirmada', async () => {
      Appointment.findAll.mockResolvedValue([{
        ...buildLoadedAppointment(0),
        confirmationSentAt: SENT_AT,
        confirmedAt: CONFIRMED_AT,
      }]);

      const response = await request(app)
        .get('/appointments?from=2026-06-01T00:00:00.000Z&to=2026-06-02T00:00:00.000Z')
        .expect(200);

      expect(response.body[0]).toEqual(expect.objectContaining({
        confirmationStatus: 'confirmed',
        confirmationSentAt: SENT_AT.toISOString(),
        confirmedAt: CONFIRMED_AT.toISOString(),
      }));
    });

    it('marca como enviada com a hora de agora', async () => {
      const appointment = configureConfirmationMocks();

      const response = await patchConfirmation('sent').expect(200);

      expect(appointment.update).toHaveBeenCalledWith({
        confirmationSentAt: expect.any(Date),
        confirmedAt: null,
      });
      expect(response.body.confirmationStatus).toBe('sent');
      expect(response.body.confirmationSentAt).toEqual(expect.any(String));
    });

    it('enviar de novo atualiza a hora do envio', async () => {
      const appointment = configureConfirmationMocks({ confirmationSentAt: SENT_AT });

      await patchConfirmation('sent').expect(200);

      const [changes] = appointment.update.mock.calls[0];
      expect(changes.confirmationSentAt.getTime()).toBeGreaterThan(SENT_AT.getTime());
    });

    it('marca como confirmada mantendo a hora do envio', async () => {
      const appointment = configureConfirmationMocks({ confirmationSentAt: SENT_AT });

      const response = await patchConfirmation('confirmed').expect(200);

      expect(appointment.update).toHaveBeenCalledWith({
        confirmationSentAt: SENT_AT,
        confirmedAt: expect.any(Date),
      });
      expect(response.body.confirmationStatus).toBe('confirmed');
      expect(response.body.confirmationSentAt).toBe(SENT_AT.toISOString());
    });

    it('confirma mesmo sem envio pelo app', async () => {
      const appointment = configureConfirmationMocks();

      const response = await patchConfirmation('confirmed').expect(200);

      expect(appointment.update).toHaveBeenCalledWith({
        confirmationSentAt: null,
        confirmedAt: expect.any(Date),
      });
      expect(response.body.confirmationStatus).toBe('confirmed');
    });

    it('confirmar de novo nao troca a hora da confirmacao', async () => {
      const appointment = configureConfirmationMocks({
        confirmationSentAt: SENT_AT,
        confirmedAt: CONFIRMED_AT,
      });

      await patchConfirmation('confirmed').expect(200);

      expect(appointment.update).toHaveBeenCalledWith({
        confirmationSentAt: SENT_AT,
        confirmedAt: CONFIRMED_AT,
      });
    });

    it('desfazer o confirmou volta para enviada sem trocar a hora do envio', async () => {
      const appointment = configureConfirmationMocks({
        confirmationSentAt: SENT_AT,
        confirmedAt: CONFIRMED_AT,
      });

      const response = await patchConfirmation('sent').expect(200);

      expect(appointment.update).toHaveBeenCalledWith({
        confirmationSentAt: SENT_AT,
        confirmedAt: null,
      });
      expect(response.body.confirmationStatus).toBe('sent');
      expect(response.body.confirmationSentAt).toBe(SENT_AT.toISOString());
    });

    it('desfazer o envio volta para nao enviada', async () => {
      const appointment = configureConfirmationMocks({ confirmationSentAt: SENT_AT });

      const response = await patchConfirmation('not_sent').expect(200);

      expect(appointment.update).toHaveBeenCalledWith({
        confirmationSentAt: null,
        confirmedAt: null,
      });
      expect(response.body.confirmationStatus).toBe('not_sent');
    });

    it('nao conta como edicao: nao grava quem alterou nem sincroniza com o Google', async () => {
      const appointment = configureConfirmationMocks({ googleSyncStatus: 'synced' });

      await patchConfirmation('sent').expect(200);

      const [changes] = appointment.update.mock.calls[0];
      expect(Object.keys(changes).sort()).toEqual(['confirmationSentAt', 'confirmedAt']);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('busca so na conta e fora dos arquivados', async () => {
      configureConfirmationMocks();

      await patchConfirmation('sent').expect(200);

      expect(Appointment.findOne).toHaveBeenCalledWith({
        where: { id: '10', userId: 1, archivedAt: null },
      });
    });

    it.each([
      ['vazio', ''],
      ['desconhecido', 'ok'],
      ['nulo', null],
      ['ausente', undefined],
    ])('recusa situacao invalida (%s)', async (_label, state) => {
      const appointment = configureConfirmationMocks();

      await request(app)
        .patch('/appointments/10/confirmation')
        .send(state === undefined ? {} : { state })
        .expect(400);

      expect(appointment.update).not.toHaveBeenCalled();
    });

    it.each(['canceled', 'completed'])('recusa atendimento %s', async (status) => {
      const appointment = configureConfirmationMocks({ status });

      await patchConfirmation('sent').expect(409);

      expect(appointment.update).not.toHaveBeenCalled();
    });

    it('devolve 404 para atendimento que nao e da conta', async () => {
      Appointment.findOne.mockResolvedValue(null);

      await patchConfirmation('sent').expect(404);
    });

    describe('na edicao do atendimento', () => {
      const configureEdit = (stored = {}) => configureUpdateMocks({
        snapshotRows: [snapshotOfService],
        catalogServices: [service],
        stored: {
          startAt: new Date('2026-06-01T14:00:00.000Z'),
          confirmationSentAt: SENT_AT,
          confirmedAt: CONFIRMED_AT,
          ...stored,
        },
      });

      it('mudar o horario volta a confirmacao para nao enviada', async () => {
        const appointment = configureEdit();

        await request(app)
          .patch('/appointments/10')
          .send({ startAt: '2026-06-01T16:00:00.000Z' })
          .expect(200);

        expect(appointment.update).toHaveBeenCalledWith(
          expect.objectContaining({ confirmationSentAt: null, confirmedAt: null }),
          expect.any(Object),
        );
      });

      it('trocar a cliente volta a confirmacao para nao enviada', async () => {
        const appointment = configureEdit();

        await request(app)
          .patch('/appointments/10')
          .send({ clientId: 2 })
          .expect(200);

        expect(appointment.update).toHaveBeenCalledWith(
          expect.objectContaining({ confirmationSentAt: null, confirmedAt: null }),
          expect.any(Object),
        );
      });

      it.each([
        ['so a observacao', { notes: 'Trazer foto de referencia' }],
        ['o mesmo horario reenviado', { startAt: '2026-06-01T14:00:00.000Z', clientId: '1' }],
        ['o sinal', { depositAmount: 50 }],
      ])('mexer em %s preserva a confirmacao', async (_label, body) => {
        const appointment = configureEdit();

        await request(app)
          .patch('/appointments/10')
          .send(body)
          .expect(200);

        const [changes] = appointment.update.mock.calls[0];
        expect(changes).not.toHaveProperty('confirmationSentAt');
        expect(changes).not.toHaveProperty('confirmedAt');
      });
    });
  });
});
