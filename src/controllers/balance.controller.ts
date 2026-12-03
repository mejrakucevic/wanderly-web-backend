import type { Request } from 'express';
import * as balanceService from '../services/balance.service.js';
import { getRate } from '../services/fx.service.js';
import type { AuthResponse } from '../types/api.js';
import { objectId } from '../validators/common.validator.js';
import { createSettlement, rateQuery } from '../validators/expense.validator.js';

export async function balances(req: Request, res: AuthResponse) {
  res.json(await balanceService.getBalances(res.locals.userId, objectId.parse(req.params.id)));
}

export async function settle(req: Request, res: AuthResponse) {
  const input = createSettlement.parse(req.body);
  res.status(201).json(await balanceService.recordSettlement(res.locals.userId, objectId.parse(req.params.id), input));
}

/** Rate preview for the expense form, e.g. /api/currencies/rate?from=EUR&to=BAM&date=2027-06-02 */
export async function rate(req: Request, res: AuthResponse) {
  const { from, to, date } = rateQuery.parse(req.query);
  const day = date ?? new Date().toISOString().slice(0, 10);
  res.json({ from, to, date: day, ...(await getRate(from, to, day)) });
}
