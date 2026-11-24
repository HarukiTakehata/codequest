import { connect } from "cloudflare:sockets";
import type { SmtpConfig } from "./config";
import { SmtpError } from "./errors";
import { smtpTransport } from "./smtp-protocol";
import type { SocketConnect } from "./smtp-session";
import type { MailTransport } from "./transport";

/** 生产 transport 只接收已解析配置；第二个参数仅供协议测试注入 fake socket。 */
export function createSmtpTransport(config: SmtpConfig | null, connectFn: SocketConnect = connect): MailTransport {
  if (!config) throw new SmtpError("SMTP_CONFIGURATION");
  return smtpTransport(config, connectFn);
}
