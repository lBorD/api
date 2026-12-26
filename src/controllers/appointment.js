import { Op } from 'sequelize';
import sequelize from '../config/db.js';
import Appointment from '../models/Appointment.js';
import AppointmentService from '../models/AppointmentService.js';
import Client from '../models/Client.js';
import Professional from '../models/Professional.js';
import Service from '../models/Service.js';
import User from '../models/User.js';
import {
  getInitialGoogleSyncStatus,
  queueAppointmentGoogleSync,
} from '../services/googleCalendarSyncService.js';
import { getActorId, getDisplayName, isStaff } from '../utils/account.js';
import { loadLastPayouts } from '../utils/lastPayouts.js';
import {
  buildDiscountPayload,
  calculateDiscountedTotal,
  discountExceedsSubtotal,
  getStoredDiscount,
  parseDiscountInput,
  toCents,
} from '../utils/appointmentDiscount.js';
import { formatServiceNames } from '../utils/serviceNames.js';

const ALLOWED_STATUS = ['scheduled', 'canceled', 'completed'];
// Situacao da confirmacao pelo WhatsApp (api#85), derivada das duas datas.
const CONFIRMATION_STATES = ['not_sent', 'sent', 'confirmed'];
const DEFAULT_DEPOSIT_RATE = 0.3;
const MAX_DURATION_MINUTES = 12 * 60;
const MAX_SERVICES_PER_APPOINTMENT = 20;

if (typeof Appointment?.belongsTo === 'function') {
  if (!Appointment.associations || !Appointment.associations.client) {
    Appointment.belongsTo(Client, { foreignKey: 'clientId', as: 'client' });
  }

  if (!Appointment.associations || !Appointment.associations.service) {
    Appointment.belongsTo(Service, { foreignKey: 'serviceId', as: 'service' });
  }

  if (!Appointment.associations || !Appointment.associations.createdBy) {
    Appointment.belongsTo(User, { foreignKey: 'createdByUserId', as: 'createdBy' });
  }

  if (!Appointment.associations || !Appointment.associations.updatedBy) {
    Appointment.belongsTo(User, { foreignKey: 'updatedByUserId', as: 'updatedBy' });
  }
}

if (typeof Appointment?.hasMany === 'function') {
  if (!Appointment.associations || !Appointment.associations.services) {
    Appointment.hasMany(AppointmentService, { foreignKey: 'appointmentId', as: 'services' });
  }
}

if (typeof AppointmentService?.belongsTo === 'function') {
  if (!AppointmentService.associations || !AppointmentService.associations.appointment) {
    AppointmentService.belongsTo(Appointment, { foreignKey: 'appointmentId', as: 'appointment' });
  }

  if (!AppointmentService.associations || !AppointmentService.associations.service) {
    AppointmentService.belongsTo(Service, { foreignKey: 'serviceId', as: 'service' });
  }

  if (!AppointmentService.associations || !AppointmentService.associations.professional) {
    AppointmentService.belongsTo(Professional, { foreignKey: 'professionalId', as: 'professional' });
  }
}

const parseUtcDate = (value) => {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const parseCurrency = (value, fallback = 0) => {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }

  const normalizedValue = typeof value === 'string' ? value.replace(',', '.') : value;
  const parsed = Number(normalizedValue);
  return Number.isNaN(parsed) ? null : parsed;
};

const roundCurrency = (value = 0) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

const calculateDefaultDepositAmount = (price = 0) => roundCurrency(Number(price || 0) * DEFAULT_DEPOSIT_RATE);

const getModelValue = (item, key) => {
  if (!item) {
    return undefined;
  }

  if (typeof item.get === 'function') {
    return item.get(key);
  }

  return item[key];
};

const getServiceSource = (data = {}) => (
  data.serviceIds
  ?? data['serviceIds[]']
  ?? data.services
  ?? data.serviceId
);

const hasServiceSelection = (data = {}) => getServiceSource(data) !== undefined;

const flattenServiceIds = (value) => {
  if (value === null || value === undefined || value === '') {
    return [];
  }

  if (Array.isArray(value)) {
    return value.flatMap(flattenServiceIds);
  }

  if (typeof value === 'string' && value.includes(',')) {
    return value.split(',').flatMap(flattenServiceIds);
  }

  if (typeof value === 'object') {
    return flattenServiceIds(value.serviceId ?? value.id);
  }

  return [value];
};

// Repeticao e permitida (api#81): `[7, 7]` sao duas ocorrencias do servico 7,
// cada uma com a sua linha, o seu preco e a sua duracao. A ordem enviada e a
// ordem de exibicao.
const normalizeServiceIds = (data = {}, fallbackServiceId = null) => {
  const source = getServiceSource(data) ?? fallbackServiceId;
  const rawIds = flattenServiceIds(source);
  const serviceIds = [];

  for (const rawId of rawIds) {
    const serviceId = Number(rawId);

    if (!Number.isInteger(serviceId) || serviceId <= 0) {
      return null;
    }

    serviceIds.push(serviceId);
  }

  return serviceIds;
};

// Antes da repeticao, o teto era o tamanho do catalogo. Agora precisa ser
// explicito, para um `[7, 7, ...]` gigante nao virar milhares de linhas.
const exceedsServiceLimit = (serviceIds) => serviceIds.length > MAX_SERVICES_PER_APPOINTMENT;
const SERVICE_LIMIT_ERROR = `Limite de ${MAX_SERVICES_PER_APPOINTMENT} servicos por agendamento.`;

