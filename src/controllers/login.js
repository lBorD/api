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

// Hash de uma senha aleatoria, com o mesmo custo das senhas reais. Quando o
// e-mail nao existe, o login compara contra ele para gastar o mesmo tempo do
// caminho com conta, e o tempo de resposta tambem nao revela a conta.
let dummyHashPromise = null;
const getDummyHash = () => {
  if (!dummyHashPromise) {
    const rounds = parseInt(process.env.SALT_ROUNDS, 10) || 10;
    dummyHashPromise = bcrypt.hash(crypto.randomBytes(24).toString('hex'), rounds);
  }

  return dummyHashPromise;
};

const login = async (req, res) => {
  const { email, password } = req.body || {};

  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    return res.status(400).json({ message: INVALID_CREDENTIALS_MESSAGE });
  }

  try {
    const user = await User.findOne({ where: { email: email.trim() } });
    if (!user) {
      await bcrypt.compare(password, await getDummyHash());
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
