import { Activity } from './activity.model.js';
import { Country } from './country.model.js';
import { DiaryEntry } from './diary-entry.model.js';
import { Expense } from './expense.model.js';
import { Location } from './location.model.js';
import { Profile } from './profile.model.js';
import { Trip } from './trip.model.js';
import { RevokedToken, User } from './user.model.js';

export { Activity, Country, DiaryEntry, Expense, Location, Profile, RevokedToken, Trip, User };

/** Waits until every model has created its collection indexes (unique and TTL rules rely on them). */
export async function initModels() {
  await Promise.all([Activity, Country, DiaryEntry, Expense, Location, Profile, RevokedToken, Trip, User].map((model) => model.init()));
}