const loadServicesByIds = async (userId, serviceIds) => {
  const services = await Service.findAll({
    where: {
      id: { [Op.in]: serviceIds },
      userId,
      active: true,
    },
  });

  const servicesById = new Map(services.map((service) => [Number(service.id), service]));
  const orderedServices = serviceIds.map((serviceId) => servicesById.get(Number(serviceId)));

  return orderedServices.every(Boolean) ? orderedServices : null;
};

// A usuaria encurta ou estica um atendimento conforme a cliente, sem mexer no
// cadastro do servico. `null` e o padrao: a soma do estimatedTime dos servicos.
const isValidDurationMinutes = (value) => (
  value === null
  || (Number.isInteger(value) && value > 0 && value <= MAX_DURATION_MINUTES)
);

// `undefined` = nao enviado (no PATCH, preserva o atual). So aceita booleano:
// "true" em texto ou 1 viram 400 em vez de marcar o atendimento por engano.
const parseHomeServiceInput = (value) => {
  if (value === undefined) {
    return { isHomeService: undefined };
  }

  if (typeof value !== 'boolean') {
    return { error: 'isHomeService deve ser verdadeiro ou falso.' };
  }

  return { isHomeService: value };
};

const calculateEndAt = (startAt, minutes) => new Date(startAt.getTime() + minutes * 60 * 1000);

const calculateServicesTotals = (services) => services.reduce((totals, service) => ({
  price: totals.price + Number(service.price || 0),
  estimatedTime: totals.estimatedTime + Number(service.estimatedTime || 0),
}), { price: 0, estimatedTime: 0 });

// Teto do DECIMAL(10, 2) da coluna.
const MAX_PAYOUT_AMOUNT = 99999999.99;
const PROFESSIONAL_NOT_FOUND_ERROR = 'Auxiliar nao encontrada ou removida.';
const KEEP_ASSIGNMENT = Object.freeze({ keep: true });

// Quem faz cada ocorrencia e o repasse dela (api#51), na mesma ordem dos ids.
// So o item em objeto com a chave `professionalId` decide:
// - `professionalId: null` e a dona, sem repasse;
// - um id e uma auxiliar, e o repasse em R$ e obrigatorio (0 vale).
// Id puro (`serviceIds`, ou app de antes das auxiliares) mantem o que a linha
// ja tinha, para uma edicao de horario nao apagar quem fazia.
//
// `serverPayout` (funcionaria): repasse e assunto da dona (decisao de
// 2026-12-25). A funcionaria escolhe so quem faz; o valor que ela mandar e
// ignorado, e o servidor decide em `resolveAssignments`/`fillSuggestedPayouts`.
const parseServiceAssignments = (data, serviceCount, { serverPayout = false } = {}) => {
  const source = getServiceSource(data);
  const isObjectList = Array.isArray(source)
    && source.length === serviceCount
    && source.every((item) => item && typeof item === 'object' && !Array.isArray(item));

  if (!isObjectList) {
    return { assignments: Array(serviceCount).fill(KEEP_ASSIGNMENT) };
  }

  const assignments = [];
  for (const item of source) {
    if (!Object.prototype.hasOwnProperty.call(item, 'professionalId')) {
      assignments.push(KEEP_ASSIGNMENT);
    } else if (item.professionalId === null) {
      assignments.push({ professionalId: null, payoutAmount: null });
    } else {
      const professionalId = Number(item.professionalId);
      if (!Number.isInteger(professionalId) || professionalId <= 0) {
        return { error: 'professionalId invalido.' };
      }

      if (serverPayout) {
        assignments.push({ professionalId, payoutAmount: null, serverPayout: true });
        continue;
      }

      const payoutAmount = parseCurrency(item.payoutAmount, null);
      if (payoutAmount === null || payoutAmount < 0 || payoutAmount > MAX_PAYOUT_AMOUNT) {
        return { error: 'Informe o repasse da auxiliar em R$ (0 ou mais).' };
      }

      assignments.push({ professionalId, payoutAmount: roundCurrency(payoutAmount) });
    }
  }

  return { assignments };
};

// Junta o que foi pedido com o que a linha ja tinha. Auxiliar escolhida agora
// precisa estar ativa; a que ja estava na linha pode ter sido removida depois,
// e o atendimento continua editavel com ela.
const resolveAssignments = (assignments, pairedSnapshots = []) => assignments.map((assignment, index) => {
  const snapshot = pairedSnapshots[index]?.snapshot || null;

  if (assignment.keep) {
    return {
      professionalId: snapshot?.professionalId ?? null,
      payoutAmount: snapshot?.payoutAmount ?? null,
      needsActiveCheck: false,
    };
  }

  const isSameAsStored = assignment.professionalId !== null
    && Number(snapshot?.professionalId) === assignment.professionalId;

  // Funcionaria: a mesma auxiliar mantem o repasse que a dona gravou; auxiliar
  // nova recebe o ultimo repasse dela naquele servico (fillSuggestedPayouts).
  if (assignment.serverPayout) {
    return {
      professionalId: assignment.professionalId,
      payoutAmount: isSameAsStored ? (snapshot?.payoutAmount ?? null) : null,
      needsActiveCheck: !isSameAsStored,
      needsSuggestedPayout: !isSameAsStored,
    };
  }

  return {
    ...assignment,
    needsActiveCheck: assignment.professionalId !== null && !isSameAsStored,
  };
});

