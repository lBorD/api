// Isolamento entre contas (api#65), rota por rota.
//
// A conta A tenta ler, editar, cancelar, arquivar e apagar o que e da conta B,
// trocando o id na URL ou apontando para a cliente, o procedimento ou a
// auxiliar da B. Tudo roda pelo app de producao (src/app.js), com o login de
// verdade (authenticateToken/requireOwner) e os controllers de verdade.
//
// O banco e um banco em memoria com as duas contas. Ele aplica o `where` que o
// controller mandar: se uma rota esquecer o filtro pela conta, o registro da B
// volta e o teste falha. O Sequelize de verdade nao entra (os testes da API nao
// usam banco); por isso o banco falso recusa operador, coluna ou associacao que
// nao conhece, em vez de responder qualquer coisa.
//
// Rota nova precisa de um caso em CASES (ou entrar em PUBLIC_ROUTES, se for
// publica de proposito). Sem isso o primeiro teste falha.
import { jest } from '@jest/globals';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import { fileURLToPath } from 'url';

process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = '12345678901234567890123456789012';

// Caminho absoluto: o `jest` daqui resolve caminho relativo a partir do jest.setup.js.
const fromHere = (path) => fileURLToPath(new URL(path, import.meta.url));

// ---------------------------------------------------------------------------
// Banco em memoria
// ---------------------------------------------------------------------------

const tables = new Map();
const models = new Map();
let nextId = 5000;

const table = (name) => {
  if (!tables.has(name)) {
    tables.set(name, []);
  }
  return tables.get(name);
};

const keysOf = (object) => [...Object.keys(object), ...Object.getOwnPropertySymbols(object)];
const toNumber = (value) => (value instanceof Date ? value.getTime() : Number(value));
const sameValue = (left, right) => (
  left instanceof Date || right instanceof Date
    ? toNumber(left) === toNumber(right)
    : String(left) === String(right)
);

const likeToRegExp = (pattern, flags) => new RegExp(`^${String(pattern)
  .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  .replace(/%/g, '.*')
  .replace(/_/g, '.')}$`, flags);

const OPERATORS = new Map([
  [Op.in, (actual, value) => value.some((item) => sameValue(actual, item))],
  // No SQL, `coluna != x` com a coluna nula nao entra; `!= null` vira IS NOT NULL.
  [Op.ne, (actual, value) => (value === null
    ? actual !== null && actual !== undefined
    : actual !== null && actual !== undefined && !sameValue(actual, value))],
  [Op.gt, (actual, value) => actual != null && toNumber(actual) > toNumber(value)],
  [Op.gte, (actual, value) => actual != null && toNumber(actual) >= toNumber(value)],
  [Op.lt, (actual, value) => actual != null && toNumber(actual) < toNumber(value)],
  [Op.lte, (actual, value) => actual != null && toNumber(actual) <= toNumber(value)],
  [Op.like, (actual, value) => actual != null && likeToRegExp(value).test(String(actual))],
  [Op.iLike, (actual, value) => actual != null && likeToRegExp(value, 'i').test(String(actual))],
]);

const matchesValue = (actual, condition, column) => {
  if (condition === undefined) {
    // Igual ao Sequelize 6: `where: { userId: undefined }` e erro, nao "qualquer um".
    throw new Error(`WHERE parameter "${column}" has invalid "undefined" value`);
  }

  if (condition === null) {
    return actual === null || actual === undefined;
  }

  if (condition instanceof Date) {
    return actual != null && sameValue(actual, condition);
  }

  if (Array.isArray(condition)) {
    return condition.some((item) => sameValue(actual, item));
  }

  if (typeof condition === 'object') {
    const operators = Object.getOwnPropertySymbols(condition);
    if (operators.length === 0 || Object.keys(condition).length > 0) {
      throw new Error(`Condicao nao suportada no banco falso para "${column}"`);
    }

    return operators.every((operator) => {
      const compare = OPERATORS.get(operator);
      if (!compare) {
        throw new Error(`Operador nao suportado no banco falso: ${String(operator)}`);
      }
      return compare(actual, condition[operator]);
    });
  }

  return actual !== null && actual !== undefined && sameValue(actual, condition);
};

const matches = (model, row, where) => {
  if (!where) {
    return true;
  }

  return keysOf(where).every((key) => {
    if (key === Op.or) {
      return where[key].some((part) => matches(model, row, part));
    }

    if (key === Op.and) {
      return where[key].every((part) => matches(model, row, part));
    }

    if (typeof key === 'symbol') {
      throw new Error(`Operador nao suportado no banco falso: ${String(key)}`);
    }

    // Coluna que o model nao tem casaria com nada (ou, com `null`, com tudo).
    if (!model.columns.has(key)) {
      throw new Error(`Coluna desconhecida no banco falso: ${model.name}.${key}`);
    }

    return matchesValue(row[key], where[key], key);
  });
};

// Como o Sequelize: grava so as colunas do model e ignora `undefined`.
const onlyColumns = (model, values) => Object.fromEntries(
  Object.entries(values).filter(([key, value]) => value !== undefined && model.columns.has(key)),
);

const toInstance = (model, row, related = {}) => Object.assign(
  Object.create(model.instanceProto),
  structuredClone(row),
  related,
);

