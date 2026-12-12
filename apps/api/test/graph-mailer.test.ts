import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMailer } from "../src/email/create.js";
import { GraphMailer, senderAddress } from "../src/email/graph-mailer.js";
import { MailError, SmtpMailer } from "../src/email/mailer.js";

const credentials = { tenantId: "tenant-0000", clientId: "client-0000", clientSecret: "SECRET-VALUE-0000" };
const FROM = "Vettora <hello@example.test>";
const TOKEN_URL = "https://login.microsoftonline.com/tenant-0000/oauth2/v2.0/token";
const SEND_URL = "https://graph.microsoft.com/v1.0/users/hello%40example.test/sendMail";
const mail = { to: "candidate@example.test", subject: "Hi", text: "plain text" };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tokenResponse = (token: string, expiresIn = 3600) =>
  json(200, { token_type: "Bearer", access_token: token, expires_in: expiresIn });
const accepted = () => new Response(null, { status: 202 });

let fetchMock: ReturnType<typeof vi.fn>;
const calls = () => fetchMock.mock.calls as [string, RequestInit][];
const sendCalls = () => calls().filter(([url]) => url === SEND_URL);
const tokenCalls = () => calls().filter(([url]) => url === TOKEN_URL);

/** Answers token requests with token-1, token-2, … and sendMail with the queued responses (default 202). */
function respond(sendResponses: (() => Response)[] = []) {
  let tokens = 0;
  fetchMock.mockImplementation(async (url: string) => {
    if (url === TOKEN_URL) return tokenResponse(`token-${++tokens}`);
    return (sendResponses.shift() ?? accepted)();
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GraphMailer", () => {
  it("asks for a client-credentials token for Graph", async () => {
    respond();
    await new GraphMailer(credentials, FROM).send(mail);
    const [url, init] = tokenCalls()[0]!;
    expect(url).toBe(TOKEN_URL);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
      grant_type: "client_credentials",
      client_id: "client-0000",
      client_secret: "SECRET-VALUE-0000",
      scope: "https://graph.microsoft.com/.default",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("sends a text mail as the MAIL_FROM mailbox", async () => {
    respond();
    await new GraphMailer(credentials, FROM).send(mail);
    const [url, init] = sendCalls()[0]!;
    expect(url).toBe(SEND_URL);
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer token-1");
    expect(headers.get("content-type")).toBe("application/json");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init.body))).toEqual({
      message: {
        subject: "Hi",
        body: { contentType: "Text", content: "plain text" },
        from: { emailAddress: { address: "hello@example.test" } },
        toRecipients: [{ emailAddress: { address: "candidate@example.test" } }],
      },
      // No copy in Sent Items: it would keep every personal link beyond the retention and erasure rules.
      saveToSentItems: false,
    });
  });

  it("sends the HTML body when there is one", async () => {
    respond();
    await new GraphMailer(credentials, "hello@example.test").send({ ...mail, html: "<p>hi</p>" });
    const body = JSON.parse(String(sendCalls()[0]![1].body));
    expect(body.message.body).toEqual({ contentType: "HTML", content: "<p>hi</p>" });
    expect(sendCalls()[0]![0]).toBe(SEND_URL);
  });

  it("attaches a calendar invite as invite.ics", async () => {
    respond();
    const ics = "BEGIN:VCALENDAR\r\nSUMMARY:Backend – ȘȚ\r\nEND:VCALENDAR\r\n";
    await new GraphMailer(credentials, FROM).send({ ...mail, calendar: { ics } });
    const { message } = JSON.parse(String(sendCalls()[0]![1].body));
    expect(message.attachments).toHaveLength(1);
    const [file] = message.attachments;
    expect(file).toEqual({
      "@odata.type": "#microsoft.graph.fileAttachment",
      name: "invite.ics",
      contentType: "text/calendar; charset=utf-8; method=REQUEST",
      contentBytes: expect.any(String),
    });
    expect(Buffer.from(file.contentBytes, "base64").toString("utf8")).toBe(ics);
  });

  it("has no attachments without a calendar invite", async () => {
    respond();
    await new GraphMailer(credentials, FROM).send(mail);
    expect(JSON.parse(String(sendCalls()[0]![1].body)).message).not.toHaveProperty("attachments");
  });

  it("reuses the token until a minute before it expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    respond();
    const mailer = new GraphMailer(credentials, FROM);
    await mailer.send(mail);
    vi.setSystemTime(new Date("2026-12-10T10:58:59Z"));
    await mailer.send(mail);
    expect(tokenCalls()).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-10T10:59:00Z"));
    await mailer.send(mail);
    expect(tokenCalls()).toHaveLength(2);
    expect(new Headers(sendCalls()[2]![1].headers).get("authorization")).toBe("Bearer token-2");
  });

  it("shares one token request between concurrent sends", async () => {
    respond();
    const mailer = new GraphMailer(credentials, FROM);
    await Promise.all([mailer.send(mail), mailer.send(mail), mailer.send(mail)]);
    expect(tokenCalls()).toHaveLength(1);
    expect(sendCalls()).toHaveLength(3);
  });

  it("gets a new token and retries once on 401", async () => {
    respond([() => json(401, { error: { code: "InvalidAuthenticationToken", message: "expired" } })]);
    await new GraphMailer(credentials, FROM).send(mail);
    expect(tokenCalls()).toHaveLength(2);
    expect(sendCalls().map(([, init]) => new Headers(init.headers).get("authorization"))).toEqual([
      "Bearer token-1",
      "Bearer token-2",
    ]);
  });

  it("renews the token once when concurrent sends get 401 together", async () => {
    const unauthorized = () => json(401, { error: { code: "InvalidAuthenticationToken" } });
    respond();
    const mailer = new GraphMailer(credentials, FROM);
    await mailer.send(mail);
    respond([unauthorized, unauthorized, unauthorized]);
    await Promise.all([mailer.send(mail), mailer.send(mail), mailer.send(mail)]);
    // respond() restarts its numbering, so the renewed token is token-1 of the second round.
    expect(tokenCalls()).toHaveLength(2);
    expect(sendCalls().slice(4).map(([, init]) => new Headers(init.headers).get("authorization"))).toEqual([
      "Bearer token-1",
      "Bearer token-1",
      "Bearer token-1",
    ]);
    expect(sendCalls()).toHaveLength(7);
  });

  it("keeps a renewed token when a 401 for the old one arrives late", async () => {
    let tokens = 0;
    let releaseSlow!: (r: Response) => void;
    const slow = new Promise<Response>((resolve) => (releaseSlow = resolve));
    let sends = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === TOKEN_URL) return tokenResponse(`token-${++tokens}`);
      sends++;
      if (sends === 1) return accepted(); // warm-up with token-1
      if (sends === 2) return slow; // send A, token-1, answered later
      if (sends === 3) return json(401, { error: { code: "InvalidAuthenticationToken" } }); // send B, token-1
      return accepted();
    });
    const mailer = new GraphMailer(credentials, FROM);
    await mailer.send(mail);
    const a = mailer.send(mail);
    await mailer.send(mail); // B: 401, renews to token-2, retries
    expect(tokenCalls()).toHaveLength(2);
    releaseSlow(json(401, { error: { code: "InvalidAuthenticationToken" } }));
    await a;
    expect(tokenCalls()).toHaveLength(2);
    expect(new Headers(sendCalls().at(-1)![1].headers).get("authorization")).toBe("Bearer token-2");
  });

  describe("throttling", () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout"] }));

    const waitsFor = async (response: () => Response, ms: number) => {
      respond([response]);
      const sent = new GraphMailer(credentials, FROM).send(mail);
      await vi.advanceTimersByTimeAsync(ms - 1);
      expect(sendCalls()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await sent;
      expect(sendCalls()).toHaveLength(2);
    };

    it("retries a 429 once after Retry-After", () =>
      waitsFor(() => new Response(null, { status: 429, headers: { "retry-after": "3" } }), 3000));
    it("waits 2 seconds for a 503 without Retry-After", () =>
      waitsFor(() => new Response(null, { status: 503 }), 2000));
    it("caps a long Retry-After at 10 seconds", () =>
      waitsFor(() => new Response(null, { status: 429, headers: { "retry-after": "3600" } }), 10_000));

    it("gives up after the second 429", async () => {
      const throttled = () => json(429, { error: { code: "ApplicationThrottled" } });
      respond([throttled, throttled]);
      const sent = new GraphMailer(credentials, FROM).send(mail).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(2000);
      expect(await sent).toMatchObject({ code: "ApplicationThrottled", responseCode: 429 });
      expect(sendCalls()).toHaveLength(2);
    });
  });

  it("gives up after the second 401", async () => {
    const unauthorized = () => json(401, { error: { code: "InvalidAuthenticationToken", message: "no" } });
    respond([unauthorized, unauthorized, unauthorized]);
    const err = await new GraphMailer(credentials, FROM).send(mail).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailError);
    expect(err).toMatchObject({ code: "InvalidAuthenticationToken", responseCode: 401 });
    expect(sendCalls()).toHaveLength(2);
  });

  it("reports a Graph error with only its status and code", async () => {
    respond([
      () =>
        json(403, {
          error: {
            code: "ErrorAccessDenied",
            message: "Access is denied for hello@example.test sending to candidate@example.test",
            innerError: { "request-id": "req-1", date: "2026-12-10T10:00:00" },
          },
        }),
    ]);
    const err = (await new GraphMailer(credentials, FROM).send(mail).catch((e: unknown) => e)) as MailError;
    expect(err).toBeInstanceOf(MailError);
    expect(err.message).toBe("email not sent (code ErrorAccessDenied, response 403)");
    expect(err).toMatchObject({ code: "ErrorAccessDenied", responseCode: 403 });
    const everything = JSON.stringify({ ...err, message: err.message, stack: err.stack });
    for (const leak of ["example.test", "token-1", "SECRET-VALUE-0000", "client-0000", "tenant-0000", "req-1"]) {
      expect(everything).not.toContain(leak);
    }
  });

  it("reports a token failure with only its status and error code", async () => {
    fetchMock.mockResolvedValue(
      json(401, {
        error: "invalid_client",
        error_description: "AADSTS7000215: Invalid client secret provided for app client-0000 in tenant-0000.",
      }),
    );
    const err = (await new GraphMailer(credentials, FROM).send(mail).catch((e: unknown) => e)) as MailError;
    expect(err.message).toBe("email not sent (code invalid_client, response 401)");
    expect(JSON.stringify({ ...err, message: err.message, stack: err.stack })).not.toMatch(/client-0000|tenant-0000|SECRET/);
    expect(sendCalls()).toHaveLength(0);
  });

  it("keeps the first AADSTS number of a token failure", async () => {
    fetchMock.mockResolvedValue(
      json(401, {
        error: "invalid_client",
        error_description: "AADSTS7000222: The provided client secret keys for app 'client-0000' are expired.",
        error_codes: [7000222, 50000],
        trace_id: "trace-0000",
      }),
    );
    const err = (await new GraphMailer(credentials, FROM).send(mail).catch((e: unknown) => e)) as MailError;
    expect(err.message).toBe("email not sent (code invalid_client, response 401, AADSTS7000222)");
    expect(err.aadsts).toBe(7000222);
    expect(JSON.stringify({ ...err, message: err.message, stack: err.stack })).not.toMatch(/client-0000|trace-0000|SECRET/);
    expect(sendCalls()).toHaveLength(0);
  });

  it("drops an error code that is not a plain identifier", async () => {
    respond([() => json(500, { error: { code: "candidate@example.test" } })]);
    const err = (await new GraphMailer(credentials, FROM).send(mail).catch((e: unknown) => e)) as MailError;
    expect(err.message).toBe("email not sent (code undefined, response 500)");
  });

  it("reports a network failure or timeout with only a code", async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND login.microsoftonline.com"), { code: "ENOTFOUND" }),
      }),
    );
    const err = (await new GraphMailer(credentials, FROM).send(mail).catch((e: unknown) => e)) as MailError;
    expect(err).toBeInstanceOf(MailError);
    expect(err.message).toBe("email not sent (code ENOTFOUND, response undefined)");

    fetchMock.mockRejectedValue(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    const timeout = (await new GraphMailer(credentials, FROM).send(mail).catch((e: unknown) => e)) as MailError;
    expect(timeout.message).toBe("email not sent (code TimeoutError, response undefined)");
  });

  it("fetches a new token after a failed token request", async () => {
    fetchMock.mockResolvedValueOnce(json(500, { error: "temporarily_unavailable" }));
    const mailer = new GraphMailer(credentials, FROM);
    await expect(mailer.send(mail)).rejects.toBeInstanceOf(MailError);
    respond();
    await mailer.send(mail);
    expect(sendCalls()).toHaveLength(1);
  });

  it("rejects a MAIL_FROM without an address", () => {
    expect(() => new GraphMailer(credentials, "Vettora")).toThrow(/MAIL_FROM/);
  });
});

