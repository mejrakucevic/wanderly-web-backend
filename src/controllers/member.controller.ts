import type { Request } from 'express';
import * as memberService from '../services/member.service.js';
import type { AuthResponse } from '../types/api.js';
import { objectId } from '../validators/common.validator.js';
import { createInvite, inviteToken, updateMember } from '../validators/member.validator.js';

export async function listMembers(req: Request, res: AuthResponse) {
  res.json(await memberService.listMembers(res.locals.userId, objectId.parse(req.params.id)));
}

export async function updateMemberRole(req: Request, res: AuthResponse) {
  const { role } = updateMember.parse(req.body);
  res.json(await memberService.updateMemberRole(res.locals.userId, objectId.parse(req.params.id), objectId.parse(req.params.userId), role));
}

export async function removeMember(req: Request, res: AuthResponse) {
  await memberService.removeMember(res.locals.userId, objectId.parse(req.params.id), objectId.parse(req.params.userId));
  res.sendStatus(204);
}

export async function createTripInvite(req: Request, res: AuthResponse) {
  const input = createInvite.parse(req.body);
  res.status(201).json(await memberService.createInvite(res.locals.userId, objectId.parse(req.params.id), input));
}

export async function listInvites(req: Request, res: AuthResponse) {
  res.json(await memberService.listInvites(res.locals.userId, objectId.parse(req.params.id)));
}

export async function revokeInvite(req: Request, res: AuthResponse) {
  await memberService.revokeInvite(res.locals.userId, objectId.parse(req.params.id), objectId.parse(req.params.inviteId));
  res.sendStatus(204);
}

export async function previewInvite(req: Request, res: AuthResponse) {
  res.json(await memberService.previewInvite(res.locals.userId, inviteToken.parse(req.params.token)));
}

export async function acceptInvite(req: Request, res: AuthResponse) {
  res.json(await memberService.acceptInvite(res.locals.userId, inviteToken.parse(req.params.token)));
}