// O `include` funciona como o JOIN: segue a chave estrangeira, sem olhar a conta.
// Com `where` (ou `required`), a linha sem par fica de fora.
const resolveIncludes = (model, row, includes = []) => {
  const related = {};

  for (const include of includes) {
    const association = model.associations[include.as];
    if (!association) {
      throw new Error(`Associacao desconhecida no banco falso: ${model.name}.${include.as}`);
    }

    const { target, foreignKey, type } = association;
    const required = include.required ?? Boolean(include.where);

    if (type === 'belongsTo') {
      const key = row[foreignKey];
      const targetRow = key === null || key === undefined
        ? null
        : table(target.name).find((item) => sameValue(item.id, key) && matches(target, item, include.where));
      const nested = targetRow ? resolveIncludes(target, targetRow, include.include) : null;

      if (!targetRow || !nested) {
        if (required) {
          return null;
        }
        related[include.as] = null;
        continue;
      }

      related[include.as] = toInstance(target, targetRow, nested);
      continue;
    }

    const children = table(target.name)
      .filter((item) => sameValue(item[foreignKey], row.id) && matches(target, item, include.where))
      .map((item) => {
        const nested = resolveIncludes(target, item, include.include);
        return nested ? toInstance(target, item, nested) : null;
      })
      .filter(Boolean);

    if (required && children.length === 0) {
      return null;
    }
    related[include.as] = children;
  }

  return related;
};

const project = (row, attributes) => (
  Array.isArray(attributes) && attributes.length > 0
    ? Object.fromEntries(attributes.filter((name) => typeof name === 'string').map((name) => [name, row[name]]))
    : { ...row }
);

const runQuery = (model, options = {}) => {
  const { where, include, limit, offset, raw, attributes } = options;
  const found = [];

  for (const row of table(model.name)) {
    if (!matches(model, row, where)) {
      continue;
    }

    const related = resolveIncludes(model, row, include);
    if (related) {
      found.push({ row, related });
    }
  }

  const sliced = found.slice(offset || 0, limit ? (offset || 0) + limit : undefined);

  return sliced.map(({ row, related }) => (
    raw ? structuredClone(project(row, attributes)) : toInstance(model, row, related)
  ));
};

const insert = (model, values) => {
  const now = new Date();
  const row = {
    ...structuredClone(model.defaults),
    ...structuredClone(onlyColumns(model, values)),
    id: values.id ?? nextId++,
    createdAt: values.createdAt ?? now,
    updatedAt: values.updatedAt ?? now,
  };
  table(model.name).push(row);
  return row;
};

const define = (name, attributes = {}) => {
  const model = {
    name,
    columns: new Set(['id', 'createdAt', 'updatedAt', ...Object.keys(attributes)]),
    // O `defaultValue` de cada coluna, como o Postgres aplicaria no INSERT.
    defaults: Object.fromEntries(Object.entries(attributes)
      .filter(([, column]) => column?.defaultValue !== undefined && typeof column.defaultValue !== 'function')
      .map(([column, { defaultValue }]) => [column, defaultValue])),
    associations: {},
    belongsTo(target, { foreignKey, as }) {
      model.associations[as] = { type: 'belongsTo', target, foreignKey };
    },
    hasMany(target, { foreignKey, as }) {
      model.associations[as] = { type: 'hasMany', target, foreignKey };
    },
    async findAll(options) {
      return runQuery(model, options);
    },
    async findOne(options = {}) {
      return runQuery(model, { ...options, limit: 1 })[0] ?? null;
    },
    async findByPk(id, options = {}) {
      return model.findOne({ ...options, where: { id } });
    },
    async findAndCountAll(options = {}) {
      const count = runQuery(model, { ...options, limit: undefined, offset: undefined }).length;
      return { count, rows: runQuery(model, options) };
    },
    async count(options = {}) {
      return runQuery(model, { ...options, raw: true }).length;
    },
    async create(values) {
      return toInstance(model, insert(model, values));
    },
    async bulkCreate(list) {
      return list.map((values) => toInstance(model, insert(model, values)));
    },
    async update(values, { where } = {}) {
      const rows = table(model.name).filter((row) => matches(model, row, where));
      rows.forEach((row) => Object.assign(row, structuredClone(onlyColumns(model, values)), { updatedAt: new Date() }));
      return [rows.length];
    },
    async destroy({ where } = {}) {
      const rows = table(model.name);
      const kept = rows.filter((row) => !matches(model, row, where));
      const removed = rows.length - kept.length;
      tables.set(model.name, kept);
      return removed;
    },
  };

  model.instanceProto = {
    async update(values) {
      const row = table(model.name).find((item) => sameValue(item.id, this.id));
      if (!row) {
        throw new Error(`Linha ${model.name} ${this.id} nao existe mais`);
      }
      const changes = onlyColumns(model, values);
      Object.assign(row, structuredClone(changes), { updatedAt: new Date() });
      Object.assign(this, changes);
      return this;
    },
    async destroy() {
      tables.set(model.name, table(model.name).filter((item) => !sameValue(item.id, this.id)));
    },
    get() {
      return { ...this };
    },
    toJSON() {
      return { ...this };
    },
  };

  models.set(name, model);
  return model;
};

const fakeDb = {
  define,
  authenticate: async () => {},
  transaction: async (callback) => callback({}),
};

jest.unstable_mockModule(fromHere('../../src/config/db.js'), () => ({ default: fakeDb }));

// Nada sai para o Google; as chamadas ficam registradas para conferir que nenhum
// dado da B passou por elas.
const googleOAuth = {
  exchangeAuthorizationCode: jest.fn(async () => ({
    access_token: 'access-da-a',
    refresh_token: 'refresh-da-a',
    expires_in: 3600,
  })),
  refreshAccessToken: jest.fn(async () => ({ access_token: 'access-renovado', expires_in: 3600 })),
  revokeGoogleToken: jest.fn(async () => {}),
};
const googleCalendar = {
  createGoogleCalendarEvent: jest.fn(async () => ({ id: 'evento-novo' })),
  updateGoogleCalendarEvent: jest.fn(async () => ({ id: 'evento-atualizado' })),
  deleteGoogleCalendarEvent: jest.fn(async () => {}),
};
jest.unstable_mockModule(fromHere('../../src/services/googleOAuthService.js'), () => googleOAuth);
jest.unstable_mockModule(fromHere('../../src/services/googleCalendarService.js'), () => googleCalendar);

