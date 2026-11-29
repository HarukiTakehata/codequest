export type SmtpErrorCode =
  | "SMTP_CONFIGURATION"
  | "SMTP_CONNECTION"
  | "SMTP_TIMEOUT"
  | "SMTP_AUTHENTICATION"
  | "SMTP_RECIPIENT_REJECTED"
  | "SMTP_STARTTLS"
  | "SMTP_PROTOCOL";

/** 不携带 SMTP 原始响应、凭据或邮件内容，便于安全日志分类。 */
export class SmtpError extends Error {
  constructor(readonly code: SmtpErrorCode, message = "SMTP transport failed") {
    super(message);
    this.name = "SmtpError";
  }
}

export function normalizeSmtpError(error: unknown): SmtpError {
  if (error instanceof SmtpError) return error;
  return new SmtpError("SMTP_CONNECTION");
}

export function smtpErrorCode(error: unknown): SmtpErrorCode {
  return error instanceof SmtpError ? error.code : "SMTP_CONNECTION";
}
