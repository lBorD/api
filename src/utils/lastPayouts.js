import { Op } from 'sequelize';
import Appointment from '../models/Appointment.js';
import AppointmentService from '../models/AppointmentService.js';

// A mesma ligacao que o controller de agendamentos declara; repetida aqui para
// a busca nao depender da ordem em que os modulos carregam.
if (typeof AppointmentService?.belongsTo === 'function'
  && !AppointmentService.associations?.appointment) {
  AppointmentService.belongsTo(Appointment, { foreignKey: 'appointmentId', as: 'appointment' });
}

// Teto da varredura do ultimo repasse: basta para uma agenda de salao e nao
// deixa a consulta crescer sem limite com os anos.
const LAST_PAYOUT_SCAN_LIMIT = 1000;

// Ultimo repasse de cada auxiliar em cada servico (api#51), como
// Map<professionalId, { [serviceId]: valor }>.
//
// O "ultimo" e o do atendimento mais recente pela data, sem os cancelados. Nao
// da para usar o id da linha: as linhas de um agendamento sao recriadas a cada
// edicao, e corrigir um atendimento antigo faria a sugestao voltar para o valor
// antigo. A primeira linha vista de cada par auxiliar/servico vale.
export const loadLastPayouts = async (professionalIds, userId) => {
  if (professionalIds.length === 0) {
    return new Map();
  }

  const rows = await AppointmentService.findAll({
    where: {
      professionalId: { [Op.in]: professionalIds },
      payoutAmount: { [Op.ne]: null },
    },
    attributes: ['id', 'professionalId', 'serviceId', 'payoutAmount'],
    include: [{
      model: Appointment,
      as: 'appointment',
      attributes: [],
      required: true,
      where: { userId, status: { [Op.ne]: 'canceled' } },
    }],
    order: [
      [{ model: Appointment, as: 'appointment' }, 'startAt', 'DESC'],
      ['id', 'DESC'],
    ],
    limit: LAST_PAYOUT_SCAN_LIMIT,
    raw: true,
  });

  const byProfessional = new Map();
  rows.forEach((row) => {
    const professionalId = Number(row.professionalId);
    const payouts = byProfessional.get(professionalId) || {};
    const serviceKey = String(row.serviceId);

    if (payouts[serviceKey] === undefined) {
      payouts[serviceKey] = Number(row.payoutAmount);
    }

    byProfessional.set(professionalId, payouts);
  });

  return byProfessional;
};