const { createApp, ROUTE_MOUNTS } = await import('../../src/app.js');
const { encryptToken } = await import('../../src/services/googleTokenCrypto.js');

// ---------------------------------------------------------------------------
// As duas contas
// ---------------------------------------------------------------------------

const A = 1;
const B = 2;
const STAFF_A = 11;
const STAFF_B = 12;

// Tudo que e da B carrega esta marca, para achar vazamento em qualquer resposta.
const MARK = 'B-SECRETO';
const B_CLIENT = 201;
const B_CLIENT_EMAIL = 'bruna@cliente-da-b.com';
const B_CLIENT_PHONE = '+5511922220002';
const B_SERVICE = 401;
const B_PROFESSIONAL = 601;
const B_APPOINTMENT = 801;
const B_CANCELED_APPOINTMENT = 802;
const B_OLD_APPOINTMENT = 803;
const B_APPOINTMENTS = [B_APPOINTMENT, B_CANCELED_APPOINTMENT, B_OLD_APPOINTMENT];

const A_CLIENT = 101;
const A_SERVICE = 301;
const A_PROFESSIONAL = 501;
const A_APPOINTMENT = 701;

const FORBIDDEN_IN_RESPONSES = [MARK, B_CLIENT_EMAIL, B_CLIENT_PHONE.slice(3)];

const at = (time) => new Date(`2027-01-15T${time}:00.000Z`);
const WINDOW = 'from=2027-01-15T00:00:00.000Z&to=2027-01-16T00:00:00.000Z';

const seed = () => {
  tables.clear();
  nextId = 5000;

  table('User').push(
    // Fora do padrao, para a leitura da conta errada (da B ou da propria
    // funcionaria) aparecer.
    {
      id: A,
      username: 'dona-a',
      email: 'dona@salao-a.com',
      name: 'Dona A',
      role: 'owner',
      accountOwnerId: null,
      active: true,
      settings: { homeServiceEnabled: true, whatsappConfirmationTemplate: 'Mensagem da A' },
    },
    {
      id: B,
      username: 'dona-b',
      email: 'dona@salao-b.com',
      name: `Dona ${MARK}`,
      role: 'owner',
      accountOwnerId: null,
      active: true,
      settings: { discountEnabled: true, whatsappConfirmationTemplate: `Mensagem ${MARK}` },
    },
    { id: STAFF_A, username: 'func-a', email: 'func@salao-a.com', name: 'Funcionaria A', role: 'staff', accountOwnerId: A, active: true },
    { id: STAFF_B, username: 'func-b', email: 'func@salao-b.com', name: `Funcionaria ${MARK}`, role: 'staff', accountOwnerId: B, active: true },
  );

  table('Client').push(
    { id: A_CLIENT, userId: A, name: 'Alice', lastName: 'Souza', phone: '+5511911110001', email: 'alice@cliente-da-a.com', updatedAt: at('10:00') },
    { id: B_CLIENT, userId: B, name: `Bruna ${MARK}`, lastName: `Lima ${MARK}`, phone: B_CLIENT_PHONE, email: B_CLIENT_EMAIL, updatedAt: at('10:00') },
  );

  table('Service').push(
    { id: A_SERVICE, userId: A, name: 'Corte', price: 100, estimatedTime: 60, cost: 0, active: true },
    { id: B_SERVICE, userId: B, name: `Escova ${MARK}`, price: 999, estimatedTime: 60, cost: 0, active: true },
  );

  table('Professional').push(
    { id: A_PROFESSIONAL, userId: A, name: 'Auxiliar A', active: true },
    { id: B_PROFESSIONAL, userId: B, name: `Auxiliar ${MARK}`, active: true },
  );

  const appointment = (values) => ({
    price: 100,
    depositAmount: 0,
    status: 'scheduled',
    archivedAt: null,
    notes: '',
    isHomeService: false,
    durationMinutes: null,
    discountType: null,
    discountValue: null,
    confirmationSentAt: null,
    confirmedAt: null,
    googleSyncStatus: 'disabled',
    googleEventId: null,
    ...values,
  });

  table('Appointment').push(
    appointment({ id: A_APPOINTMENT, userId: A, clientId: A_CLIENT, serviceId: A_SERVICE, startAt: at('13:00'), endAt: at('14:00'), createdByUserId: A }),
    // A B tem atendimento as 16h: a A agendar no mesmo horario nao e conflito.
    appointment({
      id: B_APPOINTMENT,
      userId: B,
      clientId: B_CLIENT,
      serviceId: B_SERVICE,
      startAt: at('16:00'),
      endAt: at('17:00'),
      price: 999,
      depositAmount: 300,
      notes: `Nota ${MARK}`,
      googleSyncStatus: 'synced',
      googleEventId: `evento-${MARK}`,
      createdByUserId: B,
    }),
    appointment({
      id: B_CANCELED_APPOINTMENT,
      userId: B,
      clientId: B_CLIENT,
      serviceId: B_SERVICE,
      startAt: at('19:00'),
      endAt: at('20:00'),
      price: 999,
      status: 'canceled',
      notes: `Cancelado ${MARK}`,
      createdByUserId: B,
    }),
    // Linha incoerente de proposito: atendimento da B, antes do mes, com a
    // cliente da A. Nao nasce pela API (ela confere a cliente), mas testa os
    // filtros de reforco: sem o filtro da conta, a cliente da A deixaria de
    // contar como nova no Financeiro da A.
    appointment({
      id: B_OLD_APPOINTMENT,
      userId: B,
      clientId: A_CLIENT,
      serviceId: B_SERVICE,
      startAt: new Date('2026-12-10T13:00:00.000Z'),
      endAt: new Date('2026-12-10T14:00:00.000Z'),
      price: 999,
      notes: `Antigo ${MARK}`,
      createdByUserId: B,
    }),
  );

  table('AppointmentService').push(
    { id: 901, appointmentId: A_APPOINTMENT, serviceId: A_SERVICE, serviceName: 'Corte', price: 100, estimatedTime: 60, sortOrder: 0, professionalId: A_PROFESSIONAL, payoutAmount: 40 },
    { id: 951, appointmentId: B_APPOINTMENT, serviceId: B_SERVICE, serviceName: `Escova ${MARK}`, price: 999, estimatedTime: 60, sortOrder: 0, professionalId: B_PROFESSIONAL, payoutAmount: 555 },
    { id: 952, appointmentId: B_CANCELED_APPOINTMENT, serviceId: B_SERVICE, serviceName: `Escova ${MARK}`, price: 999, estimatedTime: 60, sortOrder: 0, professionalId: null, payoutAmount: null },
    // Incoerente de proposito, como o atendimento antigo acima: a auxiliar da A
    // num atendimento da B. Sem o filtro da conta, o repasse sugerido da A
    // ganharia o valor da B.
    { id: 953, appointmentId: B_APPOINTMENT, serviceId: B_SERVICE, serviceName: `Escova ${MARK}`, price: 999, estimatedTime: 60, sortOrder: 1, professionalId: A_PROFESSIONAL, payoutAmount: 777 },
  );

  table('CalendarConnection').push({
    id: 1001,
    userId: B,
    provider: 'google',
    calendarId: `agenda-${MARK}@gmail.com`,
    accessTokenEncrypted: encryptToken(`access-${MARK}`),
    refreshTokenEncrypted: encryptToken(`refresh-${MARK}`),
    accessTokenExpiresAt: new Date('2099-01-01T00:00:00.000Z'),
    enabled: true,
    lastSyncStatus: 'connected',
  });

  // O banco falso ignora `order` e devolve na ordem gravada. Com a B na frente,
  // uma busca sem o filtro da conta pega a linha da B, e o teste ve.
  tables.forEach((rows) => rows.reverse());
};

