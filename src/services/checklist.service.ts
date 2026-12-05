import { Types } from 'mongoose';
import { CHECKLIST_TEMPLATES, templateById, type TemplateItem } from '../data/checklist-templates.js';
import { MAX_ITEMS, MAX_LISTS_PER_TRIP } from '../models/checklist.model.js';
import { Checklist } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { AddItems, CreateChecklist, UpdateItem } from '../validators/checklist.validator.js';
import { getTripAccess, requireTripRole, tripParticipantIds, type TripRole } from './access.service.js';

/**
 * Packing and to-do lists of a trip.
 * - Shared list: everyone in the trip reads it; the owner and editors change it. A viewer may
 *   tick off items assigned to them.
 * - Personal list: only the person who made it sees and changes it (viewers can have one).
 * People outside the trip, and other members looking for someone's personal list, get 404.
 */
const NOT_FOUND = 'List not found.';
const ITEM_NOT_FOUND = 'Item not found.';
const FORBIDDEN = 'Your role in this trip does not allow this action.';
const UPDATE = { returnDocument: 'after', runValidators: true } as const;

type ChecklistDoc = InstanceType<typeof Checklist>;

/** May this user change the list (add, rename, delete items, untick all)? */
const canEdit = (list: { personal: boolean; user_id: unknown }, userId: string, role: TripRole) =>
  list.personal ? String(list.user_id) === userId : role !== 'viewer';

/** API shape: the list plus whether the caller can change it, so the site shows the right controls. */
const present = (list: ChecklistDoc, userId: string, role: TripRole) => ({ ...list.toJSON(), can_edit: canEdit(list, userId, role) });

async function findList(userId: string, id: string) {
  const list = await Checklist.findById(id);
  if (!list) throw new ApiError(404, NOT_FOUND);
  const access = await getTripAccess(userId, String(list.trip_id));
  if (!access) throw new ApiError(404, NOT_FOUND);
  if (list.personal && String(list.user_id) !== userId) throw new ApiError(404, NOT_FOUND);
  return { list, role: access.role, trip: access.trip };
}

async function findEditableList(userId: string, id: string) {
  const found = await findList(userId, id);
  if (!canEdit(found.list, userId, found.role)) throw new ApiError(403, FORBIDDEN);
  return found;
}

/** An item can only be given to someone in the trip, and only on shared lists. */
async function checkAssignee(list: { personal: boolean }, trip: { _id: Types.ObjectId; user_id: unknown }, assignee: string | null | undefined) {
  if (!assignee) return;
  if (list.personal) throw new ApiError(400, 'Items on a personal list cannot be assigned to someone else.');
  if (!(await tripParticipantIds(trip)).includes(assignee)) throw new ApiError(400, 'Items can only be assigned to people in the trip.');
}

/** Template items without the ones already present (same text, ignoring case). */
function fromTemplates(ids: string[], existing: string[] = []) {
  const seen = new Set(existing.map((text) => text.toLowerCase()));
  const items: TemplateItem[] = [];
  for (const template of ids.map(templateById)) {
    for (const item of template?.items ?? []) {
      if (seen.has(item.text.toLowerCase())) continue;
      seen.add(item.text.toLowerCase());
      items.push(item);
    }
  }
  return items;
}

export const listTemplates = () => CHECKLIST_TEMPLATES;

/** The trip's shared lists and my personal ones, oldest first. */
export async function listChecklists(userId: string, tripId: string) {
  const { trip, role } = await requireTripRole(userId, tripId, 'viewer');
  const lists = await Checklist.find({ trip_id: trip._id, $or: [{ personal: false }, { user_id: userId }] }).sort({ created_at: 1, _id: 1 });
  return lists.map((list) => present(list, userId, role));
}

export async function getChecklist(userId: string, id: string) {
  const { list, role } = await findList(userId, id);
  return present(list, userId, role);
}

export async function createChecklist(userId: string, tripId: string, input: CreateChecklist) {
  // Anyone in the trip can make a personal list; shared lists need the owner or an editor.
  const { trip, role } = await requireTripRole(userId, tripId, input.personal ? 'viewer' : 'editor');
  if ((await Checklist.countDocuments({ trip_id: trip._id })) >= MAX_LISTS_PER_TRIP) {
    throw new ApiError(400, `A trip can have at most ${MAX_LISTS_PER_TRIP} lists.`);
  }
  const first = input.templates.length ? templateById(input.templates[0]) : undefined;
  const kind = input.kind ?? first?.kind ?? 'packing';
  const list = await Checklist.create({
    trip_id: trip._id,
    user_id: userId,
    title: input.title ?? first?.title ?? (kind === 'todo' ? 'To-do list' : 'Packing list'),
    kind,
    personal: input.personal,
    items: fromTemplates(input.templates),
  });
  return present(list, userId, role);
}

