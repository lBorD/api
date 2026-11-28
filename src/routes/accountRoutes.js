import express from 'express';
import AccountController from '../controllers/account.js';
import { authenticateToken, requireOwner } from '../middlewares/auth.js';

const router = express.Router();

router.use(authenticateToken);

// A funcionaria le o que a dona configurou; so a dona altera.
router.get('/settings', AccountController.getSettings);
router.patch('/settings', requireOwner, AccountController.updateSettings);

export default router;