describe("senderAddress", () => {
  it("takes the address from a display-name form", () => expect(senderAddress(FROM)).toBe("hello@example.test"));
  it("takes a bare address", () => expect(senderAddress(" hello@example.test ")).toBe("hello@example.test"));
  it("takes a quoted display name", () =>
    expect(senderAddress('"Vettora, Team" <hello@example.test>')).toBe("hello@example.test"));
});

describe("SmtpMailer", () => {
  /** The options the mailer hands to nodemailer, without a server. */
  async function sentOptions(m: Parameters<SmtpMailer["send"]>[0]) {
    const mailer = new SmtpMailer("smtp://localhost:1025", FROM);
    const transport = (mailer as unknown as { transport: { sendMail: (o: object) => Promise<unknown> } }).transport;
    const sendMail = vi.spyOn(transport, "sendMail").mockResolvedValue({});
    await mailer.send(m);
    return sendMail.mock.calls[0]![0] as Record<string, unknown>;
  }

  it("sends a calendar invite as a REQUEST event", async () => {
    const options = await sentOptions({ ...mail, calendar: { ics: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n" } });
    expect(options).toEqual({ from: FROM, ...mail, icalEvent: { method: "REQUEST", content: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n" } });
  });

  it("sends no event without one", async () => {
    expect(await sentOptions(mail)).toEqual({ from: FROM, ...mail });
  });
});

describe("createMailer", () => {
  it("uses Graph when its credentials are configured", () =>
    expect(createMailer({ graph: credentials, mailFrom: FROM })).toBeInstanceOf(GraphMailer));
  it("uses SMTP otherwise", () =>
    expect(createMailer({ smtpUrl: "smtp://localhost:1025", mailFrom: FROM })).toBeInstanceOf(SmtpMailer));
});
