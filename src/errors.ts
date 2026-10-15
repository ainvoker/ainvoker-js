/**
 * Known AInvoker API / SDK error codes.
 * Unknown server codes remain assignable via the open string union.
 */
export type AInvokerErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT"
  | "UPSTREAM_ERROR"
  | "PROVIDER_UNAVAILABLE"
  | "INTERNAL_ERROR"
  | "NETWORK_ERROR"
  | "INVALID_RESPONSE"
  | "HTTP_ERROR"
  | (string & {})

/**
 * Error thrown when the AInvoker API returns a non-success response
 * or the response body cannot be parsed as expected.
 */
export class AInvokerError extends Error {
  readonly status: number
  readonly code: AInvokerErrorCode
  /** Parsed response body when available (error envelope or raw JSON). */
  readonly body: unknown

  constructor(
    status: number,
    code: AInvokerErrorCode,
    message: string,
    body: unknown = undefined,
  ) {
    super(message)
    this.name = "AInvokerError"
    this.status = status
    this.code = code
    this.body = body
  }
}

/** Type guard for {@link AInvokerError}. */
export function isAInvokerError(error: unknown): error is AInvokerError {
  return error instanceof AInvokerError
}