// Completa o repasse que a funcionaria nao informa: o ultimo valor da auxiliar
// naquele servico. Sem historico, fica sem valor (null) e a dona completa
// depois; o app dela mostra "Falta o repasse" ao abrir o atendimento.
const fillSuggestedPayouts = async (userId, assignments, serviceIds) => {
  const ids = [...new Set(assignments
    .filter((assignment) => assignment.needsSuggestedPayout)
    .map((assignment) => assignment.professionalId))];

  if (ids.length === 0) {
    return assignments;
  }

  const lastPayouts = await loadLastPayouts(ids, userId);

  return assignments.map((assignment, index) => {
    if (!assignment.needsSuggestedPayout) {
      return assignment;
    }

    const suggestion = lastPayouts.get(assignment.professionalId)?.[String(serviceIds[index])];
    return { ...assignment, payoutAmount: suggestion ?? null };
  });
};

// `attributes` explicito: alem de enxuto, e o que separa esta busca da do
// catalogo de servicos nos testes, que compartilham o mesmo dublê de model.
const hasInvalidProfessional = async (userId, resolvedAssignments) => {
  const ids = [...new Set(resolvedAssignments
    .filter((assignment) => assignment.needsActiveCheck)
    .map((assignment) => assignment.professionalId))];

  if (ids.length === 0) {
    return false;
  }

  const found = await Professional.findAll({
    where: { id: { [Op.in]: ids }, userId, active: true },
    attributes: ['id'],
  });
  const foundIds = new Set(found.map((item) => Number(item.id)));

  return ids.some((id) => !foundIds.has(id));
};

const buildAppointmentServiceRows = (appointmentId, services, assignments = []) => services.map((service, index) => ({
  appointmentId,
  serviceId: service.id,
  serviceName: service.name,
  price: service.price,
  estimatedTime: service.estimatedTime,
  sortOrder: index,
  professionalId: assignments[index]?.professionalId ?? null,
  payoutAmount: assignments[index]?.professionalId ? assignments[index].payoutAmount : null,
}));

// O snapshot de cada linha do agendamento, na ordem de exibicao. O mesmo
// servico pode aparecer mais de uma vez, e cada ocorrencia tem o seu.
const loadAppointmentServiceSnapshots = async (appointmentId) => {
  const appointmentServices = await AppointmentService.findAll({
    where: { appointmentId },
    order: [['sortOrder', 'ASC'], ['id', 'ASC']],
  });

  return appointmentServices.map((item) => ({
    id: Number(item.serviceId),
    name: item.serviceName,
    price: item.price,
    estimatedTime: item.estimatedTime,
    professionalId: item.professionalId ? Number(item.professionalId) : null,
    payoutAmount: item.payoutAmount ?? null,
  }));
};

// Pareia cada servico enviado com um snapshot ainda nao usado do mesmo servico,
// na ordem. Com `[7, 7]` gravado e `[7, 7, 7]` enviado, as duas primeiras
// ocorrencias mantem o preco congelado e so a terceira e nova. Com `[7]`
// enviado, fica a primeira.
const pairServicesWithSnapshots = (serviceIds, snapshots) => {
  const unusedById = new Map();

  snapshots.forEach((snapshot) => {
    const queue = unusedById.get(snapshot.id) || [];
    queue.push(snapshot);
    unusedById.set(snapshot.id, queue);
  });

  return serviceIds.map((serviceId) => {
    const id = Number(serviceId);

    return { id, snapshot: unusedById.get(id)?.shift() || null };
  });
};

// Preco e duracao ficam congelados no momento em que o servico entra no
// agendamento: editar horario, cliente ou observacao nao pode re-estampar a
// tabela de precos de hoje. Por isso o catalogo vivo e consultado somente para
// as ocorrencias que ainda nao estao no agendamento - o que tambem mantem
// editavel um agendamento cujo servico ja saiu do catalogo.
//
// Com `refreshPrices` a usuaria esta adotando de proposito o reajuste neste
// agendamento, entao o catalogo passa a valer para todos os ids. Servico que
// saiu do catalogo continua vindo do snapshot: adotar um reajuste nao pode
// tornar o agendamento ineditavel.
const resolveServicesForUpdate = async (userId, serviceIds, snapshots, refreshPrices = false) => {
  const occurrences = pairServicesWithSnapshots(serviceIds, snapshots);
  const addedIds = occurrences
    .filter((occurrence) => !occurrence.snapshot)
    .map((occurrence) => occurrence.id);
  const catalogIds = refreshPrices ? serviceIds : addedIds;

  let catalogById = new Map();
  if (catalogIds.length > 0) {
    const catalogServices = await Service.findAll({
      where: {
        id: { [Op.in]: catalogIds },
        userId,
        active: true,
      },
    });

    catalogById = new Map(catalogServices.map((service) => [Number(service.id), service]));
  }

  // Id novo que o catalogo nao conhece continua sendo erro: nao da para agendar
  // um servico que a usuaria nao oferece mais.
  if (addedIds.some((serviceId) => !catalogById.has(Number(serviceId)))) {
    return null;
  }

  const resolvedServices = occurrences.map(({ id, snapshot }) => (
    refreshPrices
      ? catalogById.get(id) || snapshot
      : snapshot || catalogById.get(id)
  ));

  return resolvedServices.every(Boolean) ? resolvedServices : null;
};

