import { Op } from 'sequelize';
import Appointment from '../models/Appointment.js';
import Client from '../models/Client.js';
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
});

const toMonthPayload = (bucket) => ({
  month: bucket.month,
  // O que a cliente paga: a soma dos servicos ja com o desconto, a mesma conta
  // do `total` de cada agendamento.
  revenue: centsToCurrency(bucket.revenueCents),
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

      return res.status(200).json({
        timeZone: BUSINESS_TIME_ZONE,
        from: formatMonthKey(from),
        to: formatMonthKey(to),
        months: [...buckets.values()].map(toMonthPayload),
        totals: { registeredClients },
      });
    } catch (error) {
      console.error('Erro ao montar o resumo financeiro:', error);
      return res.status(500).json({ error: 'Erro ao montar o resumo financeiro.' });
    }
  }
}

export default FinanceController;
