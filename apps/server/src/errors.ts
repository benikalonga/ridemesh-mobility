/** A business rule was violated; the command is rejected and will not be retried. */
export class DomainError extends Error {
  constructor(message: string, readonly code = 'DOMAIN_RULE') {
    super(message);
    this.name = 'DomainError';
  }
}

/** The command was based on stale state; the client must reconcile. */
export class ConflictError extends Error {
  constructor(message: string, readonly serverState?: unknown) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = 'NotFoundError';
  }
}

export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DomainError(message);
}
