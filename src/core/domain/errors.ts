export class MukiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly recoverable: boolean = true
  ) {
    super(message);
    this.name = 'MukiError';
  }
}

export class CloudConsentRequiredError extends MukiError {
  constructor(operation: string) {
    super(
      'CLOUD_CONSENT_REQUIRED',
      `Blocked external AI call for "${operation}": Cloud AI is disabled in Privacy Settings.`,
      true
    );
    this.name = 'CloudConsentRequiredError';
  }
}

export class ValidationError extends MukiError {
  constructor(message: string) {
    super('VALIDATION_ERROR', message, true);
    this.name = 'ValidationError';
  }
}

export class ProcessingError extends MukiError {
  constructor(message: string) {
    super('PROCESSING_ERROR', message, true);
    this.name = 'ProcessingError';
  }
}

export class NotFoundError extends MukiError {
  constructor(entity: string, id: string) {
    super('NOT_FOUND', `${entity} with id "${id}" was not found.`, false);
    this.name = 'NotFoundError';
  }
}