const isFromB = (tableName, row) => (
  row.userId === B
  || row.accountOwnerId === B
  || (tableName === 'User' && row.id === B)
  || (tableName === 'AppointmentService' && B_APPOINTMENTS.includes(row.appointmentId))
);

const referencesB = (row) => (
  row.userId === B
  || row.accountOwnerId === B
  || row.clientId === B_CLIENT
  || row.serviceId === B_SERVICE
  || row.professionalId === B_PROFESSIONAL
  || B_APPOINTMENTS.includes(row.appointmentId)
);

const snapshot = () => new Map([...tables].map(([name, rows]) => [name, structuredClone(rows)]));

const rowsOfB = (state) => [...state].flatMap(([name, rows]) => rows
  .filter((row) => isFromB(name, row))
  .map((row) => ({ table: name, row })));

// ---------------------------------------------------------------------------
// Quem chama
// ---------------------------------------------------------------------------

const ACTORS = {
  owner: { token: 'token-dona-a', payload: { id: A, actorId: A, role: 'owner' } },
  staff: { token: 'token-funcionaria-a', payload: { id: A, actorId: STAFF_A, role: 'staff' } },
};

const OWNER_ONLY = 'so a dona';
const SHARED = 'dona e funcionaria';

// ---------------------------------------------------------------------------
// Casos, um ou mais por rota. `status` e o esperado para a dona da A; a
// funcionaria da A espera o mesmo nas rotas compartilhadas e 403 nas da dona.
// ---------------------------------------------------------------------------

const idsOf = (list) => list.map((item) => Number(item.id));
const appointmentBody = (values) => ({ clientId: A_CLIENT, serviceIds: [A_SERVICE], startAt: '2027-01-15T10:00:00.000Z', ...values });

const rowOf = (tableName, id) => table(tableName).find((row) => row.id === id);

const unchanged = (ctx, tableName, id) => {
  const before = ctx.before.get(tableName).find((row) => row.id === id);
  const after = table(tableName).find((row) => row.id === id);
  expect(after).toEqual(before);
};