const normalizeAppointmentServicesForPayload = (appointment) => {
  const appointmentServices = Array.isArray(appointment.services)
    ? [...appointment.services].sort((a, b) => Number(getModelValue(a, 'sortOrder') || 0) - Number(getModelValue(b, 'sortOrder') || 0))
    : [];
  const services = appointmentServices
    .map((item) => {
      const serviceId = Number(getModelValue(item, 'serviceId'));

      if (!serviceId) {
        return null;
      }

      const name = getModelValue(item, 'serviceName') || getModelValue(item, 'name') || null;
      const professionalId = Number(getModelValue(item, 'professionalId')) || null;
      const professional = getModelValue(item, 'professional');
      const payoutAmount = getModelValue(item, 'payoutAmount');

      return {
        id: serviceId,
        serviceId,
        name,
        serviceName: name,
        price: Number(getModelValue(item, 'price') || 0),
        estimatedTime: Number(getModelValue(item, 'estimatedTime') || 0),
        // Quem faz (api#51): `null` e a dona. O nome vem mesmo de auxiliar ja
        // removida, para o historico continuar dizendo quem fez.
        professionalId,
        professional: professionalId
          ? { id: professionalId, name: getModelValue(professional, 'name') || null }
          : null,
        payoutAmount: professionalId && payoutAmount !== null && payoutAmount !== undefined
          ? Number(payoutAmount)
          : null,
      };
    })
    .filter(Boolean);

  if (services.length > 0) {
    return services;
  }

  if (!appointment.serviceId) {
    return [];
  }

  const legacyName = appointment.service?.name || null;

  return [{
    id: Number(appointment.serviceId),
    serviceId: Number(appointment.serviceId),
    name: legacyName,
    serviceName: legacyName,
    price: Number(appointment.price || 0),
    estimatedTime: Number(appointment.service?.estimatedTime || 0),
    professionalId: null,
    professional: null,
    payoutAmount: null,
  }];
};

// Soma dos repasses das auxiliares no atendimento, em centavos para nao
// acumular erro de ponto flutuante.
const calculatePayoutTotal = (services) => services.reduce(
  (totalCents, service) => totalCents + toCents(service.payoutAmount || 0),
  0,
) / 100;

const toAuthorPayload = (user) => (
  user ? { id: user.id, name: getDisplayName(user) } : null
);

const toIsoOrNull = (value) => (value ? new Date(value).toISOString() : null);

const getConfirmationStatus = (appointment) => {
  if (appointment.confirmedAt) {
    return 'confirmed';
  }

  return appointment.confirmationSentAt ? 'sent' : 'not_sent';
};

// O que gravar para levar a confirmacao ate `state`. "Desfazer" no app e so
// pedir a situacao anterior.
const buildConfirmationChanges = (appointment, state, now) => {
  if (state === 'not_sent') {
    return { confirmationSentAt: null, confirmedAt: null };
  }

  if (state === 'sent') {
    // Desfazer o "Confirmou" mantem a hora em que a mensagem saiu. Fora isso,
    // e um envio (ou um "Enviar de novo"), e vale a hora de agora.
    const isUndoingConfirmation = Boolean(appointment.confirmedAt && appointment.confirmationSentAt);

    return {
      confirmationSentAt: isUndoingConfirmation ? appointment.confirmationSentAt : now,
      confirmedAt: null,
    };
  }

  // Confirmada. A cliente pode ter confirmado sem a mensagem ter saido pelo
  // app; a hora do envio fica como estava.
  return {
    confirmationSentAt: appointment.confirmationSentAt ?? null,
    confirmedAt: appointment.confirmedAt ?? now,
  };
};

