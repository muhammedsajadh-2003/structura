export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (what = 'Record') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);
export const paymentRequired = (message: string, details?: unknown) => new AppError(402, 'SUBSCRIPTION_REQUIRED', message, details);
export const limitReached = (message: string, details?: unknown) => new AppError(403, 'PLAN_LIMIT_REACHED', message, details);
export const featureLocked = (feature: string) => new AppError(403, 'FEATURE_NOT_IN_PLAN', `Your subscription plan does not include ${feature}. Upgrade to unlock it.`, { feature });

/** Translate Postgres errors into API errors. */
export function fromPg(err: any): AppError | null {
  if (!err || typeof err.code !== 'string') return null;
  switch (err.code) {
    case '23505': {
      const detail: string = err.detail || '';
      const m = detail.match(/\(([^)]+)\)=\(([^)]+)\)/);
      return conflict(m ? `A record with ${m[1].replace(/_/g, ' ')} "${m[2]}" already exists` : 'Duplicate record');
    }
    case '23503': return badRequest('Referenced record does not exist or belongs to another workspace');
    case '23514': return badRequest(`Validation failed (${err.constraint || 'check'})`);
    case '22P02': return badRequest('Invalid identifier format');
    case 'P0001': return badRequest(err.message);
    case '42501': return forbidden('Row-level security blocked this operation');
    default: return null;
  }
}
