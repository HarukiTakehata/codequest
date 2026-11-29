import type { SmtpConfig } from "./config";
import { normalizeSmtpError, SmtpError } from "./errors";
import { addressOnly, base64Text, buildMimeMessage } from "./message";
import { SmtpSession, withTimeout, type MailSocket, type SocketConnect } from "./smtp-session";
import type { MailMessage, MailTransport } from "./transport";

type Extensions = Map<string, string>;

async function ehlo(session: SmtpSession, host: string): Promise<Extensions> {
  await session.send(`EHLO ${host}`);
  const lines = await session.reply([250]);
  const extensions: Extensions = new Map();
  for (const line of lines.slice(1)) {
    const match = /^\d{3}[- ](?<name>\S+)(?<rest>.*)$/.exec(line);
    if (match?.groups?.name) extensions.set(match.groups.name.toUpperCase(), (match.groups.rest ?? "").trim());
  }
  return extensions;
}

async function authenticate(session: SmtpSession, config: SmtpConfig, extensions: Extensions): Promise<void> {
  if (!config.user || !config.password) return;
  const advertised = (extensions.get("AUTH") ?? "").toUpperCase();
  const offers = (name: string) => !advertised || advertised.includes(name);
  if (offers("PLAIN")) {
    await session.send(`AUTH PLAIN ${base64Text(`\0${config.user}\0${config.password}`)}`);
    await session.reply([235], "SMTP_AUTHENTICATION");
    return;
  }
  if (offers("LOGIN")) {
    await session.send("AUTH LOGIN");
    await session.reply([334], "SMTP_AUTHENTICATION");
    await session.send(base64Text(config.user));
    await session.reply([334], "SMTP_AUTHENTICATION");
    await session.send(base64Text(config.password));
    await session.reply([235], "SMTP_AUTHENTICATION");
    return;
  }
  throw new SmtpError("SMTP_AUTHENTICATION");
}

/** 与 cloudflare:sockets 解耦，以便用 fake socket 做无网络协议测试。 */
export async function sendSmtpMessage(
  config: SmtpConfig, message: MailMessage, connect: SocketConnect,
): Promise<void> {
  const wire = buildMimeMessage(message, config.from, config.host);
  const secureTransport = config.secure === "tls" ? "on" : config.secure === "starttls" ? "starttls" : "off";
  let socket: MailSocket | undefined;
  let session: SmtpSession | undefined;
  try {
    socket = await connect(
      { hostname: config.host, port: config.port },
      { secureTransport, allowHalfOpen: false },
    );
    await withTimeout(socket.opened, "SMTP connect");
    session = new SmtpSession(socket);
    await session.reply([220], "SMTP_CONNECTION");
    let extensions = await ehlo(session, config.host);
    if (config.secure === "starttls") {
      if (!extensions.has("STARTTLS")) throw new SmtpError("SMTP_STARTTLS");
      await session.send("STARTTLS");
      await session.reply([220], "SMTP_STARTTLS");
      try {
        const upgraded = socket.startTls({ expectedServerHostname: config.host });
        socket = upgraded;
        session.upgrade(upgraded);
        await withTimeout(upgraded.opened, "SMTP TLS handshake");
      } catch (error) {
        if (error instanceof SmtpError) throw error;
        throw new SmtpError("SMTP_STARTTLS");
      }
      // RFC 3207：TLS 后服务器不会重发 220 问候，直接重新 EHLO。
      extensions = await ehlo(session, config.host);
    }
    await authenticate(session, config, extensions);
    await session.send(`MAIL FROM:<${addressOnly(config.from)}>`);
    await session.reply([250]);
    await session.send(`RCPT TO:<${addressOnly(message.to)}>`);
    await session.reply([250, 251], "SMTP_RECIPIENT_REJECTED");
    await session.send("DATA");
    await session.reply([354]);
    await session.send(`${wire}\r\n.`);
    await session.reply([250]);
    try { await session.send("QUIT"); } catch { /* 已接受 DATA 后，QUIT 仅尽力而为。 */ }
  } catch (error) {
    throw normalizeSmtpError(error);
  } finally {
    if (session) await session.close();
    else if (socket) await socket.close().catch(() => {});
  }
}

export function smtpTransport(config: SmtpConfig, connect: SocketConnect): MailTransport {
  return { send: (message) => sendSmtpMessage(config, message, connect) };
}
