import { Types } from 'mongoose';
import { Friendship, Profile, User } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import { accessibleTripIds } from './access.service.js';
import { signedUrl } from './storage.service.js';

/**
 * Friends: a request the other person accepts (or declines). People can ask anyone they share a
 * trip with, or anyone whose profile they can open. Emails are never shown here; names come
 * from profiles ("Wanderly traveler" without one).
 */
export type Relationship = 'self' | 'friends' | 'request_sent' | 'request_received' | 'none';

const pairOf = (a: string, b: string) => [a, b].sort().join('|');

type ProfileRow = { _id: Types.ObjectId; username?: string | null; full_name?: string | null; avatar_path?: string | null; private?: boolean };

/** Name, @username and photo of people, as others see them. */
export async function summaries(ids: string[]) {
  const rows = await Profile.find({ _id: { $in: ids } }).lean<ProfileRow[]>();
  const byId = new Map(rows.map((row) => [String(row._id), row]));
  return new Map(ids.map((id) => {
    const p = byId.get(id);
    return [id, {
      id,
      name: p?.full_name?.trim() || (p?.username ? `@${p.username}` : 'Wanderly traveler'),
      username: p?.username ?? null,
      avatar_url: signedUrl('avatars', p?.avatar_path ?? null),
    }];
  }));
}

/** How I relate to someone, with the request's id while one is pending. */
export async function relationship(me: string, other: string): Promise<{ status: Relationship; request_id: string | null }> {
  if (me === other) return { status: 'self', request_id: null };
  const row = await Friendship.findOne({ pair: pairOf(me, other) }).lean();
  if (!row) return { status: 'none', request_id: null };
  if (row.status === 'accepted') return { status: 'friends', request_id: null };
  return { status: String(row.requester) === me ? 'request_sent' : 'request_received', request_id: String(row._id) };
}

/** True when the two share at least one trip (owner or member). */
export async function shareATrip(a: string, b: string) {
  const [mine, theirs] = await Promise.all([accessibleTripIds(a), accessibleTripIds(b)]);
  const set = new Set(mine.map(String));
  return theirs.some((id) => set.has(String(id)));
}

/** My friends and the requests to and from me. */
export async function listFriends(me: string) {
  const rows = await Friendship.find({ $or: [{ requester: me }, { addressee: me }] }).sort({ updated_at: -1 }).lean();
  const otherOf = (row: (typeof rows)[number]) => String(String(row.requester) === me ? row.addressee : row.requester);
  const people = await summaries([...new Set(rows.map(otherOf))]);
  const person = (row: (typeof rows)[number]) => people.get(otherOf(row))!;
  return {
    friends: rows.filter((r) => r.status === 'accepted').map((r) => ({ ...person(r), since: r.accepted_at })),
    incoming: rows.filter((r) => r.status === 'pending' && String(r.addressee) === me).map((r) => ({ id: String(r._id), from: person(r), sent_at: r.created_at })),
    outgoing: rows.filter((r) => r.status === 'pending' && String(r.requester) === me).map((r) => ({ id: String(r._id), to: person(r), sent_at: r.created_at })),
  };
}

/**
 * Sends a friend request (or accepts theirs if they already asked). Only to someone I share a
 * trip with, or whose profile I can open because they posted to the feed.
 */
export async function sendRequest(me: string, other: string, canReach: (me: string, other: string) => Promise<boolean>) {
  if (me === other) throw new ApiError(400, 'You can’t add yourself.');
  if (!(await User.exists({ _id: other })) || !(await canReach(me, other))) throw new ApiError(404, 'Person not found.');
  const existing = await Friendship.findOne({ pair: pairOf(me, other) });
  if (existing?.status === 'accepted') throw new ApiError(409, 'You are already friends.');
  if (existing && String(existing.requester) === me) throw new ApiError(409, 'Friend request already sent.');
  if (existing) {
    existing.status = 'accepted';
    existing.accepted_at = new Date();
    await existing.save();
    return { status: 'friends' as const };
  }
  try {
    const row = await Friendship.create({ requester: me, addressee: other, pair: pairOf(me, other) });
    return { status: 'request_sent' as const, request_id: String(row._id) };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new ApiError(409, 'Friend request already sent.');
    throw error;
  }
}

/** The person I got a request from accepts it. */
export async function acceptRequest(me: string, requestId: string) {
  const row = await Friendship.findOneAndUpdate(
    { _id: requestId, addressee: me, status: 'pending' }, { $set: { status: 'accepted', accepted_at: new Date() } }, { returnDocument: 'after' },
  );
  if (!row) throw new ApiError(404, 'Friend request not found.');
  return { status: 'friends' as const };
}

/** Declines a request I got, or cancels one I sent. */
export async function removeRequest(me: string, requestId: string) {
  const { deletedCount } = await Friendship.deleteOne({ _id: requestId, status: 'pending', $or: [{ requester: me }, { addressee: me }] });
  if (!deletedCount) throw new ApiError(404, 'Friend request not found.');
}

/** Ends a friendship. */
export async function unfriend(me: string, other: string) {
  const { deletedCount } = await Friendship.deleteOne({ pair: pairOf(me, other), status: 'accepted' });
  if (!deletedCount) throw new ApiError(404, 'You are not friends.');
}

/** Account deletion: every request and friendship of the user. */
export function forgetFriendships(userId: string) {
  return Friendship.deleteMany({ $or: [{ requester: userId }, { addressee: userId }] });
}
