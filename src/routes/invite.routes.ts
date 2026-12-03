import { Router } from 'express';
import * as member from '../controllers/member.controller.js';

// Opening an invite link: the person must be signed in, then sees the trip and can join.
const router = Router();

router.get('/:token', member.previewInvite);
router.post('/:token/accept', member.acceptInvite);

export default router;
