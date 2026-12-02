/**
 * Database errors the routes answer in words. On this site's driver a
 * duplicate can reach us either as Prisma's `P2002` or as the raw Postgres
 * code (`23505`, under `originalCode`) — check both, so a duplicate is a 409,
 * never a 500. A site upgraded to the platform's socket driver gets `P2002`
 * only; this keeps working there too.
 */
type DbError = {code?: unknown; originalCode?: unknown; cause?: {originalCode?: unknown; code?: unknown}};

export function isUniqueViolation(err: unknown): boolean {
  const e = (err ?? {}) as DbError;
  return e.code === 'P2002' || e.originalCode === '23505' || e.cause?.originalCode === '23505' || e.cause?.code === '23505';
}

/** A row another row still points at (a category that still has dishes). */
export function isForeignKeyViolation(err: unknown): boolean {
  const e = (err ?? {}) as DbError;
  return e.code === 'P2003' || e.originalCode === '23503' || e.cause?.originalCode === '23503' || e.cause?.code === '23503';
}

/** `update` / `delete` found no row. */
export const isNotFound = (err: unknown) => ((err ?? {}) as DbError).code === 'P2025';