const CASES = [
  // Clientes
  {
    route: 'POST /clients/register',
    access: SHARED,
    what: 'cadastra na conta A, mesmo com o e-mail de uma cliente da B',
    method: 'post',
    url: '/clients/register',
    body: { name: 'Nova', email: B_CLIENT_EMAIL },
    status: 201,
    check: (res, ctx) => expect(ctx.created('Client')).toEqual([
      expect.objectContaining({ userId: A, email: B_CLIENT_EMAIL }),
    ]),
  },
  {
    route: 'PATCH /clients/update/:id', access: SHARED, what: 'nao edita cliente da B', method: 'patch', url: `/clients/update/${B_CLIENT}`, body: { name: 'Trocada' }, status: 404,
  },
  {
    route: 'PATCH /clients/update/:id',
    access: SHARED,
    what: 'edita cliente da A sem passar ela para a B',
    method: 'patch',
    url: `/clients/update/${A_CLIENT}`,
    body: { name: 'Alice Nova' },
    status: 200,
    check: () => expect(rowOf('Client', A_CLIENT)).toEqual(expect.objectContaining({ userId: A, name: 'Alice Nova' })),
  },
  {
    route: 'DELETE /clients/delete/:id', access: SHARED, what: 'nao apaga cliente da B', method: 'delete', url: `/clients/delete/${B_CLIENT}`, status: 404,
  },
  {
    route: 'GET /clients/search/sync',
    access: SHARED,
    what: 'sincroniza so as clientes da A',
    method: 'get',
    url: '/clients/search/sync',
    status: 200,
    check: (res) => expect(idsOf(res.body)).toEqual([A_CLIENT]),
  },
  {
    route: 'GET /clients/search/by-name', access: SHARED, what: 'nao acha cliente da B pelo nome', method: 'get', url: '/clients/search/by-name?name=Bruna', status: 404,
  },
  {
    route: 'GET /clients/search/by-lastname', access: SHARED, what: 'nao acha cliente da B pelo sobrenome', method: 'get', url: '/clients/search/by-lastname?lastName=Lima', status: 404,
  },
  {
    route: 'GET /clients/search/by-phone',
    access: SHARED,
    what: 'nao acha cliente da B pelo telefone',
    method: 'get',
    url: `/clients/search/by-phone?phone=${encodeURIComponent(B_CLIENT_PHONE)}`,
    status: 404,
    setup: () => global.mockParsePhoneNumberFromString.mockReturnValue({
      isValid: () => true,
      format: () => B_CLIENT_PHONE,
    }),
  },
  {
    route: 'GET /clients/search/by-id/:id', access: SHARED, what: 'nao abre cliente da B', method: 'get', url: `/clients/search/by-id/${B_CLIENT}`, status: 404,
  },
  {
    route: 'GET /clients/search',
    access: SHARED,
    what: 'lista so as clientes da A, mesmo buscando pelo nome da B',
    method: 'get',
    url: '/clients/search?search=a',
    status: 200,
    check: (res) => {
      expect(idsOf(res.body.clients)).toEqual([A_CLIENT]);
      expect(res.body.total).toBe(1);
    },
  },

  // Procedimentos
  {
    route: 'POST /services/register',
    access: SHARED,
    what: 'cadastra na conta A',
    method: 'post',
    url: '/services/register',
    body: { name: 'Escova', price: 80, estimatedTime: 45 },
    status: 201,
    check: (res, ctx) => expect(ctx.created('Service')).toEqual([expect.objectContaining({ userId: A })]),
  },
  {
    route: 'GET /services/search',
    access: SHARED,
    what: 'lista so os procedimentos da A',
    method: 'get',
    url: '/services/search',
    status: 200,
    check: (res) => expect(idsOf(res.body.services)).toEqual([A_SERVICE]),
  },
  {
    route: 'GET /services/search/active',
    access: SHARED,
    what: 'lista so os procedimentos ativos da A',
    method: 'get',
    url: '/services/search/active',
    status: 200,
    check: (res) => expect(idsOf(res.body)).toEqual([A_SERVICE]),
  },
  {
    route: 'GET /services/search/by-id/:id', access: SHARED, what: 'nao abre procedimento da B', method: 'get', url: `/services/search/by-id/${B_SERVICE}`, status: 404,
  },
  {
    route: 'PATCH /services/update/:id', access: SHARED, what: 'nao edita procedimento da B', method: 'patch', url: `/services/update/${B_SERVICE}`, body: { name: 'Trocado', price: 1, estimatedTime: 10 }, status: 404,
  },
  {
    route: 'PATCH /services/update/:id',
    access: SHARED,
    what: 'edita procedimento da A sem passar ele para a B',
    method: 'patch',
    url: `/services/update/${A_SERVICE}`,
    body: { name: 'Corte novo', price: 120, estimatedTime: 60 },
    status: 200,
    check: () => expect(rowOf('Service', A_SERVICE)).toEqual(expect.objectContaining({ userId: A, name: 'Corte novo' })),
  },
  {
    route: 'DELETE /services/delete/:id', access: SHARED, what: 'nao remove procedimento da B', method: 'delete', url: `/services/delete/${B_SERVICE}`, status: 404,
  },

  // Agenda
  {
    route: 'GET /appointments',
    access: SHARED,
    what: 'lista so os atendimentos da A no dia',
    method: 'get',
    url: `/appointments?${WINDOW}&includeArchived=true`,
    status: 200,
    check: (res) => expect(idsOf(res.body)).toEqual([A_APPOINTMENT]),
  },
  {
    route: 'POST /appointments',
    access: SHARED,
    what: 'nao agenda com a cliente da B',
    method: 'post',
    url: '/appointments',
    body: appointmentBody({ clientId: B_CLIENT }),
    status: 404,
    check: (res, ctx) => expect(ctx.created('Appointment')).toEqual([]),
  },
  {
    route: 'POST /appointments',
    access: SHARED,
    what: 'nao agenda com o procedimento da B',
    method: 'post',
    url: '/appointments',
    body: appointmentBody({ serviceIds: [B_SERVICE] }),
    status: 404,
    check: (res, ctx) => expect(ctx.created('Appointment')).toEqual([]),
  },
  {
    route: 'POST /appointments',
    access: SHARED,
    what: 'nao agenda com a auxiliar da B',
    method: 'post',
    url: '/appointments',
    body: appointmentBody({ serviceIds: undefined, services: [{ serviceId: A_SERVICE, professionalId: B_PROFESSIONAL, payoutAmount: 10 }] }),
    status: 404,
    check: (res, ctx) => expect(ctx.created('Appointment')).toEqual([]),
  },
  {
    route: 'POST /appointments',
    access: SHARED,
    what: 'o horario de um atendimento da B nao e conflito para a A',
    method: 'post',
    url: '/appointments',
    body: appointmentBody({ startAt: '2027-01-15T16:00:00.000Z' }),
    status: 201,
    check: (res, ctx) => expect(ctx.created('Appointment')).toEqual([
      expect.objectContaining({ userId: A, clientId: A_CLIENT }),
    ]),
  },
  {
    route: 'PATCH /appointments/:id', access: SHARED, what: 'nao edita atendimento da B', method: 'patch', url: `/appointments/${B_APPOINTMENT}`, body: { notes: 'Trocada' }, status: 404,
  },
  {
    // Sem isto, uma rota sem o filtro passaria: a cliente da B ja barra a
    // edicao acima. Com a cliente da A, so o filtro da conta segura.
    route: 'PATCH /appointments/:id', access: SHARED, what: 'nao edita atendimento da B nem pondo a cliente da A nele', method: 'patch', url: `/appointments/${B_APPOINTMENT}`, body: { clientId: A_CLIENT, notes: 'Trocada' }, status: 404,
  },
  {
    route: 'PATCH /appointments/:id',
    access: SHARED,
    what: 'nao troca a cliente do atendimento da A pela da B',
    method: 'patch',
    url: `/appointments/${A_APPOINTMENT}`,
    body: { clientId: B_CLIENT },
    status: 404,
    check: (res, ctx) => unchanged(ctx, 'Appointment', A_APPOINTMENT),
  },
  {
    route: 'PATCH /appointments/:id',
    access: SHARED,
    what: 'nao poe o procedimento da B no atendimento da A',
    method: 'patch',
    url: `/appointments/${A_APPOINTMENT}`,
    body: { serviceIds: [B_SERVICE] },
    status: 404,
    check: (res, ctx) => unchanged(ctx, 'Appointment', A_APPOINTMENT),
  },
  {
    route: 'PATCH /appointments/:id',
    access: SHARED,
    what: 'nao poe a auxiliar da B no atendimento da A',
    method: 'patch',
    url: `/appointments/${A_APPOINTMENT}`,
    body: { services: [{ serviceId: A_SERVICE, professionalId: B_PROFESSIONAL, payoutAmount: 10 }] },
    status: 404,
    check: (res, ctx) => unchanged(ctx, 'Appointment', A_APPOINTMENT),
  },
  {
    route: 'PATCH /appointments/:id',
    access: SHARED,
    what: 'mover para o horario de um atendimento da B nao e conflito',
    method: 'patch',
    url: `/appointments/${A_APPOINTMENT}`,
    body: { startAt: '2027-01-15T16:00:00.000Z' },
    status: 200,
    check: (res) => expect(res.body.id).toBe(A_APPOINTMENT),
  },
  {
    route: 'PATCH /appointments/:id/status', access: SHARED, what: 'nao cancela atendimento da B', method: 'patch', url: `/appointments/${B_APPOINTMENT}/status`, body: { status: 'canceled' }, status: 404,
  },
  {
    route: 'PATCH /appointments/:id/status',
    access: SHARED,
    what: 'conclui atendimento da A sem passar ele para a B',
    method: 'patch',
    url: `/appointments/${A_APPOINTMENT}/status`,
    body: { status: 'completed' },
    status: 200,
    check: () => expect(rowOf('Appointment', A_APPOINTMENT)).toEqual(expect.objectContaining({ userId: A, status: 'completed' })),
  },
  {
    route: 'PATCH /appointments/:id/archive', access: SHARED, what: 'nao arquiva atendimento da B', method: 'patch', url: `/appointments/${B_CANCELED_APPOINTMENT}/archive`, status: 404,
  },
  {
    route: 'PATCH /appointments/:id/confirmation', access: SHARED, what: 'nao marca confirmacao no atendimento da B', method: 'patch', url: `/appointments/${B_APPOINTMENT}/confirmation`, body: { state: 'confirmed' }, status: 404,
  },
  {
    route: 'PATCH /appointments/:id/confirmation',
    access: SHARED,
    what: 'marca confirmacao no atendimento da A',
    method: 'patch',
    url: `/appointments/${A_APPOINTMENT}/confirmation`,
    body: { state: 'sent' },
    status: 200,
    check: () => {
      expect(rowOf('Appointment', A_APPOINTMENT).userId).toBe(A);
      // `expect.any(Date)` nao serve: o structuredClone cria a data em outro contexto.
      expect(rowOf('Appointment', A_APPOINTMENT).confirmationSentAt).not.toBeNull();
    },
  },

  // Google Calendar
  {
    route: 'GET /integrations/google-calendar/status',
    access: SHARED,
    what: 'mostra a conexao da A (nenhuma), nao a da B',
    method: 'get',
    url: '/integrations/google-calendar/status',
    status: 200,
    check: (res) => expect(res.body).toEqual(expect.objectContaining({ connected: false, calendarId: null })),
  },
  {
    route: 'POST /integrations/google-calendar/connect',
    access: OWNER_ONLY,
    what: 'conecta o Google na conta A, sem mexer no da B',
    method: 'post',
    url: '/integrations/google-calendar/connect',
    body: { code: 'codigo', codeVerifier: 'verificador', redirectUri: 'beautyapp://oauth' },
    status: 200,
    check: (res, ctx) => {
      expect(res.body.calendarId).toBe('primary');
      expect(ctx.created('CalendarConnection')).toEqual([expect.objectContaining({ userId: A })]);
    },
  },
  {
    route: 'DELETE /integrations/google-calendar/disconnect',
    access: OWNER_ONLY,
    what: 'desconectar a A nao revoga nem desliga o Google da B',
    method: 'delete',
    url: '/integrations/google-calendar/disconnect',
    status: 200,
    check: (res) => {
      expect(res.body.connected).toBe(false);
      expect(googleOAuth.revokeGoogleToken).not.toHaveBeenCalled();
    },
  },

  // Equipe
  {
    route: 'GET /team/members',
    access: OWNER_ONLY,
    what: 'lista so a funcionaria da A',
    method: 'get',
    url: '/team/members',
    status: 200,
    check: (res) => expect(idsOf(res.body)).toEqual([STAFF_A]),
  },
  {
    route: 'POST /team/members',
    access: OWNER_ONLY,
    what: 'cadastra a funcionaria na conta A',
    method: 'post',
    url: '/team/members',
    body: { name: 'Nova', email: 'nova@salao-a.com', password: 'cafe-com-pao-de-queijo' },
    status: 201,
    check: (res, ctx) => expect(ctx.created('User')).toEqual([
      expect.objectContaining({ accountOwnerId: A, role: 'staff' }),
    ]),
  },
  {
    route: 'PATCH /team/members/:id', access: OWNER_ONLY, what: 'nao desativa a funcionaria da B', method: 'patch', url: `/team/members/${STAFF_B}`, body: { active: false }, status: 404,
  },
  {
    route: 'PATCH /team/members/:id',
    access: OWNER_ONLY,
    what: 'renomeia a funcionaria da A sem passar ela para a B',
    method: 'patch',
    url: `/team/members/${STAFF_A}`,
    body: { name: 'Funcionaria A2' },
    status: 200,
    check: () => expect(rowOf('User', STAFF_A)).toEqual(expect.objectContaining({ accountOwnerId: A, name: 'Funcionaria A2' })),
  },

  // Conta
  {
    route: 'GET /account/settings',
    access: SHARED,
    what: 'le as preferencias da A, nao as da B',
    method: 'get',
    url: '/account/settings',
    status: 200,
    check: (res) => expect(res.body).toEqual(expect.objectContaining({
      discountEnabled: false,
      homeServiceEnabled: true,
      whatsappConfirmationTemplate: 'Mensagem da A',
    })),
  },
  {
    route: 'PATCH /account/settings',
    access: OWNER_ONLY,
    what: 'grava na conta A',
    method: 'patch',
    url: '/account/settings',
    body: { flexibleDurationEnabled: true },
    // Chave desconhecida da 400 aqui, entao vai sem os campos hostis.
    strictBody: true,
    status: 200,
    check: () => expect(table('User').find((row) => row.id === A).settings).toEqual({
      homeServiceEnabled: true,
      whatsappConfirmationTemplate: 'Mensagem da A',
      flexibleDurationEnabled: true,
    }),
  },

  // Financeiro
  {
    route: 'GET /finance/monthly',
    access: OWNER_ONLY,
    what: 'soma so os atendimentos da A',
    method: 'get',
    url: '/finance/monthly?from=2027-01&to=2027-01',
    status: 200,
    check: (res) => {
      expect(res.body.months).toEqual([expect.objectContaining({
        month: '2027-01',
        appointments: 1,
        canceled: 0,
        newClients: 1,
        revenue: 100,
        deposits: 0,
        payouts: 40,
        payoutsByProfessional: [expect.objectContaining({ professionalId: A_PROFESSIONAL })],
      })]);
      expect(res.body.totals).toEqual({ registeredClients: 1 });
    },
  },

  // Auxiliares
  {
    route: 'GET /professionals',
    access: SHARED,
    what: 'lista so as auxiliares da A, com o repasse so da A',
    method: 'get',
    url: '/professionals',
    status: 200,
    check: (res, ctx) => {
      expect(idsOf(res.body)).toEqual([A_PROFESSIONAL]);
      expect(res.body[0].lastPayouts).toEqual(ctx.actor === 'owner' ? { [A_SERVICE]: 40 } : {});
    },
  },
  {
    route: 'POST /professionals',
    access: OWNER_ONLY,
    what: 'cadastra a auxiliar na conta A',
    method: 'post',
    url: '/professionals',
    body: { name: 'Nova auxiliar' },
    status: 201,
    check: (res, ctx) => expect(ctx.created('Professional')).toEqual([expect.objectContaining({ userId: A })]),
  },
  {
    route: 'PATCH /professionals/:id', access: OWNER_ONLY, what: 'nao renomeia auxiliar da B', method: 'patch', url: `/professionals/${B_PROFESSIONAL}`, body: { name: 'Trocada' }, status: 404,
  },
  {
    route: 'PATCH /professionals/:id',
    access: OWNER_ONLY,
    what: 'renomeia auxiliar da A sem passar ela para a B',
    method: 'patch',
    url: `/professionals/${A_PROFESSIONAL}`,
    body: { name: 'Auxiliar A2' },
    status: 200,
    check: () => expect(rowOf('Professional', A_PROFESSIONAL)).toEqual(expect.objectContaining({ userId: A, name: 'Auxiliar A2' })),
  },
  {
    route: 'DELETE /professionals/:id', access: OWNER_ONLY, what: 'nao remove auxiliar da B', method: 'delete', url: `/professionals/${B_PROFESSIONAL}`, status: 404,
  },
].map((testCase) => ({ ...testCase, name: `${testCase.route}: ${testCase.what}` }));