export async function renameChecklist(userId: string, id: string, title: string) {
  const { role } = await findEditableList(userId, id);
  const list = await Checklist.findByIdAndUpdate(id, { $set: { title } }, UPDATE);
  if (!list) throw new ApiError(404, NOT_FOUND);
  return present(list, userId, role);
}

export async function deleteChecklist(userId: string, id: string) {
  await findEditableList(userId, id);
  await Checklist.deleteOne({ _id: id });
}

/** Adds items, or a template's items that aren't on the list yet. */
export async function addItems(userId: string, id: string, input: AddItems) {
  const { list, role, trip } = await findEditableList(userId, id);
  let items: { text: string; quantity?: number; category?: string | null; assigned_to?: string | null }[];
  if ('template' in input) {
    items = fromTemplates([input.template], list.items.map((item) => item.text));
  } else {
    items = input.items;
    for (const assignee of new Set(items.map((item) => item.assigned_to).filter(Boolean))) await checkAssignee(list, trip, assignee);
  }
  if (!items.length) return present(list, userId, role);
  // Only push while the result stays within the limit (checked in the same atomic update).
  const updated = await Checklist.findOneAndUpdate(
    { _id: id, [`items.${MAX_ITEMS - items.length}`]: { $exists: false } },
    { $push: { items: { $each: items } } },
    UPDATE,
  );
  if (!updated) throw new ApiError(400, `A list can have at most ${MAX_ITEMS} items.`);
  return present(updated, userId, role);
}

export async function updateItem(userId: string, id: string, itemId: string, input: UpdateItem) {
  const { list, role, trip } = await findList(userId, id);
  const item = list.items.id(itemId);
  if (!item) throw new ApiError(404, ITEM_NOT_FOUND);
  const onlyTicking = Object.keys(input).every((key) => key === 'checked');
  const mayTick = onlyTicking && String(item.assigned_to) === userId;
  if (!canEdit(list, userId, role) && !mayTick) throw new ApiError(403, FORBIDDEN);
  await checkAssignee(list, trip, input.assigned_to);

  const set: Record<string, unknown> = {};
  for (const key of ['text', 'quantity', 'category', 'assigned_to'] as const) {
    if (input[key] !== undefined) set[`items.$.${key}`] = input[key];
  }
  if (input.checked !== undefined) {
    set['items.$.checked'] = input.checked;
    set['items.$.checked_by'] = input.checked ? userId : null;
    set['items.$.checked_at'] = input.checked ? new Date() : null;
  }
  const updated = await Checklist.findOneAndUpdate({ _id: id, 'items._id': itemId }, { $set: set }, UPDATE);
  if (!updated) throw new ApiError(404, ITEM_NOT_FOUND);
  return present(updated, userId, role);
}

export async function deleteItem(userId: string, id: string, itemId: string) {
  const { role } = await findEditableList(userId, id);
  const updated = await Checklist.findOneAndUpdate({ _id: id, 'items._id': itemId }, { $pull: { items: { _id: itemId } } }, UPDATE);
  if (!updated) throw new ApiError(404, ITEM_NOT_FOUND);
  return present(updated, userId, role);
}

/** Unticks everything, e.g. to pack again for the way home. */
export async function resetChecklist(userId: string, id: string) {
  const { role } = await findEditableList(userId, id);
  const updated = await Checklist.findByIdAndUpdate(
    id,
    { $set: { 'items.$[].checked': false, 'items.$[].checked_by': null, 'items.$[].checked_at': null } },
    UPDATE,
  );
  if (!updated) throw new ApiError(404, NOT_FOUND);
  return present(updated, userId, role);
}

/**
 * When someone leaves (or is removed from) a trip: their personal lists there go, and items
 * assigned to them on the trip's shared lists become unassigned.
 */
export async function forgetMember(tripId: Types.ObjectId | string, memberId: string) {
  await Promise.all([
    Checklist.deleteMany({ trip_id: tripId, user_id: memberId, personal: true }),
    Checklist.updateMany(
      { trip_id: tripId, 'items.assigned_to': memberId },
      { $set: { 'items.$[mine].assigned_to': null } },
      { arrayFilters: [{ 'mine.assigned_to': new Types.ObjectId(memberId) }] },
    ),
  ]);
}

/** Account deletion: personal lists everywhere go, and nothing stays assigned to the account. */
export async function forgetUser(userId: string) {
  await Promise.all([
    Checklist.deleteMany({ user_id: userId, personal: true }),
    Checklist.updateMany(
      { 'items.assigned_to': userId },
      { $set: { 'items.$[mine].assigned_to': null } },
      { arrayFilters: [{ 'mine.assigned_to': new Types.ObjectId(userId) }] },
    ),
  ]);
}
