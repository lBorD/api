import { Op } from 'sequelize';
import Appointment from '../models/Appointment.js';
import AppointmentService from '../models/AppointmentService.js';
import Client from '../models/Client.js';
import Professional from '../models/Professional.js';
import {
  calculateDiscountedTotal,
  getStoredDiscount,
  toCents,
} from '../utils/appointmentDiscount.js';
import {
  BUSINESS_TIME_ZONE,
  addMonths,
  countMonths,
  formatMonthKey,
  getMonthKeyOf,
  getMonthStart,
  parseMonthKey,
} from '../utils/zonedMonth.js';

export const MAX_MONTHS = 36;

const isCanceled = (row) => row.status === 'canceled';

const centsToCurrency = (cents) => cents / 100;

const buildEmptyMonth = (month) => ({
  month,
  revenueCents: 0,
  depositCents: 0,
  appointments: 0,
  canceled: 0,
  clientIds: new Set(),
  newClients: 0,
  payoutCents: 0,
  payoutsByProfessional: new Map(),
});

// Quanto cada auxiliar tem a receber no mes, da maior para a menor.
const toProfessionalPayouts = (bucket, namesById) => [...bucket.payoutsByProfessional.entries()]
  .map(([professionalId, { cents, services }]) => ({
    professionalId,
    name: namesById.get(professionalId) || null,
    amount: centsToCurrency(cents),
    services,
  }))
  .sort((first, second) => second.amount - first.amount);

const toMonthPayload = (bucket, namesById = new Map()) => ({
  month: bucket.month,
  // O que a cliente paga: a soma dos servicos ja com o desconto, a mesma conta
  // do `total` de cada agendamento.
  revenue: centsToCurrency(bucket.revenueCents),
  // Repasses das auxiliares (api#51). Nao e dinheiro da dona; o desconto sai
  // so da parte dela, entao `ownerRevenue` = faturamento - repasses.
  payouts: centsToCurrency(bucket.payoutCents),
  ownerRevenue: centsToCurrency(bucket.revenueCents - bucket.payoutCents),
  payoutsByProfessional: toProfessionalPayouts(bucket, namesById),
  appointments: bucket.appointments,
  canceled: bucket.canceled,
  averageTicket: bucket.appointments > 0
    ? centsToCurrency(Math.round(bucket.revenueCents / bucket.appointments))
    : 0,
  clientsServed: bucket.clientIds.size,
  newClients: bucket.newClients,
  deposits: centsToCurrency(bucket.depositCents),
});

// Clientes que ja tinham atendimento antes do periodo: nao contam como novas.
const loadReturningClientIds = async (userId, clientIds, rangeStart) => {
  if (clientIds.length === 0) {
    return new Set();
  }

  const rows = await Appointment.findAll({
    where: {
      userId,
      clientId: { [Op.in]: clientIds },
      status: { [Op.ne]: 'canceled' },
      startAt: { [Op.lt]: rangeStart },
    },
    attributes: ['clientId'],
    group: ['clientId'],
    raw: true,
  });

  return new Set(rows.map((row) => row.clientId));
};

// Linhas de auxiliar dos atendimentos validos do periodo (api#51). Cancelado
// ja ficou de fora antes de chegar aqui, entao o repasse dele nao conta.
const loadPayoutRows = async (appointmentIds) => {
  if (appointmentIds.length === 0) {
    return [];
  }

  return AppointmentService.findAll({
    where: {
      appointmentId: { [Op.in]: appointmentIds },
      professionalId: { [Op.ne]: null },
    },
    attributes: ['appointmentId', 'professionalId', 'payoutAmount'],
    raw: true,
  });
};

// Inclui auxiliar removida: o repasse do mes em que ela trabalhou continua
// sendo dela.
const loadProfessionalNames = async (userId, professionalIds) => {
  if (professionalIds.length === 0) {
    return new Map();
  }

  const professionals = await Professional.findAll({
    where: { id: { [Op.in]: professionalIds }, userId },
    attributes: ['id', 'name'],
    raw: true,
  });

  return new Map(professionals.map((item) => [Number(item.id), item.name]));
};