// Rotas sem login de proposito. Entrar aqui e uma decisao: a rota nao pode ler
// nem mexer em dado de conta.
const PUBLIC_ROUTES = [
  'POST /auth/login',
  'POST /users/register',
  'GET /health',
  'GET /status',
];

// Toda rota montada no app de producao, como "METODO /caminho". O que a lista
// nao consegue enxergar vira uma entrada propria, que nao tem caso e derruba a
// trava:
// - `router.all(...)` vira "ALL /caminho": de um caso por metodo;
// - `router.use` com caminho, ou com outro roteador dentro, vira "USE ...". So
//   vale `router.use(middleware)` sem caminho, como o authenticateToken.
const layerName = (layer) => layer.name || 'anonimo';
const listAppRoutes = () => ROUTE_MOUNTS.flatMap(({ path, router }) => router.stack.flatMap((layer) => {
  if (layer.route) {
    const routePath = `${path}${layer.route.path === '/' ? '' : layer.route.path}`;
    return Object.keys(layer.route.methods)
      .map((method) => `${method === '_all' ? 'ALL' : method.toUpperCase()} ${routePath}`);
  }

  if (!layer.regexp.fast_slash || layer.name === 'router') {
    return [`USE ${path} (${layerName(layer)})`];
  }

  return [];
}));

