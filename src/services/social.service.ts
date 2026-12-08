import { Types } from 'mongoose';
import { DiaryEntry, DiaryPhoto, Profile } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import type { FeedQuery } from '../validators/social.validator.js';
import { signedUrl } from './storage.service.js';

/**
 * The Wanderly feed and people search. Only what an author posted on purpose is shown: diary
 * entries they made public and posted to the feed (`posted_at`), with their name, photo and bio.
 * People are findable only once they have posted. Emails, trips and other entries never appear.
 */
const POSTED = { posted_at: { $type: 'date' as const }, visibility: 'public' as const };
const NOT_FOUND = 'This person has no public posts.';

type ProfileRow = { _id: Types.ObjectId; username?: string | null; full_name?: string | null; avatar_path?: string | null; bio?: string | null };

/** What others see of a person. Without a name on their profile: "Wanderly traveler". */
function person(id: string, profile?: ProfileRow | null) {
  return {
    id,
    name: profile?.full_name?.trim() || (profile?.username ? `@${profile.username}` : 'Wanderly traveler'),
    username: profile?.username ?? null,
    avatar_url: signedUrl('avatars', profile?.avatar_path ?? null),
  };
}

async function profilesOf(ids: string[]) {
  const rows = await Profile.find({ _id: { $in: ids } }).lean<ProfileRow[]>();
  return new Map(rows.map((row) => [String(row._id), row]));
}

/** Posts, newest first: the feed, or one person's posts with `author`. */
export async function feed(userId: string, { limit, before, author }: FeedQuery) {
  const filter: Record<string, unknown> = { ...POSTED };
  if (before) filter.posted_at = { $type: 'date', $lt: new Date(before) };
  if (author) filter.user_id = author;
  const entries = await DiaryEntry.find(filter).sort({ posted_at: -1, _id: -1 }).limit(limit).lean();
  const ids = entries.map((entry) => entry._id);
  const [profiles, photos] = await Promise.all([
    profilesOf([...new Set(entries.map((entry) => String(entry.user_id)))]),
    DiaryPhoto.find({ entry_id: { $in: ids } }).sort({ sort_order: 1, _id: 1 }).lean(),
  ]);
  return entries.map((entry) => {
    const authorId = String(entry.user_id);
    return {
      id: String(entry._id),
      title: entry.title,
      content: entry.content,
      entry_date: entry.entry_date,
      place: entry.place ? { name: entry.place.name, address: entry.place.address ?? null, lat: entry.place.lat, lng: entry.place.lng, country_code: entry.place.country_code ?? null } : null,
      posted_at: entry.posted_at,
      mine: authorId === userId,
      author: person(authorId, profiles.get(authorId)),
      photos: photos.filter((photo) => String(photo.entry_id) === String(entry._id)).map((photo) => ({ id: String(photo._id), url: signedUrl('trip-photos', photo.storage_path) })),
    };
  });
}

/** How many posts each of these people has in the feed. */
async function postCounts(ids: string[]) {
  const rows = await DiaryEntry.aggregate<{ _id: Types.ObjectId; posts: number }>([
    { $match: { ...POSTED, user_id: { $in: ids.map((id) => new Types.ObjectId(id)) } } },
    { $group: { _id: '$user_id', posts: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.posts]));
}

/** People who have posted, by name or username (at most 20). */
export async function searchPeople(q: string) {
  const authors = (await DiaryEntry.distinct('user_id', POSTED)).map(String);
  const pattern = new RegExp(q.replace(/^@/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const profiles = await Profile.find({ _id: { $in: authors }, $or: [{ full_name: pattern }, { username: pattern }] })
    .sort({ full_name: 1, username: 1 }).limit(20).lean<ProfileRow[]>();
  const counts = await postCounts(profiles.map((profile) => String(profile._id)));
  return profiles.map((profile) => ({ ...person(String(profile._id), profile), posts: counts.get(String(profile._id)) ?? 0 }));
}

/** A person's public profile: only once they have posted (or when it is me). */
export async function getPerson(userId: string, id: string) {
  const posts = (await postCounts([id])).get(id) ?? 0;
  if (!posts && id !== userId) throw new ApiError(404, NOT_FOUND);
  const profile = await Profile.findById(id).lean<ProfileRow>();
  return { ...person(id, profile), bio: profile?.bio ?? null, posts };
}
