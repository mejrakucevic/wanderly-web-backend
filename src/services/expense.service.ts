import type { Types } from 'mongoose';
import { Expense } from '../models/index.js';
import { ApiError } from '../utils/api-error.js';
import { allocate, currencyDigits, fromMinor, toMinor } from '../utils/money.js';
import type { Page } from '../validators/common.validator.js';
import type { CreateExpense, Split, UpdateExpense } from '../validators/expense.validator.js';
import { accessibleTripIds, requireTripRecord, requireTripRole, tripParticipantIds } from './access.service.js';
import { getRate, type RateResult } from './fx.service.js';

const NOT_FOUND = 'Expense not found.';
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true } as const;

type TripInfo = { _id: Types.ObjectId; user_id: unknown; currency: string };
type StoredShare = { user_id: unknown; amount: number; percent?: number | null };
type ExistingExpense = {
  amount: number; currency?: string | null; expense_date: string; paid_by?: unknown; user_id: unknown;
  split_type?: string | null; shares?: StoredShare[]; fx?: { source?: string | null; rate?: number | null } | null;
};
type PriceInput = { amount: number; currency: string; date: string; paidBy: string; split: Split; manualRate?: number };

/** Every person named in a new payer or split must be in the trip right now. */
async function requireParticipants(trip: TripInfo, userIds: string[]) {
  const participants = new Set(await tripParticipantIds(trip));
  if (userIds.some((id) => !participants.has(id))) throw new ApiError(400, 'Everyone in a split must be a member of the trip.');
}

/** The split an expense already has, so a changed amount can be split the same way again. */
function existingSplit(existing: ExistingExpense, amountChanged: boolean): Split {
  const payer = String(existing.paid_by ?? existing.user_id);
  const shares = existing.shares ?? [];
  if (!shares.length) return { type: 'equal', user_ids: [payer] }; // rows from before splitting existed
  if (existing.split_type === 'percent') {
    return { type: 'percent', shares: shares.map((share) => ({ user_id: String(share.user_id), percent: share.percent ?? 0 })) };
  }
  if (existing.split_type === 'exact') {
    if (amountChanged) throw new ApiError(400, 'Send the split again: exact amounts must add up to the new total.');
    return { type: 'exact', shares: shares.map((share) => ({ user_id: String(share.user_id), amount: share.amount })) };
  }
  return { type: 'equal', user_ids: shares.map((share) => String(share.user_id)) };
}

/**
 * Works out each person's share (in whole cents, so it always adds up exactly), converts the
 * total into the trip currency with the rate of the expense date, and freezes that rate.
 */
async function price(trip: TripInfo, { amount, currency, date, paidBy, split, manualRate }: PriceInput) {
  const total = toMinor(amount, currency);
  let weights: number[];
  let userIds: string[];
  let percents: (number | null)[];
  if (split.type === 'equal') {
    userIds = split.user_ids;
    weights = userIds.map(() => 1);
    percents = userIds.map(() => null);
  } else if (split.type === 'percent') {
    userIds = split.shares.map((share) => share.user_id);
    percents = split.shares.map((share) => share.percent);
    if (Math.abs(percents.reduce((a: number, b) => a + (b ?? 0), 0) - 100) > 0.001) throw new ApiError(400, 'Percentages must add up to 100.');
    weights = percents as number[];
  } else {
    userIds = split.shares.map((share) => share.user_id);
    weights = split.shares.map((share) => toMinor(share.amount, currency));
    percents = userIds.map(() => null);
    if (weights.reduce((a, b) => a + b, 0) !== total) throw new ApiError(400, `The split amounts must add up to ${amount} ${currency}.`);
  }
  const shareMinor = split.type === 'exact' ? weights : allocate(total, weights);

  const base = trip.currency;
  const fx: RateResult = currency === base
    ? { rate: 1, rate_date: date, source: 'same' }
    : manualRate ? { rate: manualRate, rate_date: date, source: 'manual' } : await getRate(currency, base, date);
  const baseTotal = Math.round(fromMinor(total, currency) * fx.rate * 10 ** currencyDigits(base));
  const baseShares = allocate(baseTotal, shareMinor.some((part) => part > 0) ? shareMinor : shareMinor.map(() => 1));

  return {
    amount: fromMinor(total, currency),
    currency,
    paid_by: paidBy,
    split_type: split.type,
    shares: userIds.map((user_id, index) => ({
      user_id,
      amount: fromMinor(shareMinor[index], currency),
      amount_in_base: fromMinor(baseShares[index], base),
      percent: percents[index],
    })),
    amount_in_base: fromMinor(baseTotal, base),
    fx: { base, rate: fx.rate, rate_date: fx.rate_date, source: fx.source },
  };
}

