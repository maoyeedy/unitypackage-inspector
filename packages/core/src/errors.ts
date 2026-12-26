export class UnityPackageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UnityPackageError";
  }
}

export class NotGzipError extends UnityPackageError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "NotGzipError";
  }
}

export class NotAUnityPackageError extends UnityPackageError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "NotAUnityPackageError";
  }
}

export class CorruptArchiveError extends UnityPackageError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CorruptArchiveError";
  }
}

export class PackageTooLargeError extends UnityPackageError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PackageTooLargeError";
  }
}
