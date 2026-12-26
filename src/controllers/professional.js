import Professional from '../models/Professional.js';
import { isStaff } from '../utils/account.js';
import { loadLastPayouts } from '../utils/lastPayouts.js';

// Cadastro das auxiliares (api#51): so o nome. O repasse e escolhido no
// agendamento, e a sugestao vem do ultimo valor usado (decisao de 2026-12-03).
export const MAX_PROFESSIONAL_NAME_LENGTH = 80;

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
      // Repasse e assunto da dona (decisao de 2026-12-25): a funcionaria ve so
      // os nomes, para escolher quem faz.
      const lastPayouts = isStaff(req.user)
        ? new Map()
        : await loadLastPayouts(professionals.map((item) => Number(item.id)), userId);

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
