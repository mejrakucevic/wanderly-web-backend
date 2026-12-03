import { z } from 'zod';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const register = z.strictObject({ email, password: z.string().min(8).max(72) });
export const login = z.strictObject({ email, password: z.string().min(1).max(72) });
export const changePassword = z.strictObject({
  current_password: z.string().min(1).max(72),
  new_password: z.string().min(8).max(72),
}).refine((value) => value.current_password !== value.new_password, { message: 'Choose a different password.', path: ['new_password'] });
export const deleteAccount = z.strictObject({ password: z.string().min(1).max(72) });
export type Credentials = z.infer<typeof login>;