// `hidePayout` (funcionaria): sem o repasse de cada linha e sem o total, que
// junto com o preco mostraria a margem da dona (decisao de 2026-12-25). Quem
// faz continua indo, para ela ver e escolher.
const toPayload = (appointment, { hidePayout = false } = {}) => {
  const fullServices = normalizeAppointmentServicesForPayload(appointment);
  const services = hidePayout
    ? fullServices.map(({ payoutAmount, ...service }) => service)
    : fullServices;
  const serviceIds = services.map((service) => service.serviceId);
  const serviceName = formatServiceNames(services.map((service) => service.name));
  const startAt = new Date(appointment.startAt);
  const endAt = new Date(appointment.endAt);
  const hasCustomDuration = appointment.durationMinutes !== null && appointment.durationMinutes !== undefined;
  const subtotal = roundCurrency(Number(appointment.price || 0));
  const discount = getStoredDiscount(appointment);

  return {
    id: appointment.id,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    // Duracao efetiva, ajustada ou derivada: o endAt ja foi gravado com ela.
    durationMinutes: Math.round((endAt.getTime() - startAt.getTime()) / (60 * 1000)),
    hasCustomDuration,
    clientId: appointment.clientId,
    // Para a confirmacao pelo WhatsApp (api#85). Vem como foi cadastrado; o
    // app valida e monta o link.
    clientPhone: appointment.client?.phone || null,
    serviceId: serviceIds[0] || appointment.serviceId,
    serviceIds,
    services,
    clientName: appointment.client?.name || null,
    serviceName: serviceName || appointment.service?.name || null,
    // `price` segue sendo a soma dos servicos, por compatibilidade com app
    // antigo; o que a cliente paga e o `total`.
    price: Number(appointment.price),
    subtotal,
    discount: buildDiscountPayload(subtotal, discount),
    total: calculateDiscountedTotal(subtotal, discount),
    // O que vai para as auxiliares (api#51). O desconto sai so da parte da
    // dona, entao o repasse nao muda com ele.
    ...(hidePayout ? {} : { payoutTotal: calculatePayoutTotal(services) }),
    depositAmount: appointment.depositAmount !== null && appointment.depositAmount !== undefined
      ? Number(appointment.depositAmount)
      : 0,
    status: appointment.status,
    isHomeService: appointment.isHomeService === true,
    archivedAt: appointment.archivedAt ? new Date(appointment.archivedAt).toISOString() : null,
    confirmationStatus: getConfirmationStatus(appointment),
    confirmationSentAt: toIsoOrNull(appointment.confirmationSentAt),
    confirmedAt: toIsoOrNull(appointment.confirmedAt),
    notes: appointment.notes || '',
    googleEventId: appointment.googleEventId || null,
    googleCalendarId: appointment.googleCalendarId || null,
    googleSyncStatus: appointment.googleSyncStatus,
    lastSyncedAt: appointment.lastSyncedAt ? new Date(appointment.lastSyncedAt).toISOString() : null,
    syncError: appointment.syncError || null,
    createdBy: toAuthorPayload(appointment.createdBy),
    updatedBy: toAuthorPayload(appointment.updatedBy),
  };
};

const findConflict = async ({ userId, startAt, endAt, excludeId = null }) => {
  const where = {
    userId,
    status: { [Op.ne]: 'canceled' },
    archivedAt: null,
    startAt: { [Op.lt]: endAt },
    endAt: { [Op.gt]: startAt },
  };

  if (excludeId) {
    where.id = { [Op.ne]: excludeId };
  }

  return Appointment.findOne({ where });
};

const appointmentIncludes = [
  { model: Client, as: 'client', attributes: ['id', 'name', 'lastName', 'phone'] },
  { model: Service, as: 'service', attributes: ['id', 'name', 'estimatedTime'] },
  {
    model: AppointmentService,
    as: 'services',
    attributes: [
      'id', 'serviceId', 'serviceName', 'price', 'estimatedTime', 'sortOrder',
      'professionalId', 'payoutAmount',
    ],
    include: [{ model: Professional, as: 'professional', attributes: ['id', 'name'] }],
  },
  { model: User, as: 'createdBy', attributes: ['id', 'name', 'username'] },
  { model: User, as: 'updatedBy', attributes: ['id', 'name', 'username'] },
];

const loadAppointmentWithRelations = async (id, userId) => Appointment.findOne({
  where: { id, userId },
  include: appointmentIncludes,
});

class AppointmentController {
  static getUserId(req) {
    return req.user?.id;
  }

  static async listAppointments(req, res) {
    try {
      const userId = AppointmentController.getUserId(req);
      const { from, to, includeArchived } = req.query;

      const fromDate = parseUtcDate(from);
      const toDate = parseUtcDate(to);

      if (!fromDate || !toDate || fromDate >= toDate) {
        return res.status(400).json({ error: 'Parametros from/to invalidos. Use ISO-8601 UTC.' });
      }

      const where = {
        userId,
        startAt: { [Op.lt]: toDate },
        endAt: { [Op.gt]: fromDate },
      };

      if (includeArchived !== 'true') {
        where.archivedAt = null;
      }

      const appointments = await Appointment.findAll({
        where,
        include: appointmentIncludes,
        order: [['startAt', 'ASC']],
      });

      return res.status(200).json(appointments.map((item) => toPayload(item, { hidePayout: isStaff(req.user) })));
    } catch (error) {
      console.error('Erro ao listar agendamentos:', error);
      return res.status(500).json({ error: 'Erro ao listar agendamentos.' });
    }
  }

