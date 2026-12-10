/** Errors the domain layer throws; routes turn them into HTTP statuses, the MCP server into tool errors. */
export class DomainError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}
export class NotFoundError extends DomainError {
  constructor(what = 'Campaign') {
    super(`${what} not found`, 404)
  }
}
export const forbidden = (message) => new DomainError(message, 403)
export const invalid = (message) => new DomainError(message, 400)