/** Expenses of one trip, or of every trip the user can see. Every member sees the trip's spending. */
export async function listExpenses(userId: string, { limit, offset }: Page, tripId?: string) {
  if (tripId) await requireTripRole(userId, tripId, 'viewer');
  const filter = tripId ? { trip_id: tripId } : { trip_id: { $in: await accessibleTripIds(userId) } };
  return Expense.find(filter).sort({ expense_date: -1, created_at: -1, _id: 1 }).skip(offset).limit(limit);
}

export async function getExpense(userId: string, id: string) {
  const { record } = await requireTripRecord(await Expense.findById(id), userId, 'viewer', NOT_FOUND);
  return record;
}

/** Editors and the owner add expenses; `user_id` records who entered it, `paid_by` who paid. */
export async function createExpense(userId: string, input: CreateExpense) {
  const { trip } = await requireTripRole(userId, input.trip_id, 'editor', 'The linked trip was not found.');
  const { split, paid_by, exchange_rate, currency, trip_id, ...rest } = input;
  const paidBy = paid_by ?? userId;
  const chosenSplit = split ?? { type: 'equal' as const, user_ids: [paidBy] };
  await requireParticipants(trip, [paidBy, ...(chosenSplit.type === 'equal' ? chosenSplit.user_ids : chosenSplit.shares.map((share) => share.user_id))]);
  const priced = await price(trip, {
    amount: input.amount, currency: currency ?? trip.currency, date: input.expense_date, paidBy, split: chosenSplit, manualRate: exchange_rate,
  });
  return Expense.create({ ...rest, ...priced, trip_id, user_id: userId });
}

export async function updateExpense(userId: string, id: string, input: UpdateExpense) {
  const { record: existing, trip } = await requireTripRecord(await Expense.findById(id), userId, 'editor', NOT_FOUND);
  const { split, paid_by, exchange_rate, currency, amount, expense_date, ...plain } = input;
  const moneyChanged = [split, paid_by, exchange_rate, currency, amount, expense_date].some((value) => value !== undefined);
  let priced = {};
  if (moneyChanged) {
    const newIds = [...(paid_by ? [paid_by] : []), ...(split ? (split.type === 'equal' ? split.user_ids : split.shares.map((share) => share.user_id)) : [])];
    if (newIds.length) await requireParticipants(trip, newIds);
    const amountChanged = (amount !== undefined && amount !== existing.amount) || (currency !== undefined && currency !== existing.currency);
    priced = await price(trip, {
      amount: amount ?? existing.amount,
      currency: currency ?? existing.currency ?? trip.currency,
      date: expense_date ?? existing.expense_date,
      paidBy: paid_by ?? String(existing.paid_by ?? existing.user_id),
      split: split ?? existingSplit(existing, amountChanged),
      // A rate typed in earlier stays, unless the currency changes or a new one is sent.
      manualRate: exchange_rate ?? (existing.fx?.source === 'manual' && currency === undefined ? existing.fx.rate ?? undefined : undefined),
    });
  }
  const expense = await Expense.findByIdAndUpdate(id, { $set: { ...plain, ...(expense_date ? { expense_date } : {}), ...priced } }, UPDATE_OPTIONS);
  if (!expense) throw new ApiError(404, NOT_FOUND);
  return expense;
}

export async function deleteExpense(userId: string, id: string) {
  await requireTripRecord(await Expense.findById(id), userId, 'editor', NOT_FOUND);
  await Expense.deleteOne({ _id: id });
}

/** Records a payment between two members ("Ana paid Marko back 20 EUR"). */
export async function createSettlementExpense(trip: TripInfo, enteredBy: string, input: { from: string; to: string; amount: number; currency: string; date: string }) {
  await requireParticipants(trip, [input.from, input.to]);
  const priced = await price(trip, {
    amount: input.amount, currency: input.currency, date: input.date, paidBy: input.from,
    split: { type: 'exact', shares: [{ user_id: input.to, amount: input.amount }] },
  });
  return Expense.create({
    ...priced, trip_id: trip._id, user_id: enteredBy, title: 'Settlement', category: 'other', expense_date: input.date, is_settlement: true,
  });
}

/**
 * When the trip currency changes, every expense is converted again into the new currency.
 * Splits stay the same; rates typed in by hand no longer fit and are looked up instead.
 */
export async function repriceTripExpenses(trip: TripInfo) {
  const expenses = await Expense.find({ trip_id: trip._id });
  for (const expense of expenses) {
    const priced = await price(trip, {
      amount: expense.amount,
      currency: expense.currency ?? (expense.fx?.base || trip.currency),
      date: expense.expense_date,
      paidBy: String(expense.paid_by ?? expense.user_id),
      split: existingSplit(expense as unknown as ExistingExpense, false),
    });
    await Expense.updateOne({ _id: expense._id }, { $set: priced });
  }
}
