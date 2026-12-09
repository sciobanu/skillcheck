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
    await this.transport.sendMail({ from: this.from, ...m });
  }
}

/** Collects mails in memory, for tests. */
export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = [];

  async send(m: Mail): Promise<void> {
    this.sent.push(m);
  }
}
