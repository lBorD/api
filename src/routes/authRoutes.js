import express from 'express';
import login from '../controllers/login.js';
import {
  loginAccountAndIpLimiter,
  loginAccountLimiter,
  loginIpLimiter,
} from '../middlewares/rateLimit.js';

const router = express.Router();

router.post('/login', loginIpLimiter, loginAccountAndIpLimiter, loginAccountLimiter, login);

export default router;
