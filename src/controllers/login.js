import crypto from 'crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { buildTokenPayload, getDisplayName, isStaff } from '../utils/account.js';

// Mesma resposta para e-mail que nao existe e senha errada: quem tenta adivinhar
// nao descobre quais e-mails tem conta (api#63).
export const INVALID_CREDENTIALS_MESSAGE = 'E-mail ou senha incorretos.';

const generateToken = (user) => {
  return jwt.sign(buildTokenPayload(user), process.env.JWT_SECRET, { expiresIn: '12h' });
};

// Quando o e-mail nao existe, o login compara a senha contra um hash qualquer
// para gastar o mesmo tempo do caminho com conta: o tempo de resposta tambem nao
// revela a conta. Comeca com um hash fixo (custo 10) e, assim que o modulo
// carrega, troca por um com o custo real (SALT_ROUNDS). Se esse calculo falhar,
// fica o fixo: o login nunca depende dele para responder.
let dummyHash = '$2b$10$3ZHEiDAia9tU219AG5EeQu/mw1m29te64SJJR5Lbv8vcp5G9ipwKO';
Promise.resolve()
  .then(() => bcrypt.hash(
    crypto.randomBytes(24).toString('hex'),
    parseInt(process.env.SALT_ROUNDS, 10) || 10,
  ))
  .then((hash) => {
    if (typeof hash === 'string') {
      dummyHash = hash;
    }
  })
  .catch((error) => {
    console.error('Não foi possível preparar o hash de comparação do login:', error);
  });

const login = async (req, res) => {
  const { email, password } = req.body || {};

  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    return res.status(400).json({ message: INVALID_CREDENTIALS_MESSAGE });
  }

  try {
    const user = await User.findOne({ where: { email: email.trim() } });
    if (!user) {
      await bcrypt.compare(password, dummyHash);
      return res.status(400).json({ message: INVALID_CREDENTIALS_MESSAGE });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: INVALID_CREDENTIALS_MESSAGE });
    }

    if (isStaff(user) && !user.active) {
      return res.status(403).json({ message: 'Acesso desativado. Fale com a responsável pela conta.' });
    }

    const token = generateToken(user);
    const { role } = buildTokenPayload(user);

    return res.json({
      token,
      success: true,
      user: {
        id: user.id,
        name: getDisplayName(user),
        email: user.email,
        role,
      },
    });
  } catch (error) {
    console.error('Erro no login:', error);
    return res.status(500).json({ message: 'Erro no servidor.' });
  }
};

export default login;