  static async createAppointment(req, res) {
    try {
      const userId = AppointmentController.getUserId(req);
      const {
        clientId,
        startAt,
        notes = '',
      } = req.body;
      const { depositAmount } = req.body;

      const serviceIds = normalizeServiceIds(req.body);

      if (!clientId || !startAt || !serviceIds || serviceIds.length === 0) {
        return res.status(400).json({ error: 'Campos obrigatorios: clientId, serviceIds, startAt.' });
      }

      if (exceedsServiceLimit(serviceIds)) {
        return res.status(400).json({ error: SERVICE_LIMIT_ERROR });
      }

      const { assignments: requestedAssignments, error: assignmentError } = parseServiceAssignments(
        req.body,
        serviceIds.length,
        { serverPayout: isStaff(req.user) },
      );
      if (assignmentError) {
        return res.status(400).json({ error: assignmentError });
      }
      let assignments = resolveAssignments(requestedAssignments);

      const parsedStartAt = parseUtcDate(startAt);
      if (!parsedStartAt) {
        return res.status(400).json({ error: 'startAt invalido. Use ISO-8601 UTC.' });
      }

      const hasDepositAmount = depositAmount !== undefined && depositAmount !== null && depositAmount !== '';
      const parsedDepositAmount = hasDepositAmount ? parseCurrency(depositAmount, 0) : null;

      if (hasDepositAmount && (parsedDepositAmount === null || parsedDepositAmount < 0)) {
        return res.status(400).json({ error: 'depositAmount invalido.' });
      }

      const durationMinutes = req.body.durationMinutes ?? null;
      if (!isValidDurationMinutes(durationMinutes)) {
        return res.status(400).json({ error: `durationMinutes invalido. Use minutos inteiros entre 1 e ${MAX_DURATION_MINUTES}.` });
      }

      const { discount: requestedDiscount, error: discountError } = parseDiscountInput(req.body.discount);
      if (discountError) {
        return res.status(400).json({ error: discountError });
      }
      const discount = requestedDiscount ?? null;

      const { isHomeService, error: homeServiceError } = parseHomeServiceInput(req.body.isHomeService);
      if (homeServiceError) {
        return res.status(400).json({ error: homeServiceError });
      }

      const [client, services] = await Promise.all([
        Client.findOne({ where: { id: clientId, userId } }),
        loadServicesByIds(userId, serviceIds),
      ]);

      if (!client) {
        return res.status(404).json({ error: 'Cliente nao encontrado para este usuario.' });
      }

      if (!services) {
        return res.status(404).json({ error: 'Um ou mais servicos nao foram encontrados/ativos para este usuario.' });
      }

      if (await hasInvalidProfessional(userId, assignments)) {
        return res.status(404).json({ error: PROFESSIONAL_NOT_FOUND_ERROR });
      }
      assignments = await fillSuggestedPayouts(userId, assignments, serviceIds);

      const totals = calculateServicesTotals(services);
      if (totals.estimatedTime <= 0) {
        return res.status(400).json({ error: 'A duracao total dos servicos deve ser maior que zero.' });
      }

      if (discountExceedsSubtotal(totals.price, discount)) {
        return res.status(400).json({ error: 'O desconto nao pode ser maior que o valor dos servicos.' });
      }

      const total = calculateDiscountedTotal(totals.price, discount);
      const parsedEndAt = calculateEndAt(parsedStartAt, durationMinutes ?? totals.estimatedTime);
      // Em centavos, como o Postgres grava: validar 66,665 e gravar 66,67 deixaria
      // o agendamento ineditavel na proxima edicao.
      const appointmentDepositAmount = roundCurrency(parsedDepositAmount ?? calculateDefaultDepositAmount(total));

      if (discount && toCents(appointmentDepositAmount) > toCents(total)) {
        return res.status(400).json({ error: 'O sinal nao pode ser maior que o total com desconto.' });
      }

      const allowConflict = req.body.allowConflict === true;

      const conflict = await findConflict({
        userId,
        startAt: parsedStartAt,
        endAt: parsedEndAt,
      });

      if (conflict && !allowConflict) {
        return res.status(409).json({ error: 'Conflito de horario com outro agendamento.' });
      }

      const googleSyncStatus = await getInitialGoogleSyncStatus(userId);

      const appointment = await sequelize.transaction(async (transaction) => {
        const createdAppointment = await Appointment.create({
          userId,
          clientId,
          serviceId: services[0].id,
          startAt: parsedStartAt,
          endAt: parsedEndAt,
          durationMinutes,
          discountType: discount?.type ?? null,
          discountValue: discount?.value ?? null,
          price: totals.price,
          depositAmount: appointmentDepositAmount,
          status: 'scheduled',
          isHomeService: isHomeService ?? false,
          notes,
          source: 'app',
          googleSyncStatus,
          syncError: null,
          createdByUserId: getActorId(req),
        }, { transaction });

        await AppointmentService.bulkCreate(
          buildAppointmentServiceRows(createdAppointment.id, services, assignments),
          { transaction },
        );

        return createdAppointment;
      });

      const created = await loadAppointmentWithRelations(appointment.id, userId);
      if (created.googleSyncStatus === 'pending') {
        queueAppointmentGoogleSync({ appointment: created, userId, action: 'upsert' });
      }

      return res.status(201).json(toPayload(created, { hidePayout: isStaff(req.user) }));
    } catch (error) {
      console.error('Erro ao criar agendamento:', error);
      return res.status(500).json({ error: 'Erro ao criar agendamento.' });
    }
  }

