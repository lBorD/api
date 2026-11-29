import User from '../models/User.js';
import { getPasswordError, isValidEmail, normalizeEmail } from '../utils/credentials.js';

const USERNAME_MIN_LENGTH = 3;
const USERNAME_MAX_LENGTH = 50;

const normalizeUsername = (value) => (typeof value === 'string' ? value.trim() : '');

// Antes devolvia a instancia inteira, com o hash da senha, e a mensagem do erro
// do banco (api#63). Agora so valida, cria e devolve o minimo.
const validate = ({ username, email, password }) => {
  if (username.length < USERNAME_MIN_LENGTH || username.length > USERNAME_MAX_LENGTH) {
    return `O nome de usuário deve ter entre ${USERNAME_MIN_LENGTH} e ${USERNAME_MAX_LENGTH} caracteres.`;
  }

  if (!isValidEmail(email)) {
    return 'E-mail inválido.';
  }

  return getPasswordError(password);
};

class UserController {
  static async registerUser(req, res) {
    const username = normalizeUsername(req.body?.username);
    const email = normalizeEmail(req.body?.email);
    const { password } = req.body || {};

    const validationError = validate({ username, email, password });
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    try {
      // So estes campos: papel e vinculo de conta nunca vem do corpo.
      const user = await User.create({ username, email, password });

      return res.status(201).json({
        id: user.id,
        username: user.username,
        email: user.email,
      });
    } catch (error) {
      if (error?.name === 'SequelizeUniqueConstraintError') {
        return res.status(409).json({ message: 'Já existe uma conta com esse e-mail ou nome de usuário.' });
      }

      if (error?.name === 'SequelizeValidationError') {
        return res.status(400).json({ message: 'Dados de cadastro inválidos.' });
      }

      console.error('Erro ao cadastrar usuário:', error);
      return res.status(500).json({ message: 'Não foi possível concluir o cadastro.' });
    }
  }
}

export default UserController;
