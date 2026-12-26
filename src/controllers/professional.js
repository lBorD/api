import { Op } from 'sequelize';
import Appointment from '../models/Appointment.js';
import AppointmentService from '../models/AppointmentService.js';
import Professional from '../models/Professional.js';

// A mesma ligacao que o controller de agendamentos declara; repetida aqui para
// a busca do ultimo repasse nao depender da ordem em que os modulos carregam.
if (typeof AppointmentService?.belongsTo === 'function'
  && !AppointmentService.associations?.appointment) {
  AppointmentService.belongsTo(Appointment, { foreignKey: 'appointmentId', as: 'appointment' });
}

// Cadastro das auxiliares (api#51): so o nome. O repasse e escolhido no
// agendamento, e a sugestao vem do ultimo valor usado (decisao de 2026-12-03).
export const MAX_PROFESSIONAL_NAME_LENGTH = 80;

// Teto da varredura do ultimo repasse: basta para uma agenda de salao e nao
// deixa a listagem crescer sem limite com os anos.
const LAST_PAYOUT_SCAN_LIMIT = 1000;

const parseName = (value) => {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

  if (!name) {
    return { error: 'Informe o nome da auxiliar.' };
  }

  if (name.length > MAX_PROFESSIONAL_NAME_LENGTH) {
    return { error: `O nome vai até ${MAX_PROFESSIONAL_NAME_LENGTH} letras.` };
  }

  return { name };
};

const toPayload = (professional, lastPayouts = {}) => ({
  id: professional.id,
  name: professional.name,
  active: professional.active !== false,
  // { [serviceId]: valor }: o ultimo repasse desta auxiliar em cada servico.
  lastPayouts,
});

// O "ultimo repasse" e o do atendimento mais recente pela data, sem os
// cancelados. Nao da para usar o id da linha: as linhas de um agendamento sao
// recriadas a cada edicao, e corrigir um atendimento antigo faria a sugestao
// voltar para o valor antigo. A primeira linha vista de cada par auxiliar/servico vale.
const loadLastPayouts = async (professionalIds, userId) => {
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

// Id que nao e inteiro positivo (ex.: "abc") vira 404 aqui, em vez de erro de
// conversao no Postgres (500).
const findActiveProfessional = async (id, userId) => {
  const parsedId = Number(id);

  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    return null;
  }

  return Professional.findOne({
    where: { id: parsedId, userId, active: true },
  });
};

class ProfessionalController {
  static async listProfessionals(req, res) {
    try {
      const userId = req.user?.id;
      const professionals = await Professional.findAll({
        where: { userId, active: true },
        order: [['name', 'ASC']],
      });
      const lastPayouts = await loadLastPayouts(professionals.map((item) => Number(item.id)), userId);

      return res.status(200).json(professionals.map((item) => (
        toPayload(item, lastPayouts.get(Number(item.id)) || {})
      )));
    } catch (error) {
      console.error('Erro ao listar auxiliares:', error);
      return res.status(500).json({ error: 'Erro ao listar auxiliares.' });
    }
  }

  static async createProfessional(req, res) {
    try {
      const userId = req.user?.id;
      const { name, error } = parseName(req.body?.name);

      if (error) {
        return res.status(400).json({ error });
      }

      const professional = await Professional.create({ userId, name });
      return res.status(201).json(toPayload(professional));
    } catch (error) {
      console.error('Erro ao cadastrar auxiliar:', error);
      return res.status(500).json({ error: 'Erro ao cadastrar auxiliar.' });
    }
  }

  static async updateProfessional(req, res) {
    try {
      const userId = req.user?.id;
      const professional = await findActiveProfessional(req.params.id, userId);

      if (!professional) {
        return res.status(404).json({ error: 'Auxiliar não encontrada.' });
      }

      const { name, error } = parseName(req.body?.name);
      if (error) {
        return res.status(400).json({ error });
      }

      await professional.update({ name });
      return res.status(200).json(toPayload({ id: professional.id, name, active: true }));
    } catch (error) {
      console.error('Erro ao atualizar auxiliar:', error);
      return res.status(500).json({ error: 'Erro ao atualizar auxiliar.' });
    }
  }

  // Exclusao logica: ela some do cadastro e dos agendamentos novos, e os
  // atendimentos antigos continuam mostrando quem fez.
  static async deactivateProfessional(req, res) {
    try {
      const userId = req.user?.id;
      const professional = await findActiveProfessional(req.params.id, userId);

      if (!professional) {
        return res.status(404).json({ error: 'Auxiliar não encontrada.' });
      }

      await professional.update({ active: false });
      return res.status(204).send();
    } catch (error) {
      console.error('Erro ao remover auxiliar:', error);
      return res.status(500).json({ error: 'Erro ao remover auxiliar.' });
    }
  }
}

export default ProfessionalController;
