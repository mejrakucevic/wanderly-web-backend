import { Router } from 'express';
import * as member from '../controllers/member.controller.js';
import * as controller from '../controllers/trip.controller.js';

const router = Router();

router.get('/', controller.list);
router.get('/:id', controller.getOne);
router.post('/', controller.create);
router.patch('/:id', controller.update);
router.delete('/:id', controller.remove);

// Sharing: members and invite links of one trip.
router.get('/:id/members', member.listMembers);
router.patch('/:id/members/:userId', member.updateMemberRole);
router.delete('/:id/members/:userId', member.removeMember);
router.get('/:id/invites', member.listInvites);
router.post('/:id/invites', member.createTripInvite);
router.delete('/:id/invites/:inviteId', member.revokeInvite);

export default router;
