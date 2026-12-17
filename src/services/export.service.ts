import { exportNotesOf } from './capsule.service.js';
import { Activity, Checklist, City, Country, DiaryEntry, Expense, Location, Profile, Trip, TripMember, User } from '../models/index.js';

/**
 * Everything stored about the user, as one JSON document (data portability). Never includes
 * the password hash. Contains what the user created: their own trips, the plan items, expenses
 * and diary entries they wrote (also in shared trips), and which shared trips they belong to.
 */
export async function exportUserData(userId: string) {
  const owned = { user_id: userId };
  const [user, profile, trips, memberships, activities, expenses, diaryEntries, countries, locations, checklists, cities] = await Promise.all([
    User.findById(userId),
    Profile.findById(userId),
    Trip.find(owned).sort({ start_date: 1 }),
    TripMember.find(owned).sort({ created_at: 1 }),
    Activity.find(owned).sort({ activity_date: 1, start_time: 1 }),
    Expense.find(owned).sort({ expense_date: 1 }),
    DiaryEntry.find(owned).sort({ entry_date: 1 }),
    Country.find(owned).sort({ country_code: 1 }),
    Location.find(owned).sort({ created_at: 1 }),
    Checklist.find(owned).sort({ created_at: 1 }),
    City.find(owned).sort({ country_code: 1, name: 1 }),
  ]);
  // Sealed capsule messages are not readable before their day, not even in an export.
  const capsuleMessages = await exportNotesOf(userId);
  return {
    exported_at: new Date().toISOString(),
    account: user ? { id: user.id as string, email: user.email, created_at: user.get('created_at') } : null,
    profile,
    trips,
    shared_trip_memberships: memberships,
    activities,
    expenses,
    diary_entries: diaryEntries,
    countries,
    locations,
    checklists,
    cities,
    time_capsule_messages: capsuleMessages,
  };
}
