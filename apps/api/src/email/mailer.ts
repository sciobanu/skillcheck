import nodemailer, { type Transporter } from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** An iCalendar meeting request (METHOD:REQUEST) sent with the mail. */
  calendar?: { ics: string };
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
      const { calendar, ...rest } = m;
      await this.transport.sendMail({
        from: this.from,
        ...rest,
        ...(calendar === undefined ? {} : { icalEvent: { method: "REQUEST", content: calendar.ics } }),
      });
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
  /** Microsoft Entra's AADSTS error number, from a failed Graph token request. */
  readonly aadsts?: number;

  constructor(err: unknown) {
    const { code, responseCode, aadsts } = (err ?? {}) as { code?: unknown; responseCode?: unknown; aadsts?: unknown };
    const entra = typeof aadsts === "number" ? aadsts : undefined;
    super(
      `email not sent (code ${String(code)}, response ${String(responseCode)}${entra === undefined ? "" : `, AADSTS${entra}`})`,
    );
    this.name = "MailError";
    this.code = code;
    this.responseCode = responseCode;
    if (entra !== undefined) this.aadsts = entra;
  }
}

/** Collects mails in memory, for tests. */
export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = [];

  async send(m: Mail): Promise<void> {
    this.sent.push(m);
  }
}
