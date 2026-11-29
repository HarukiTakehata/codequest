import { SmtpError } from "./errors";
import type { MailMessage } from "./transport";

const encoder = new TextEncoder();

export function base64Text(value: string): string {
  const bytes = encoder.encode(value);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function rfc2047(value: string): string {
  return `=?UTF-8?B?${base64Text(value)}?=`;
}

function fold(value: string): string {
  const lines: string[] = [];
  for (let index = 0; index < value.length; index += 76) lines.push(value.slice(index, index + 76));
  return lines.join("\r\n");
}

function safeHeader(value: string): string {
  if (/[\x00\r\n]/.test(value)) throw new SmtpError("SMTP_CONFIGURATION");
  return value;
}

export function addressOnly(value: string): string {
  const address = (/<([^>]+)>/.exec(value)?.[1] ?? value).trim();
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(address)) throw new SmtpError("SMTP_CONFIGURATION");
  return address;
}

/** 独立实现：RFC 2047 主题、base64 文本与可选 multipart/alternative。 */
export function buildMimeMessage(message: MailMessage, from: string, hostname: string): string {
  addressOnly(message.to);
  safeHeader(message.to);
  safeHeader(from);
  safeHeader(message.subject);
  const headers = [
    `From: ${from}`,
    `To: ${message.to}`,
    `Subject: ${rfc2047(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${hostname}>`,
    "MIME-Version: 1.0",
  ];
  const parts: string[] = [];
  if (message.html !== undefined) {
    const boundary = `----=_CodeQuest_${crypto.randomUUID().replace(/-/g, "")}`;
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    parts.push(
      `--${boundary}`, "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64", "", fold(base64Text(message.text)),
      `--${boundary}`, "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: base64", "", fold(base64Text(message.html)),
      `--${boundary}--`,
    );
  } else {
    headers.push("Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64");
    parts.push("", fold(base64Text(message.text)));
  }
  // base64 正文通常不含点开头行；仍统一做 SMTP dot-stuffing 防护。
  return [...headers, "", ...parts].join("\r\n").replace(/^\./gm, "..");
}