class FinanceController {
  // GET /finance/monthly?from=YYYY-MM&to=YYYY-MM (api#76). Um item por mes, no
  // fuso de Sao Paulo. Cancelado fica fora do faturamento e e contado a parte;
  // `scheduled` e `completed` entram, entao o numero nao depende de a dona
  // marcar cada atendimento como concluido.
  static async getMonthlySummary(req, res) {
    try {
      const userId = req.user?.id;
      const from = parseMonthKey(req.query.from);
      const to = parseMonthKey(req.query.to);

      if (!from || !to) {
        return res.status(400).json({ error: 'Parametros from/to invalidos. Use YYYY-MM.' });
      }

      const monthCount = countMonths(from, to);
      if (monthCount < 1) {
        return res.status(400).json({ error: 'O mes inicial deve ser anterior ou igual ao final.' });
      }

      if (monthCount > MAX_MONTHS) {
        return res.status(400).json({ error: `Consulte no maximo ${MAX_MONTHS} meses por vez.` });
      }

      const rangeStart = getMonthStart(from);
      const rangeEnd = getMonthStart(addMonths(to, 1));

      const buckets = new Map();
      for (let index = 0; index < monthCount; index += 1) {
        const month = formatMonthKey(addMonths(from, index));
        buckets.set(month, buildEmptyMonth(month));
      }

      const [rows, registeredClients] = await Promise.all([
        Appointment.findAll({
          where: {
            userId,
            startAt: { [Op.gte]: rangeStart, [Op.lt]: rangeEnd },
          },
          attributes: [
            'id', 'clientId', 'startAt', 'status', 'price',
            'discountType', 'discountValue', 'depositAmount',
          ],
          order: [['startAt', 'ASC']],
          raw: true,
        }),
        Client.count({ where: { userId } }),
      ]);

      const activeRows = [];
      rows.forEach((row) => {
        const bucket = buckets.get(getMonthKeyOf(row.startAt));
        if (!bucket) {
          return;
        }

        if (isCanceled(row)) {
          bucket.canceled += 1;
          return;
        }

        bucket.appointments += 1;
        bucket.revenueCents += toCents(calculateDiscountedTotal(row.price, getStoredDiscount(row)));
        bucket.depositCents += toCents(row.depositAmount);
        bucket.clientIds.add(row.clientId);
        activeRows.push({ row, bucket });
      });

      const clientIds = [...new Set(activeRows.map(({ row }) => row.clientId))];
      const returningClientIds = await loadReturningClientIds(userId, clientIds, rangeStart);

      // As linhas vem em ordem de data: o primeiro atendimento de cada cliente
      // nova marca o mes em que ela chegou.
      const countedClientIds = new Set(returningClientIds);
      activeRows.forEach(({ row, bucket }) => {
        if (!countedClientIds.has(row.clientId)) {
          countedClientIds.add(row.clientId);
          bucket.newClients += 1;
        }
      });

      const bucketByAppointmentId = new Map(activeRows.map(({ row, bucket }) => [Number(row.id), bucket]));
      const payoutRows = await loadPayoutRows([...bucketByAppointmentId.keys()]);
      payoutRows.forEach((payoutRow) => {
        const bucket = bucketByAppointmentId.get(Number(payoutRow.appointmentId));
        const professionalId = Number(payoutRow.professionalId);
        if (!bucket || !professionalId) {
          return;
        }

        const cents = toCents(payoutRow.payoutAmount);
        const current = bucket.payoutsByProfessional.get(professionalId) || { cents: 0, services: 0 };
        bucket.payoutCents += cents;
        bucket.payoutsByProfessional.set(professionalId, {
          cents: current.cents + cents,
          services: current.services + 1,
        });
      });

      const professionalIds = [...new Set(payoutRows
        .map((payoutRow) => Number(payoutRow.professionalId))
        .filter(Boolean))];
      const namesById = await loadProfessionalNames(userId, professionalIds);

      return res.status(200).json({
        timeZone: BUSINESS_TIME_ZONE,
        from: formatMonthKey(from),
        to: formatMonthKey(to),
        months: [...buckets.values()].map((bucket) => toMonthPayload(bucket, namesById)),
        totals: { registeredClients },
      });
    } catch (error) {
      console.error('Erro ao montar o resumo financeiro:', error);
      return res.status(500).json({ error: 'Erro ao montar o resumo financeiro.' });
    }
  }
}

export default FinanceController;
