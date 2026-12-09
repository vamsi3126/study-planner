export class StorageError extends Error {
  public readonly code: string;
  public readonly status?: number;

  constructor(message: string, code: string, status?: number) {
    super(message);
    this.name = "StorageError";
    this.code = code;
    this.status = status;
  }
}

export class StorageSecurityError extends StorageError {
  constructor(message: string, status?: number) {
    super(message, "STORAGE_SECURITY_ERROR", status);
    this.name = "StorageSecurityError";
  }
}

export class StorageNotFoundError extends StorageError {
  constructor(path: string) {
    super(`Storage record not found: ${path}`, "STORAGE_NOT_FOUND", 404);
    this.name = "StorageNotFoundError";
  }
}

export class StorageConflictError extends StorageError {
  constructor(message = "Optimistic concurrency conflict on storage write") {
    super(message, "STORAGE_CONFLICT", 409);
    this.name = "StorageConflictError";
  }
}

export class StorageRateLimitError extends StorageError {
  public readonly resetAtMs: number;

  constructor(message: string, resetAtMs: number) {
    super(message, "STORAGE_RATE_LIMIT", 429);
    this.name = "StorageRateLimitError";
    this.resetAtMs = resetAtMs;
  }
}

export class StorageValidationError extends StorageError {
  constructor(message: string) {
    super(message, "STORAGE_VALIDATION_ERROR", 400);
    this.name = "StorageValidationError";
  }
}
