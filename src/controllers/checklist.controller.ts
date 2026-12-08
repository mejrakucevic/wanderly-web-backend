import type { Request } from 'express';
import * as checklistService from '../services/checklist.service.js';
import type { AuthResponse } from '../types/api.js';
import { addItems, createChecklist, updateChecklist, updateItem } from '../validators/checklist.validator.js';
import { objectId } from '../validators/common.validator.js';

const me = (res: AuthResponse) => res.locals.userId;
const listId = (req: Request) => objectId.parse(req.params.id);
const itemId = (req: Request) => objectId.parse(req.params.itemId);

export function templates(_req: Request, res: AuthResponse) {
  res.json(checklistService.listTemplates());
}

export async function listForTrip(req: Request, res: AuthResponse) {
  res.json(await checklistService.listChecklists(me(res), listId(req)));
}

export async function create(req: Request, res: AuthResponse) {
  const input = createChecklist.parse(req.body);
  res.status(201).json(await checklistService.createChecklist(me(res), listId(req), input));
}

export async function getOne(req: Request, res: AuthResponse) {
  res.json(await checklistService.getChecklist(me(res), listId(req)));
}

export async function rename(req: Request, res: AuthResponse) {
  const { title } = updateChecklist.parse(req.body);
  res.json(await checklistService.renameChecklist(me(res), listId(req), title));
}

export async function remove(req: Request, res: AuthResponse) {
  await checklistService.deleteChecklist(me(res), listId(req));
  res.sendStatus(204);
}

export async function addListItems(req: Request, res: AuthResponse) {
  const input = addItems.parse(req.body);
  res.status(201).json(await checklistService.addItems(me(res), listId(req), input));
}

export async function updateListItem(req: Request, res: AuthResponse) {
  const input = updateItem.parse(req.body);
  res.json(await checklistService.updateItem(me(res), listId(req), itemId(req), input));
}

export async function removeListItem(req: Request, res: AuthResponse) {
  res.json(await checklistService.deleteItem(me(res), listId(req), itemId(req)));
}

export async function reset(req: Request, res: AuthResponse) {
  res.json(await checklistService.resetChecklist(me(res), listId(req)));
}
