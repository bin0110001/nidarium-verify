export class ImpactError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = 'ImpactError';
    this.exitCode = exitCode;
  }
}

export class ConfigError extends ImpactError {
  constructor(message) {
    super(message, 4);
    this.name = 'ConfigError';
  }
}

export class GitError extends ImpactError {
  constructor(message) {
    super(message, 4);
    this.name = 'GitError';
  }
}

export class UsageError extends ImpactError {
  constructor(message) {
    super(message, 4);
    this.name = 'UsageError';
  }
}