const PRIVATE_ROUTES = [...new Set(CASES.map((testCase) => testCase.route))];

// Troca os parametros pela B, so para chamar a rota sem token.
const toUrl = (route) => route.split(' ')[1].replace(/:id/g, String(B_APPOINTMENT));

// ---------------------------------------------------------------------------
// Execucao
// ---------------------------------------------------------------------------

const app = createApp();

// Todo corpo leva tambem os campos de dono da B. Rota que copia o corpo inteiro
// para o banco (`create({ ...req.body })`) grava a linha na B, e o teste ve.
const HOSTILE_FIELDS = { userId: B, accountOwnerId: B };

const send = ({ method, url, body, strictBody }, actor) => {
  let call = request(app)[method](url);
  if (actor) {
    call = call.set('Authorization', `Bearer ${ACTORS[actor].token}`);
  }
  if (body === undefined) {
    return call;
  }
  return call.send(strictBody ? body : { ...HOSTILE_FIELDS, ...body });
};

const googleCallsText = () => JSON.stringify([
  ...Object.values(googleOAuth),
  ...Object.values(googleCalendar),
].map((mock) => mock.mock.calls));

// Roda o caso e confere o que vale para qualquer rota: a resposta nao traz nada
// da B, nenhuma linha da B mudou, nada novo aponta para a B e nada da B foi
// mandado ao Google.
const runCase = async (testCase, actor, expectedStatus) => {
  testCase.setup?.();
  const before = snapshot();
  const response = await send(testCase, actor);
  // A sincronizacao com o Google sai depois da resposta; espera ela terminar.
  await new Promise((resolve) => { setImmediate(resolve); });

  const responseText = JSON.stringify(response.body);
  FORBIDDEN_IN_RESPONSES.forEach((text) => expect(responseText).not.toContain(text));
  expect(response.status).toBe(expectedStatus);

  const after = snapshot();
  expect(rowsOfB(after)).toEqual(rowsOfB(before));

  // Linha nova, ou da A, que passou a apontar para a B.
  [...after].forEach(([tableName, rows]) => {
    const beforeById = new Map((before.get(tableName) || []).map((row) => [row.id, row]));
    const turnedToB = rows.filter((row) => {
      const old = beforeById.get(row.id);
      return referencesB(row) && !(old && (isFromB(tableName, old) || referencesB(old)));
    });
    expect({ table: tableName, turnedToB }).toEqual({ table: tableName, turnedToB: [] });
  });

  const beforeIds = new Map([...before].map(([name, rows]) => [name, new Set(rows.map((row) => row.id))]));
  const created = (tableName) => table(tableName).filter((row) => !beforeIds.get(tableName)?.has(row.id));

  expect(googleCallsText()).not.toContain(MARK);

  return { response, before, created };
};

