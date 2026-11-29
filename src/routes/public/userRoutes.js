import express from 'express';
import UserController from '../../controllers/userRegister.js';
import { registerIpLimiter } from '../../middlewares/rateLimit.js';
import { requireRegistrationKey } from '../../middlewares/registrationKey.js';

const router = express.Router();

// `GET /profile/:id` saiu: passava a classe como handler, quebrava com 500 e o
// app nao usava (api#28, api#63).
//
// O limite vem antes da chave, para que tentar adivinhar a chave tambem gaste
// tentativa.
router.post('/register', registerIpLimiter, requireRegistrationKey, UserController.registerUser);

export default router;
