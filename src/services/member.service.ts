import { Trip, TripInvite, TripMember, User } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import { createSecretToken, hashSecretToken as hashToken } from '../utils/secret-token.js';
import type { CreateInvite } from '../validators/member.validator.js';
import { getTripAccess, requireTripRole, withRole } from './access.service.js';
import { deleteNotesOf } from './capsule.service.js';
import { forgetMember } from './checklist.service.js';

const INVALID_INVITE = 'This invite link is invalid or has expired.';

/** The owner first, then the members, with their email so people know who is in the trip. */
export async function listMembers(userId: string, tripId: string) {
  const { trip } = await requireTripRole(userId, tripId, 'viewer');
  const members = await TripMember.find({ trip_id: trip._id }).sort({ created_at: 1 }).lean();
  const users = await User.find({ _id: { $in: [trip.user_id, ...members.map((member) => member.user_id)] } }).lean();
  const emails = new Map(users.map((user) => [String(user._id), user.email]));
  return [
    { user_id: String(trip.user_id), email: emails.get(String(trip.user_id)) ?? null, role: 'owner', joined_at: trip.get('created_at') },
    ...members.map((member) => ({
      user_id: String(member.user_id),
      email: emails.get(String(member.user_id)) ?? null, // null: the account was deleted
      role: member.role,
      joined_at: member.created_at,
    })),
  ];
}

export async function updateMemberRole(userId: string, tripId: string, memberId: string, role: 'editor' | 'viewer') {
  const { trip } = await requireTripRole(userId, tripId, 'owner');
  if (String(trip.user_id) === memberId) throw new ApiError(400, 'The owner\'s role cannot be changed.');
  const member = await TripMember.findOneAndUpdate({ trip_id: trip._id, user_id: memberId }, { $set: { role } }, { returnDocument: 'after' });
  if (!member) throw new ApiError(404, 'Member not found.');
  return { user_id: memberId, role: member.role };
}

/** The owner can remove anyone; any member can remove themselves (leave the trip). */
export async function removeMember(userId: string, tripId: string, memberId: string) {
  const { trip, role } = await requireTripRole(userId, tripId, 'viewer');
  if (String(trip.user_id) === memberId) throw new ApiError(400, 'The owner cannot leave the trip. Delete the trip instead.');
  if (role !== 'owner' && memberId !== userId) throw new ApiError(403, 'Only the owner can remove other members.');
  const { deletedCount } = await TripMember.deleteOne({ trip_id: trip._id, user_id: memberId });
  if (!deletedCount) throw new ApiError(404, 'Member not found.');
  await forgetMember(trip._id, memberId);
  await deleteNotesOf(memberId, trip._id); // their time capsule messages and photos leave with them
}

/**
 * Creates an invite link. The secret token is returned only here, once; the database keeps
 * only its hash. Build the site link from it, e.g. https://your-site/invite/<token>.
 */
export async function createInvite(userId: string, tripId: string, input: CreateInvite) {
  const { trip } = await requireTripRole(userId, tripId, 'owner');
  const token = createSecretToken();
  const invite = await TripInvite.create({
    trip_id: trip._id,
    role: input.role,
    token_hash: hashToken(token),
    created_by: userId,
    expires_at: new Date(Date.now() + input.expires_in_days * 24 * 60 * 60 * 1000),
    max_uses: input.max_uses ?? null,
  });
  return { ...invite.toJSON(), token };
}

export async function listInvites(userId: string, tripId: string) {
  const { trip } = await requireTripRole(userId, tripId, 'owner');
  return TripInvite.find({ trip_id: trip._id, expires_at: { $gt: new Date() } }).sort({ created_at: -1 });
}

export async function revokeInvite(userId: string, tripId: string, inviteId: string) {
  const { trip } = await requireTripRole(userId, tripId, 'owner');
  const { deletedCount } = await TripInvite.deleteOne({ _id: inviteId, trip_id: trip._id });
  if (!deletedCount) throw new ApiError(404, 'Invite not found.');
}

/** A usable invite: not expired and not used up. (Expired ones also disappear via the TTL index.) */
function findUsableInvite(token: string) {
  return TripInvite.findOne({
    token_hash: hashToken(token),
    expires_at: { $gt: new Date() },
    $or: [{ max_uses: null }, { $expr: { $lt: ['$uses', '$max_uses'] } }],
  });
}

/** What the invite page shows before joining: which trip, which role. */
export async function previewInvite(userId: string, token: string) {
  const invite = await findUsableInvite(token);
  const trip = invite && (await Trip.findById(invite.trip_id));
  if (!invite || !trip) throw new ApiError(404, INVALID_INVITE);
  const access = await getTripAccess(userId, trip.id as string);
  return {
    trip: { id: trip.id as string, title: trip.title, destination: trip.destination, start_date: trip.start_date, end_date: trip.end_date },
    role: invite.role,
    expires_at: invite.expires_at,
    already_member: Boolean(access),
  };
}

/** Joins the trip. Someone who is already in the trip keeps their current role. */
export async function acceptInvite(userId: string, token: string) {
  const invite = await findUsableInvite(token);
  if (!invite) throw new ApiError(404, INVALID_INVITE);
  const existing = await getTripAccess(userId, String(invite.trip_id));
  if (existing) return withRole(existing.trip, existing.role);
  // Count the use atomically, so a link with max_uses cannot be used more often by parallel requests.
  const claimed = await TripInvite.findOneAndUpdate(
    { _id: invite._id, $or: [{ max_uses: null }, { $expr: { $lt: ['$uses', '$max_uses'] } }] },
    { $inc: { uses: 1 } },
  );
  const trip = claimed && (await Trip.findById(invite.trip_id));
  if (!trip) throw new ApiError(404, INVALID_INVITE);
  try {
    await TripMember.create({ trip_id: trip._id, user_id: userId, role: invite.role, added_by: invite.created_by });
  } catch (error) {
    // The same person accepted twice at once: they are a member now either way.
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 11000)) throw error;
  }
  const access = await getTripAccess(userId, trip.id as string);
  return withRole(trip, access?.role ?? invite.role);
}