  static async updateAppointment(req, res) {
    try {
      const userId = AppointmentController.getUserId(req);
      const { id } = req.params;

      const appointment = await Appointment.findOne({ where: { id, userId, archivedAt: null } });
      if (!appointment) {
        return res.status(404).json({ error: 'Agendamento nao encontrado.' });
      }

      const nextClientId = req.body.clientId ?? appointment.clientId;
      const nextStartAt = req.body.startAt ? parseUtcDate(req.body.startAt) : new Date(appointment.startAt);

      if (!nextStartAt) {
        return res.status(400).json({ error: 'startAt invalido. Use ISO-8601 UTC.' });
      }

      const parsedDepositAmount = req.body.depositAmount !== undefined
        ? parseCurrency(req.body.depositAmount, Number(appointment.depositAmount || 0))
        : Number(appointment.depositAmount || 0);

      if (parsedDepositAmount === null || parsedDepositAmount < 0) {
        return res.status(400).json({ error: 'depositAmount invalido.' });
      }

      // Em centavos, como o Postgres grava (ver createAppointment).
      const depositAmount = roundCurrency(parsedDepositAmount);

      // Ausente preserva o ajuste: editar so a observacao nao pode devolver o
      // atendimento a duracao padrao. `null` explicito e que volta ao padrao.
      const durationMinutes = req.body.durationMinutes !== undefined
        ? req.body.durationMinutes
        : (appointment.durationMinutes ?? null);

      if (!isValidDurationMinutes(durationMinutes)) {
        return res.status(400).json({ error: `durationMinutes invalido. Use minutos inteiros entre 1 e ${MAX_DURATION_MINUTES}.` });
      }

      // Mesma regra da duracao: ausente preserva o desconto, `null` remove.
      const { discount: requestedDiscount, error: discountError } = parseDiscountInput(req.body.discount);
      if (discountError) {
        return res.status(400).json({ error: discountError });
      }
      const discount = requestedDiscount === undefined
        ? getStoredDiscount(appointment)
        : requestedDiscount;

      // Mesma regra: ausente preserva a marcacao de domicilio.
      const { isHomeService: requestedHomeService, error: homeServiceError } = parseHomeServiceInput(
        req.body.isHomeService,
      );
      if (homeServiceError) {
        return res.status(400).json({ error: homeServiceError });
      }
      const isHomeService = requestedHomeService ?? (appointment.isHomeService === true);

      const snapshots = await loadAppointmentServiceSnapshots(appointment.id);
      const currentServiceIds = snapshots.length > 0
        ? snapshots.map((snapshot) => snapshot.id)
        : normalizeServiceIds({}, appointment.serviceId);

      const serviceIds = hasServiceSelection(req.body)
        ? normalizeServiceIds(req.body)
        : currentServiceIds;

      if (!serviceIds || serviceIds.length === 0) {
        return res.status(400).json({ error: 'Informe ao menos um servico.' });
      }

      if (exceedsServiceLimit(serviceIds)) {
        return res.status(400).json({ error: SERVICE_LIMIT_ERROR });
      }

      // Mesmo pareamento do preco: a ocorrencia que ja existia traz quem fazia.
      const { assignments: requestedAssignments, error: assignmentError } = parseServiceAssignments(
        req.body,
        serviceIds.length,
        { serverPayout: isStaff(req.user) },
      );
      if (assignmentError) {
        return res.status(400).json({ error: assignmentError });
      }
      let assignments = resolveAssignments(
        requestedAssignments,
        pairServicesWithSnapshots(serviceIds, snapshots),
      );

      const refreshPrices = req.body.refreshPrices === true;

      const [client, services] = await Promise.all([
        Client.findOne({ where: { id: nextClientId, userId } }),
        resolveServicesForUpdate(userId, serviceIds, snapshots, refreshPrices),
      ]);

      if (!client) {
        return res.status(404).json({ error: 'Cliente nao encontrado para este usuario.' });
      }

      if (!services) {
        return res.status(404).json({ error: 'Um ou mais servicos nao foram encontrados/ativos para este usuario.' });
      }

      if (await hasInvalidProfessional(userId, assignments)) {
        return res.status(404).json({ error: PROFESSIONAL_NOT_FOUND_ERROR });
      }
      assignments = await fillSuggestedPayouts(userId, assignments, serviceIds);

      const totals = calculateServicesTotals(services);
      if (totals.estimatedTime <= 0) {
        return res.status(400).json({ error: 'A duracao total dos servicos deve ser maior que zero.' });
      }

      // Com o preco de hoje ou outros servicos, o % acompanha a soma nova. O
      // desconto em R$ fica como esta, e se passar da soma a edicao e recusada
      // em vez de gerar total negativo.
      if (discountExceedsSubtotal(totals.price, discount)) {
        return res.status(400).json({ error: 'O desconto nao pode ser maior que o valor dos servicos.' });
      }

      if (discount && toCents(depositAmount) > toCents(calculateDiscountedTotal(totals.price, discount))) {
        return res.status(400).json({ error: 'O sinal nao pode ser maior que o total com desconto.' });
      }

      const nextEndAt = calculateEndAt(nextStartAt, durationMinutes ?? totals.estimatedTime);
      const allowConflict = req.body.allowConflict === true;

      const conflict = await findConflict({
        userId,
        startAt: nextStartAt,
        endAt: nextEndAt,
        excludeId: appointment.id,
      });

      if (conflict && !allowConflict) {
        return res.status(409).json({ error: 'Conflito de horario com outro agendamento.' });
      }

      const googleSyncStatus = await getInitialGoogleSyncStatus(userId);

      // A mensagem de confirmacao ja enviada citava o horario e a cliente de
      // antes: mudar qualquer um dos dois volta para "nao enviada" (api#85).
      const isConfirmationOutdated = (
        nextStartAt.getTime() !== new Date(appointment.startAt).getTime()
        || Number(nextClientId) !== Number(appointment.clientId)
      );

      await sequelize.transaction(async (transaction) => {
        await appointment.update({
          ...(isConfirmationOutdated ? { confirmationSentAt: null, confirmedAt: null } : {}),
          clientId: nextClientId,
          serviceId: services[0].id,
          startAt: nextStartAt,
          endAt: nextEndAt,
          durationMinutes,
          discountType: discount?.type ?? null,
          discountValue: discount?.value ?? null,
          price: totals.price,
          depositAmount,
          isHomeService,
          notes: req.body.notes !== undefined ? req.body.notes : appointment.notes,
          googleSyncStatus,
          syncError: null,
          updatedByUserId: getActorId(req),
        }, { transaction });

        await AppointmentService.destroy({
          where: { appointmentId: appointment.id },
          transaction,
        });

        await AppointmentService.bulkCreate(
          buildAppointmentServiceRows(appointment.id, services, assignments),
          { transaction },
        );
      });

      const updated = await loadAppointmentWithRelations(appointment.id, userId);
      if (updated.googleSyncStatus === 'pending') {
        queueAppointmentGoogleSync({ appointment: updated, userId, action: 'upsert' });
      }

      return res.status(200).json(toPayload(updated, { hidePayout: isStaff(req.user) }));
    } catch (error) {
      console.error('Erro ao atualizar agendamento:', error);
      return res.status(500).json({ error: 'Erro ao atualizar agendamento.' });
    }
  }

