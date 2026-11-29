import type { Database } from "./db";
import type { MailTransport } from "./lib/mail/transport";
import type { Env, UserRow } from "./types";

export type AppEnv = {
  Bindings: Env;
  Variables: {
    requestId: string;
    user: UserRow;
    db: Database;
    mailTransport: MailTransport | null;
  };
};