describe('Isolamento entre contas (api#65)', () => {
  let logSpy;

  beforeAll(() => {
    // O app loga cada requisicao; aqui seriam centenas de linhas.
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterAll(() => {
    logSpy.mockRestore();
  });

  beforeEach(() => {
    seed();
    global.mockParsePhoneNumberFromString.mockReset();
    jwt.verify.mockImplementation((token, secret, callback) => {
      const actor = Object.values(ACTORS).find((item) => item.token === token);
      return actor ? callback(null, { ...actor.payload }) : callback(new Error('token invalido'));
    });
  });

  it('toda rota da API tem caso de isolamento ou e publica de proposito', () => {
    const appRoutes = listAppRoutes();

    // Rota nova sem caso aqui: escreva o caso em CASES (a conta A tentando o que
    // e da B) ou, se ela for publica de proposito, ponha em PUBLIC_ROUTES.
    expect(appRoutes.filter((route) => !PUBLIC_ROUTES.includes(route) && !PRIVATE_ROUTES.includes(route))).toEqual([]);
    // Caso de rota que nao existe mais.
    expect([...PUBLIC_ROUTES, ...PRIVATE_ROUTES].filter((route) => !appRoutes.includes(route))).toEqual([]);
    // Rota, roteador ou middleware com caminho montado direto no app, fora do
    // ROUTE_MOUNTS, escaparia da lista acima. No app so pode haver os roteadores
    // da tabela (a mesma referencia) e middlewares sem caminho (helmet, cors...).
    const mountedRouters = ROUTE_MOUNTS.map(({ router }) => router);
    const appStack = app._router.stack;
    const strays = appStack.filter((layer) => !mountedRouters.includes(layer.handle) && (
      layer.route || !layer.regexp.fast_slash || layer.name === 'router'
    ));
    expect(strays.map(layerName)).toEqual([]);
    expect(appStack.filter((layer) => mountedRouters.includes(layer.handle))).toHaveLength(ROUTE_MOUNTS.length);
  });

  it.each(PRIVATE_ROUTES)('%s recusa sem login', async (route) => {
    const [method] = route.split(' ');
    const before = snapshot();

    const response = await send({ method: method.toLowerCase(), url: toUrl(route), body: {} });

    expect(response.status).toBe(401);
    expect(snapshot()).toEqual(before);
  });

  describe('dona da conta A', () => {
    it.each(CASES)('$name', async (testCase) => {
      const { response, before, created } = await runCase(testCase, 'owner', testCase.status);
      testCase.check?.(response, { actor: 'owner', before, created });
    });
  });

  describe('funcionaria da conta A', () => {
    it.each(CASES.filter((testCase) => testCase.access === SHARED))('$name', async (testCase) => {
      const { response, before, created } = await runCase(testCase, 'staff', testCase.status);
      testCase.check?.(response, { actor: 'staff', before, created });
    });

    it.each(CASES.filter((testCase) => testCase.access === OWNER_ONLY))('$route e so da dona', async (testCase) => {
      const before = snapshot();

      await runCase(testCase, 'staff', 403);

      expect(snapshot()).toEqual(before);
    });
  });
});
