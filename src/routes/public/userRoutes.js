import express from 'express';
import UserController from '../../controllers/userRegister.js';
import { registerIpLimiter } from '../../middlewares/rateLimit.js';

const router = express.Router();

// `GET /profile/:id` saiu: passava a classe como handler, quebrava com 500 e o
// app nao usava (api#28, api#63).
router.post('/register', registerIpLimiter, UserController.registerUser);

export default router;
