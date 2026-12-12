import { type Mail, MailError, type Mailer } from "./mailer.js";

export interface GraphCredentials {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

const TIMEOUT_MS = 20_000;
// A token is renewed this long before it expires.
const EXPIRY_MARGIN_MS = 60_000;
// Throttled (429) or unavailable (503): one more try after Retry-After, at most this long, so a send stays bounded.
const DEFAULT_RETRY_WAIT_MS = 2_000;
const MAX_RETRY_WAIT_MS = 10_000;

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
 * Sends through Microsoft Graph as one Exchange Online mailbox, with the client credentials of an app registration
 * authorised for Mail.Send on that mailbox (Exchange RBAC for Applications or an application access policy). Graph
 * shows the mailbox's own display name, so only the address of MAIL_FROM is used.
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
      ...(m.calendar === undefined
        ? {}
        : {
            attachments: [
              {
                "@odata.type": "#microsoft.graph.fileAttachment",
                name: "invite.ics",
                contentType: "text/calendar; charset=utf-8; method=REQUEST",
                contentBytes: Buffer.from(m.calendar.ics, "utf8").toString("base64"),
              },
            ],
          }),
    };
    const body = JSON.stringify({ message, saveToSentItems: false });
    let { res, token } = await this.post(body);
    if (res.status === 401) {
      // A token revoked or expired early: one fresh token, one more try. Another send may have renewed it already.
      if (this.cached === token) this.cached = undefined;
      await res.body?.cancel();
      ({ res, token } = await this.post(body));
    }
    if (res.status === 429 || res.status === 503) {
      const wait = retryWait(res.headers.get("retry-after"));
      await res.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, wait));
      ({ res } = await this.post(body));
    }
    if (!res.ok) throw await graphError(res);
  }

  private async post(body: string): Promise<{ res: Response; token: Token }> {
    const token = await this.accessToken();
    const res = await call(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(this.sender)}/sendMail`, {
      method: "POST",
      headers: { authorization: `Bearer ${token.value}`, "content-type": "application/json" },
      body,
    });
    return { res, token };
  }

  private async accessToken(): Promise<Token> {
    if (this.cached !== undefined && Date.now() < this.cached.expiresAt) return this.cached;
    // Shared by concurrent sends, so they wait for one request.
    this.pending ??= this.fetchToken()
      .then((t) => {
        this.cached = t;
        return t;
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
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

/** Retry-After in seconds; an HTTP date or nothing gets the default. */
function retryWait(header: string | null): number {
  const seconds = header === null || header.trim() === "" ? NaN : Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_RETRY_WAIT_MS;
  return Math.min(seconds * 1000, MAX_RETRY_WAIT_MS);
}

/**
 * Only the HTTP status, Graph's error code and, from the token endpoint, the first AADSTS number (such as 7000222,
 * an expired client secret): the message and description can quote the mailbox, and the response
 * never carries the token or the secret, but nothing else is needed to tell what failed.
 */
async function graphError(res: Response): Promise<MailError> {
  const json = (await res.json().catch(() => undefined)) as { error?: unknown; error_codes?: unknown } | undefined;
  const error = json?.error;
  // Graph: { error: { code } }; the token endpoint: { error: "invalid_client", error_codes: [7000222] }.
  const code = typeof error === "string" ? error : (error as { code?: unknown } | undefined)?.code;
  const first: unknown = Array.isArray(json?.error_codes) ? json.error_codes[0] : undefined;
  const aadsts = typeof first === "number" && Number.isSafeInteger(first) && first > 0 ? first : undefined;
  return new MailError({ code: safeCode(code), responseCode: res.status, aadsts });
}

function safeCode(code: unknown): string | undefined {
  return typeof code === "string" && /^[A-Za-z0-9_.]{1,64}$/.test(code) ? code : undefined;
}
