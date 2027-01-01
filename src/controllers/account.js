import User from '../models/User.js';
import {
  parseAccountSettingsChanges,
  resolveAccountSettings,
} from '../utils/accountSettings.js';

// `req.user.id` e sempre a conta da dona (ver utils/account.js), entao a
// funcionaria le exatamente as preferencias que a dona configurou.
const findAccount = (req) => User.findByPk(req.user.id);

class AccountController {
  static async getSettings(req, res) {
    try {
      const account = await findAccount(req);
      if (!account) {
        return res.status(404).json({ error: 'Conta não encontrada.' });
      }

      return res.status(200).json(resolveAccountSettings(account.settings));
    } catch (error) {
      console.error('Erro ao carregar preferências da conta:', error);
      return res.status(500).json({ error: 'Erro ao carregar as preferências.' });
    }
  }

  static async updateSettings(req, res) {
    const { changes, error } = parseAccountSettingsChanges(req.body);
    if (error) {
      return res.status(400).json({ error });
    }

    try {
      const account = await findAccount(req);
      if (!account) {
        return res.status(404).json({ error: 'Conta não encontrada.' });
      }

      // Objeto novo a cada gravacao: o Sequelize so percebe mudanca em JSONB
      // quando a referencia muda. Chaves que esta versao nao conhece ficam.
      const settings = { ...(account.settings || {}), ...changes };
      if (changes.financeDisplay) {
        settings.financeDisplay = {
          ...resolveAccountSettings(account.settings).financeDisplay,
          ...changes.financeDisplay,
        };
      }
      await account.update({ settings });

      return res.status(200).json(resolveAccountSettings(settings));
    } catch (updateError) {
      console.error('Erro ao salvar preferências da conta:', updateError);
      return res.status(500).json({ error: 'Erro ao salvar as preferências.' });
    }
  }
}

export default AccountController;
