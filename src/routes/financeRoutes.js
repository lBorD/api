import express from 'express';
import FinanceController from '../controllers/finance.js';
import { authenticateToken, requireOwner } from '../middlewares/auth.js';

const router = express.Router();

// O Financeiro e exclusivo da dona, como a aba no app.
router.use(authenticateToken, requireOwner);

router.get('/monthly', FinanceController.getMonthlySummary);

export default router;
