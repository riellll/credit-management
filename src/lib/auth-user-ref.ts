import { Types } from 'mongoose';

/**
 * Filter value matching a Better Auth `userId` reference in the `session` and
 * `account` collections, whichever form it was written in.
 *
 * Better Auth's MongoDB adapter stores these references as ObjectIds, but the
 * Mongoose schemas here declare them as strings — so a query through the model
 * (`BetterAuthSession.deleteMany({ userId })`) is cast to a string and silently
 * matches nothing, leaving orphaned rows behind. Use this with the native
 * collection (`Model.collection.deleteMany`), which skips that cast. The string
 * form is kept so rows written by any other path are still caught.
 */
export function authUserIdFilter(userId: string): { $in: (string | Types.ObjectId)[] } {
  const forms: (string | Types.ObjectId)[] = [userId];
  if (/^[0-9a-f]{24}$/i.test(userId)) forms.push(new Types.ObjectId(userId));
  return { $in: forms };
}
