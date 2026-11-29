export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** 可选 HTML；忘记密码邮件只发送纯文本。 */
  html?: string;
}

/** 业务层只依赖此接口；测试可注入内存 transport，生产使用 Workers SMTP。 */
export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}
