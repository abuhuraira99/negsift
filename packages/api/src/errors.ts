export class ApiError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(
    status: ApiError['status'],
    code: string,
    message: string,
    extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const notFound = (what: string): ApiError =>
  new ApiError(404, 'not_found', `${what} was not found.`);
