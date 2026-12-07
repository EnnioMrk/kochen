/**
 * The error type of every API call.
 *
 * It lives in its own module so the error text mapper can read it without
 * loading the API client and the platform account code.
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
