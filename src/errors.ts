/**
 * Known AInvoker API / SDK error codes.
 * Unknown server codes remain assignable via the open string union.
 */
export type AinvokerErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT"
  | "UPSTREAM_ERROR"
  | "INTERNAL_ERROR"
  | "NETWORK_ERROR"
  | "INVALID_RESPONSE"
  | "HTTP_ERROR"
  | (string & {})

/**
 * Error thrown when the AInvoker API returns a non-success response
 * or the response body cannot be parsed as expected.
 */
export class AinvokerError extends Error {
  readonly status: number
  readonly code: AinvokerErrorCode
  /** Parsed response body when available (error envelope or raw JSON). */
  readonly body: unknown

  constructor(
    status: number,
    code: AinvokerErrorCode,
    message: string,
    body: unknown = undefined,
  ) {
    super(message)
    this.name = "AinvokerError"
    this.status = status
    this.code = code
    this.body = body
  }
}

/** Type guard for {@link AinvokerError}. */
export function isAinvokerError(error: unknown): error is AinvokerError {
  return error instanceof AinvokerError
}
