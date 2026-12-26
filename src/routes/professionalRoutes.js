import express from 'express';
import ProfessionalController from '../controllers/professional.js';
import { authenticateToken, requireOwner } from '../middlewares/auth.js';

const router = express.Router();

router.use(authenticateToken);

// A funcionaria tambem agenda, entao precisa ver as auxiliares para escolher
// quem faz. Cadastrar, renomear e remover fica com a dona, porque mexe com
// repasse.
router.get('/', ProfessionalController.listProfessionals);
router.post('/', requireOwner, ProfessionalController.createProfessional);
router.patch('/:id', requireOwner, ProfessionalController.updateProfessional);
router.delete('/:id', requireOwner, ProfessionalController.deactivateProfessional);

export default router;
