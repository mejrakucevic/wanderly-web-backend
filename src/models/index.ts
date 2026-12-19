import { Activity } from './activity.model.js';
import { CapsuleNote, TripCapsule } from './capsule.model.js';
import { Checklist } from './checklist.model.js';
import { City } from './city.model.js';
import { Country } from './country.model.js';
import { DiaryEntry } from './diary-entry.model.js';
import { DiaryPhoto } from './diary-photo.model.js';
import { ExchangeRate } from './exchange-rate.model.js';
import { Friendship } from './friendship.model.js';
import { Expense } from './expense.model.js';
import { GeocodeCache } from './geocode-cache.model.js';
import { Location } from './location.model.js';
import { Profile } from './profile.model.js';
import { ShareLink } from './share-link.model.js';
import { TripInvite, TripMember } from './trip-member.model.js';
import { Trip } from './trip.model.js';
import { RevokedToken, User } from './user.model.js';

export { Activity, CapsuleNote, Checklist, City, Country, DiaryEntry, DiaryPhoto, ExchangeRate, Expense, Friendship, GeocodeCache, Location, Profile, RevokedToken, ShareLink, Trip, TripCapsule, TripInvite, TripMember, User };

const ALL_MODELS = [Activity, CapsuleNote, Checklist, City, Country, DiaryEntry, DiaryPhoto, ExchangeRate, Expense, Friendship, GeocodeCache, Location, Profile, RevokedToken, ShareLink, Trip, TripCapsule, TripInvite, TripMember, User];

/** Waits until every model has created its collection indexes (unique and TTL rules rely on them). */
export async function initModels() {
  await Promise.all(ALL_MODELS.map((model) => model.init()));
}
