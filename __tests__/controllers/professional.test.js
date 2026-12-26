import request from 'supertest';
import express from 'express';
import { Op } from 'sequelize';
import ProfessionalController from '../../src/controllers/professional.js';
import { requireOwner } from '../../src/middlewares/auth.js';
import AppointmentService from '../../src/models/AppointmentService.js';
import Professional from '../../src/models/Professional.js';

const OWNER = { id: 1, actorId: 1, role: 'owner' };
const STAFF = { id: 1, actorId: 7, role: 'staff' };

const buildApp = (user) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  app.get('/professionals', ProfessionalController.listProfessionals);
  app.post('/professionals', requireOwner, ProfessionalController.createProfessional);
  app.patch('/professionals/:id', requireOwner, ProfessionalController.updateProfessional);
  app.delete('/professionals/:id', requireOwner, ProfessionalController.deactivateProfessional);
  return app;
};

const ana = { id: 5, name: 'Ana', active: true };
const bia = { id: 6, name: 'Bia', active: true };

// O dublê e o mesmo para todos os models: a busca de repasses e a unica que
// filtra por professionalId.
const mockListQueries = ({ professionals = [], payoutRows = [] }) => {
  const findAll = (options = {}) => (
    options.where?.professionalId !== undefined
      ? Promise.resolve(payoutRows)
      : Promise.resolve(professionals)
  );
  Professional.findAll.mockImplementation(findAll);
  AppointmentService.findAll.mockImplementation(findAll);
};

describe('ProfessionalController (auxiliares, api#51)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lista as auxiliares ativas com o ultimo repasse de cada procedimento', async () => {
    mockListQueries({
      professionals: [ana, bia],
      // Em ordem de id decrescente: a primeira de cada par e a mais recente.
      payoutRows: [
        { id: 30, professionalId: 5, serviceId: 2, payoutAmount: '70.00' },
        { id: 20, professionalId: 5, serviceId: 2, payoutAmount: '60.00' },
        { id: 10, professionalId: 5, serviceId: 3, payoutAmount: '40.00' },
      ],
    });

    const response = await request(buildApp(OWNER)).get('/professionals').expect(200);

    expect(response.body).toEqual([
      { id: 5, name: 'Ana', active: true, lastPayouts: { 2: 70, 3: 40 } },
      { id: 6, name: 'Bia', active: true, lastPayouts: {} },
    ]);

    const [listQuery] = Professional.findAll.mock.calls[0];
    expect(listQuery.where).toEqual({ userId: 1, active: true });
    const [payoutQuery] = AppointmentService.findAll.mock.calls[1];
    expect(payoutQuery.where.professionalId[Op.in]).toEqual([5, 6]);
  });

  it('a funcionaria ve os nomes para escolher quem faz, sem os repasses', async () => {
    mockListQueries({
      professionals: [ana],
      payoutRows: [{ id: 30, professionalId: 5, serviceId: 2, payoutAmount: '70.00' }],
    });

    const response = await request(buildApp(STAFF)).get('/professionals').expect(200);

    expect(response.body).toEqual([{ id: 5, name: 'Ana', active: true, lastPayouts: {} }]);
    // O dublê e o mesmo para todos os models: a unica chamada e a das auxiliares.
    expect(AppointmentService.findAll).toHaveBeenCalledTimes(1);
  });

  it('o ultimo repasse vem do atendimento mais recente pela data, sem cancelados e so da conta', async () => {
    mockListQueries({ professionals: [ana], payoutRows: [] });

    await request(buildApp(OWNER)).get('/professionals').expect(200);

    const [payoutQuery] = AppointmentService.findAll.mock.calls[1];
    const [appointmentInclude] = payoutQuery.include;
    expect(appointmentInclude).toEqual(expect.objectContaining({ as: 'appointment', required: true }));
    expect(appointmentInclude.where.userId).toBe(1);
    expect(appointmentInclude.where.status[Op.ne]).toBe('canceled');
    // Editar um atendimento antigo recria as linhas (id novo): ordenar pelo id
    // faria a sugestao voltar para o valor antigo.
    expect(payoutQuery.order[0]).toEqual([expect.objectContaining({ as: 'appointment' }), 'startAt', 'DESC']);
  });

  it.each(['patch', 'delete'])('%s com id que nao e numero responde 404, sem consultar o banco', async (method) => {
    const response = await request(buildApp(OWNER))[method]('/professionals/abc')
      .send({ name: 'Ana' })
      .expect(404);

    expect(response.body.error).toBe('Auxiliar não encontrada.');
    expect(Professional.findOne).not.toHaveBeenCalled();
  });

  it('sem auxiliar cadastrada, nem procura repasse', async () => {
    mockListQueries({ professionals: [] });

    const response = await request(buildApp(OWNER)).get('/professionals').expect(200);

    expect(response.body).toEqual([]);
    expect(Professional.findAll).toHaveBeenCalledTimes(1);
  });

  it('cadastra com o nome limpo', async () => {
    Professional.create.mockResolvedValue({ id: 7, name: 'Carla Souza', active: true });

    const response = await request(buildApp(OWNER))
      .post('/professionals')
      .send({ name: '  Carla   Souza ' })
      .expect(201);

    expect(Professional.create).toHaveBeenCalledWith({ userId: 1, name: 'Carla Souza' });
    expect(response.body).toEqual({ id: 7, name: 'Carla Souza', active: true, lastPayouts: {} });
  });

  it('recusa nome vazio ou longo demais', async () => {
    await request(buildApp(OWNER)).post('/professionals').send({ name: '   ' }).expect(400);
    await request(buildApp(OWNER)).post('/professionals').send({ name: 'a'.repeat(81) }).expect(400);
    expect(Professional.create).not.toHaveBeenCalled();
  });

  it('funcionaria ve a lista mas nao cadastra, renomeia nem remove', async () => {
    await request(buildApp(STAFF)).post('/professionals').send({ name: 'Carla' }).expect(403);
    await request(buildApp(STAFF)).patch('/professionals/5').send({ name: 'Ana Paula' }).expect(403);
    await request(buildApp(STAFF)).delete('/professionals/5').expect(403);
    expect(Professional.create).not.toHaveBeenCalled();
  });

  it('renomeia auxiliar da propria conta', async () => {
    const stored = { ...ana, update: jest.fn().mockResolvedValue({}) };
    Professional.findOne.mockResolvedValue(stored);

    const response = await request(buildApp(OWNER))
      .patch('/professionals/5')
      .send({ name: 'Ana Paula' })
      .expect(200);

    expect(Professional.findOne).toHaveBeenCalledWith({ where: { id: 5, userId: 1, active: true } });
    expect(stored.update).toHaveBeenCalledWith({ name: 'Ana Paula' });
    expect(response.body.name).toBe('Ana Paula');
  });

  it('remove por exclusao logica e responde 404 para auxiliar de outra conta', async () => {
    const stored = { ...ana, update: jest.fn().mockResolvedValue({}) };
    Professional.findOne.mockResolvedValueOnce(stored).mockResolvedValueOnce(null);

    await request(buildApp(OWNER)).delete('/professionals/5').expect(204);
    expect(stored.update).toHaveBeenCalledWith({ active: false });

    await request(buildApp(OWNER)).delete('/professionals/99').expect(404);
  });
});
