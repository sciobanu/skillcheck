import nodemailer, { type Transporter } from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(m: Mail): Promise<void>;
}

export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport({
      url: smtpUrl,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(m: Mail): Promise<void> {
    try {
      await this.transport.sendMail({ from: this.from, ...m });
    } catch (err) {
      throw new MailError(err);
    }
  }
}

/**
 * A failed send without the recipient: nodemailer's errors quote addresses in their message, response and
 * `rejected` lists, and callers log errors. Keeps only the error code and the SMTP response code.
 */
export class MailError extends Error {
  readonly code: unknown;
  readonly responseCode: unknown;

  constructor(err: unknown) {
    const { code, responseCode } = (err ?? {}) as { code?: unknown; responseCode?: unknown };
    super(`email not sent (code ${String(code)}, response ${String(responseCode)})`);
    this.name = "MailError";
    this.code = code;
    this.responseCode = responseCode;
  }
}

/** Collects mails in memory, for tests. */
export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = [];

  async send(m: Mail): Promise<void> {
    this.sent.push(m);
  }
}