  static async updateAppointmentStatus(req, res) {
    try {
      const userId = AppointmentController.getUserId(req);
      const { id } = req.params;
      const { status } = req.body;

      if (!ALLOWED_STATUS.includes(status)) {
        return res.status(400).json({ error: `Status invalido. Use: ${ALLOWED_STATUS.join(', ')}` });
      }

      const appointment = await Appointment.findOne({ where: { id, userId, archivedAt: null } });
      if (!appointment) {
        return res.status(404).json({ error: 'Agendamento nao encontrado.' });
      }

      const shouldSyncStatus = status === 'canceled' || status === 'scheduled';
      const googleSyncStatus = shouldSyncStatus
        ? await getInitialGoogleSyncStatus(userId)
        : appointment.googleSyncStatus;
      const updateValues = { status, updatedByUserId: getActorId(req) };

      if (shouldSyncStatus) {
        updateValues.googleSyncStatus = googleSyncStatus;
        updateValues.syncError = null;
      }

      await appointment.update(updateValues);

      const updated = await loadAppointmentWithRelations(appointment.id, userId);
      if (shouldSyncStatus && updated.googleSyncStatus === 'pending') {
        queueAppointmentGoogleSync({
          appointment: updated,
          userId,
          action: status === 'canceled' ? 'cancel' : 'upsert',
        });
      }

      return res.status(200).json(toPayload(updated, { hidePayout: isStaff(req.user) }));
    } catch (error) {
      console.error('Erro ao atualizar status:', error);
      return res.status(500).json({ error: 'Erro ao atualizar status do agendamento.' });
    }
  }

  static async archiveAppointment(req, res) {
    try {
      const userId = AppointmentController.getUserId(req);
      const { id } = req.params;
      const appointment = await Appointment.findOne({ where: { id, userId } });

      if (!appointment) {
        return res.status(404).json({ error: 'Agendamento nao encontrado.' });
      }

      if (appointment.status !== 'canceled') {
        return res.status(409).json({ error: 'Somente atendimentos cancelados podem ser removidos da agenda.' });
      }

      if (!appointment.archivedAt) {
        await appointment.update({ archivedAt: new Date(), updatedByUserId: getActorId(req) });
      }

      const archived = await loadAppointmentWithRelations(appointment.id, userId);
      return res.status(200).json(toPayload(archived, { hidePayout: isStaff(req.user) }));
    } catch (error) {
      console.error('Erro ao arquivar agendamento:', error);
      return res.status(500).json({ error: 'Erro ao remover o agendamento da agenda.' });
    }
  }

  // Envio assistido pelo WhatsApp (api#85): o app abre a conversa com a
  // mensagem pronta e registra aqui o que a dona fez. Nao e edicao do
  // atendimento: nao mexe em quem alterou nem dispara a sincronizacao do Google.
  static async updateAppointmentConfirmation(req, res) {
    try {
      const userId = AppointmentController.getUserId(req);
      const { id } = req.params;
      const { state } = req.body || {};

      if (!CONFIRMATION_STATES.includes(state)) {
        return res.status(400).json({ error: `Situacao invalida. Use: ${CONFIRMATION_STATES.join(', ')}` });
      }

      const appointment = await Appointment.findOne({ where: { id, userId, archivedAt: null } });
      if (!appointment) {
        return res.status(404).json({ error: 'Agendamento nao encontrado.' });
      }

      if (appointment.status !== 'scheduled') {
        return res.status(409).json({ error: 'Somente atendimentos agendados podem ser confirmados.' });
      }

      await appointment.update(buildConfirmationChanges(appointment, state, new Date()));

      const updated = await loadAppointmentWithRelations(appointment.id, userId);
      return res.status(200).json(toPayload(updated, { hidePayout: isStaff(req.user) }));
    } catch (error) {
      console.error('Erro ao atualizar confirmacao:', error);
      return res.status(500).json({ error: 'Erro ao atualizar a confirmacao do agendamento.' });
    }
  }

}

export default AppointmentController;
