import { Activity, Country, DiaryEntry, Expense, Location, Profile, Trip, User } from '../models/index.js';

/** Everything stored about the user, as one JSON document (data portability). Never includes the password hash. */
export async function exportUserData(userId: string) {
  const owned = { user_id: userId };
  const [user, profile, trips, activities, expenses, diaryEntries, countries, locations] = await Promise.all([
    User.findById(userId),
    Profile.findById(userId),
    Trip.find(owned).sort({ start_date: 1 }),
    Activity.find(owned).sort({ activity_date: 1, start_time: 1 }),
    Expense.find(owned).sort({ expense_date: 1 }),
    DiaryEntry.find(owned).sort({ entry_date: 1 }),
    Country.find(owned).sort({ country_code: 1 }),
    Location.find(owned).sort({ created_at: 1 }),
  ]);
  return {
    exported_at: new Date().toISOString(),
    account: user ? { id: user.id as string, email: user.email, created_at: user.get('created_at') } : null,
    profile,
    trips,
    activities,
    expenses,
    diary_entries: diaryEntries,
    countries,
    locations,
  };
}
