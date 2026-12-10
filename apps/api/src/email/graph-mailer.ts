import { type Mail, MailError, type Mailer } from "./mailer.js";

export interface GraphCredentials {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

const TIMEOUT_MS = 20_000;
// A token is renewed this long before it expires.
const EXPIRY_MARGIN_MS = 60_000;

/** The address in "Name <address>" or a bare address. */
export function senderAddress(from: string): string {
  const address = (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim();
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(address)) throw new Error("MAIL_FROM has no valid email address");
  return address;
}

interface Token {
  value: string;
  expiresAt: number;
}

/**
 * Sends through Microsoft Graph as one Exchange Online mailbox, with an app registration's client credentials
 * (application permission Mail.Send). Graph shows the mailbox's own display name, so only the address of MAIL_FROM
 * is used.
 */
export class GraphMailer implements Mailer {
  private readonly sender: string;
  private cached: Token | undefined;
  private pending: Promise<Token> | undefined;

  constructor(
    private readonly credentials: GraphCredentials,
    from: string,
  ) {
    this.sender = senderAddress(from);
  }

  async send(m: Mail): Promise<void> {
    const message = {
      subject: m.subject,
      body: m.html === undefined ? { contentType: "Text", content: m.text } : { contentType: "HTML", content: m.html },
      from: { emailAddress: { address: this.sender } },
      toRecipients: [{ emailAddress: { address: m.to } }],
    };
    const body = JSON.stringify({ message, saveToSentItems: true });
    let res = await this.post(body);
    if (res.status === 401) {
      // A token revoked or expired early: one fresh token, one more try.
      this.cached = undefined;
      await res.body?.cancel();
      res = await this.post(body);
    }
    if (!res.ok) throw await graphError(res);
  }

  private async post(body: string): Promise<Response> {
    const token = await this.accessToken();
    return call(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(this.sender)}/sendMail`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body,
    });
  }

  private async accessToken(): Promise<string> {
    if (this.cached !== undefined && Date.now() < this.cached.expiresAt) return this.cached.value;
    // Shared by concurrent sends, so they wait for one request.
    this.pending ??= this.fetchToken().finally(() => {
      this.pending = undefined;
    });
    this.cached = await this.pending;
    return this.cached.value;
  }

  private async fetchToken(): Promise<Token> {
    const { tenantId, clientId, clientSecret } = this.credentials;
    const res = await call(`https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: clientId,
        client_secret: clientSecret,
        scope: "https://graph.microsoft.com/.default",
      }).toString(),
    });
    if (!res.ok) throw await graphError(res);
    const json = (await res.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown };
    const expiresIn = Number(json.expires_in);
    if (typeof json.access_token !== "string" || !Number.isFinite(expiresIn)) {
      throw new MailError({ code: "InvalidTokenResponse", responseCode: res.status });
    }
    return { value: json.access_token, expiresAt: Date.now() + expiresIn * 1000 - EXPIRY_MARGIN_MS };
  }
}

async function call(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    // The cause of a failed fetch can name the host; keep only a code.
    const e = err as { name?: unknown; cause?: { code?: unknown } };
    throw new MailError({ code: safeCode(e.cause?.code) ?? safeCode(e.name) });
  }
}

/**
 * Only the HTTP status and Graph's error code: the message and description can quote the mailbox, and the response
 * never carries the token or the secret, but nothing else is needed to tell what failed.
 */
async function graphError(res: Response): Promise<MailError> {
  const json = (await res.json().catch(() => undefined)) as { error?: unknown } | undefined;
  const error = json?.error;
  // Graph: { error: { code } }; the token endpoint: { error: "invalid_client" }.
  const code = typeof error === "string" ? error : (error as { code?: unknown } | undefined)?.code;
  return new MailError({ code: safeCode(code), responseCode: res.status });
}

function safeCode(code: unknown): string | undefined {
  return typeof code === "string" && /^[A-Za-z0-9_.]{1,64}$/.test(code) ? code : undefined;
}
