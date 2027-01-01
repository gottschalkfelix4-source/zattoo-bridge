/** Fehler mit stabiler, API-tauglicher Kennung und sicherer Meldung für die Oberfläche. */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  /** Serverseitig vorgegebenes Warteintervall (z. B. `Retry-After` bei HTTP 429), in Millisekunden. */
  readonly retryAfterMs?: number;

  constructor(code: string, message: string, status = 500, retryable = false, retryAfterMs?: number) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

export function errorToPublic(error: unknown): { code: string; message: string } {
  if (error instanceof AppError) return { code: error.code, message: error.message };
  return { code: 'INTERNAL_ERROR', message: 'Interner Fehler. Weitere Details stehen im Server-Log.' };
}
