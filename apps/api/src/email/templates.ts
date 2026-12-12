export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

function build(subject: string, intro: string, action: string, link: string, outro: string): EmailContent {
  const text = `${intro}\n\n${action}: ${link}\n\n${outro}`;
  const html =
    `<p>${escapeHtml(intro)}</p>` +
    `<p><a href="${escapeHtml(link)}">${escapeHtml(action)}</a></p>` +
    `<p>${escapeHtml(outro)}</p>`;
  return { subject, text, html };
}

export const verifyEmail = (link: string): EmailContent =>
  build(
    "Confirm your Vettora email",
    "Welcome to Vettora. Please confirm your email address.",
    "Confirm email",
    link,
    "This link works for 48 hours, while you're signed in to the account you created. If you didn't create a Vettora account, ignore this email and don't click the link.",
  );

export const resetPassword = (link: string): EmailContent =>
  build(
    "Reset your Vettora password",
    "We received a request to reset your Vettora password.",
    "Choose a new password",
    link,
    "This link works for 1 hour and only once. If you did not ask for this, you can ignore this email.",
  );

export const capReached = (
  workspaceName: string,
  cap: number,
  month: string,
  nextMonthName: string,
  link: string,
): EmailContent =>
  build(
    `${workspaceName} reached this month's limit of ${cap} candidates`,
    `${workspaceName} has reached its free limit of ${cap} candidates for ${month}. Invited candidates who haven't started yet see that the assessment isn't available right now; anyone who already started can finish.`,
    "Open Vettora",
    link,
    `The count starts again on 1 ${nextMonthName}.`,
  );

/** To the owners and admins when one of them turns the organization's 2FA requirement on or off. */
export const twoFactorRequirement = (workspaceName: string, actorName: string, required: boolean, link: string): EmailContent =>
  required
    ? build(
        `${workspaceName} now requires two-step verification`,
        `${actorName} made two-step verification (2FA) required in ${workspaceName}. Everyone in the organization who doesn't have 2FA on can only set it up before using Vettora again.`,
        "See who has 2FA on",
        link,
        "If you didn't expect this change, check with the other owners and admins.",
      )
    : build(
        `${workspaceName} no longer requires two-step verification`,
        `${actorName} stopped requiring two-step verification (2FA) in ${workspaceName}. People who use 2FA keep it; the others can work with their password only.`,
        "Open Settings",
        link,
        "If you didn't expect this change, check with the other owners and admins.",
      );

const inviteDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const inviteDateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

/** An owner or admin sends this again to a member who joined but hasn't confirmed their email yet. */
export const memberConfirm = (workspaceName: string, inviterName: string, link: string): EmailContent =>
  build(
    `${inviterName} invited you to ${workspaceName} on Vettora`,
    `${inviterName} invited you to ${workspaceName} on Vettora. Your account is ready: confirm your email address to start using it.`,
    "Confirm email",
    link,
    "Sign in with the password you chose when you joined, then open this link. It works for 48 hours. If you don't know this organization, ignore this email and don't click the link.",
  );

export const memberInvite = (
  workspaceName: string,
  inviterName: string,
  role: "admin" | "member",
  link: string,
  expiresAt: number,
): EmailContent =>
  build(
    `${inviterName} invited you to ${workspaceName} on Vettora`,
    `${inviterName} invited you to join ${workspaceName} on Vettora as ${role === "admin" ? "an admin" : "a member"}.`,
    "Join the organization",
    link,
    `This invitation works until ${inviteDate.format(expiresAt)} (UTC).`,
  );

export const candidateInvite = (
  workspaceName: string,
  candidateName: string,
  projectName: string,
  link: string,
  expiresAt: number,
  /** Absolute: mail clients block data URLs and can't resolve relative ones. */
  logoUrl: string | null,
  /** Null: the hiring team starts it by hand. Undefined or past: it is open already. */
  opensAt?: number | null,
  now = 0,
): EmailContent => {
  const opening =
    opensAt === null
      ? ` The hiring team will tell you when you can begin.`
      : opensAt !== undefined && opensAt > now
        ? ` It opens on ${inviteDateTime.format(opensAt)} (UTC).`
        : "";
  const mail = build(
    `${workspaceName} invited you to an assessment`,
    `Hello ${candidateName}, ${workspaceName} invited you to take the ${projectName} assessment on Vettora.${opening}`,
    "Open the assessment",
    link,
    `This link is personal, so please don't share it. It works until ${inviteDate.format(expiresAt)} (UTC).`,
  );
  if (!logoUrl) return mail;
  const img = `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(workspaceName)}" height="40">`;
  return { ...mail, html: img + mail.html };
};

export const submissionReceived = (
  workspaceName: string,
  candidateName: string,
  projectName: string,
  score: { total: number; max: number },
  autoSubmitted: boolean,
  link: string,
): EmailContent =>
  build(
    `${candidateName} submitted ${projectName}`,
    `${candidateName} submitted the ${projectName} assessment${autoSubmitted ? " when the time ran out" : ""}. Score: ${score.total} / ${score.max}.`,
    "Open the result",
    link,
    `You get this email as a member of ${workspaceName}. You can switch these emails off in Settings.`,
  );

const BENEFITS: [string, string][] = [
  [
    "Tailored tests with your favorite AI tool.",
    "Copy our ready-made prompt into any AI chat, such as ChatGPT, Claude or Gemini, describe the role, and upload the test it writes. No question bank to buy.",
  ],
  ["The server keeps the time.", "Every section is timed fairly, even if a candidate refreshes or loses connection."],
  ["Every answer saved as it's given.", "Nothing is lost, and you see each score with time per section."],
  ["Privacy notice and consent built in.", "Your brand, your notice, and candidate data deleted on your schedule."],
];
const STEPS = [
  "Create your account with this email address.",
  "Name your organization and add your logo and colour.",
  "Create a test tailored to the role with your favorite AI tool, or start from a ready-made one, then invite candidates.",
];

type InviteLayout = {
  subject: string;
  preheader: string;
  eyebrow: string;
  heading: string;
  lead: string;
  hi: string;
  intro: string;
  cta: string;
  link: string;
  steps: string[];
  /** Plain text before the pasted link ("…paste this link into your browser:"); `until` is shown in bold after it. */
  linkNote: { before: string; until?: string; after: string };
  footer: string;
  appUrl: string;
};

/**
 * The invitation layout shared by the operator's and a company's invitation: table layout with inline styles (mail
 * clients drop <style> and flexbox); the gradient has a plain colour behind it for clients without gradients.
 */
function inviteHtml(p: InviteLayout): string {
  const e = escapeHtml;
  const gradient = "background-color:#5a5af5;background-image:linear-gradient(135deg,#7a35f0,#087cfa);";
  const font = "font-family:Roboto,Helvetica,Arial,sans-serif;";
  const benefits = BENEFITS.map(
    ([title, body], i) =>
      `<tr><td valign="top" style="padding:${i ? 12 : 0}px 12px 0 0;width:28px"><div style="width:28px;height:28px;line-height:28px;border-radius:14px;background:#ffffff;color:#7a35f0;text-align:center;font-weight:700">&#10003;</div></td>` +
      `<td style="padding-top:${i ? 12 : 0}px;${font}font-size:15px;line-height:1.55;color:#121a33"><b>${e(title)}</b> <span style="color:#444b60">${e(body)}</span></td></tr>`,
  ).join("");
  const steps = p.steps
    .map(
      (s, i) =>
        `<tr><td valign="top" style="padding:${i ? 10 : 0}px 12px 0 0;width:26px"><div style="width:26px;height:26px;line-height:26px;border-radius:8px;background:#121a33;color:#ffffff;text-align:center;font-size:13px;font-weight:700">${i + 1}</div></td>` +
        `<td style="padding-top:${i ? 10 : 0}px;${font}font-size:15px;line-height:1.6;color:#121a33">${e(s)}</td></tr>`,
    )
    .join("");
  const until = p.linkNote.until ? ` <b style="color:#121a33">${e(p.linkNote.until)}</b>` : "";
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${e(p.subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:#eef0f6">` +
    `<div style="display:none;max-height:0;overflow:hidden">${e(p.preheader)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f6"><tr><td align="center" style="padding:32px 12px">` +
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden">` +
    `<tr><td style="${gradient}padding:36px 40px 40px;color:#ffffff;${font}">` +
    `<div style="font-size:20px;font-weight:700;letter-spacing:.01em">Vettora</div>` +
    `<div style="margin-top:28px;font-size:13px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;opacity:.85">${e(p.eyebrow)}</div>` +
    `<h1 style="margin:6px 0 0;font-size:30px;line-height:1.25;font-weight:700;color:#ffffff">${e(p.heading)}</h1>` +
    `<p style="margin:12px 0 0;font-size:16px;line-height:1.55;color:#ffffff">${e(p.lead)}</p>` +
    `</td></tr>` +
    `<tr><td style="padding:36px 40px 8px;${font}font-size:16px;line-height:1.6;color:#121a33">` +
    `<p style="margin:0 0 16px">${e(p.hi)}</p><p style="margin:0 0 24px">${e(p.intro)}</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:8px auto 12px"><tr><td style="${gradient}border-radius:999px">` +
    `<a href="${e(p.link)}" style="display:inline-block;padding:16px 36px;color:#ffffff;font-weight:700;font-size:16px;text-decoration:none;${font}">${e(p.cta)}</a>` +
    `</td></tr></table>` +
    `<p style="margin:0 0 32px;text-align:center;font-size:13px;color:#5d6478">Free during early access · no card needed · takes about 2 minutes</p>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ff;border-radius:14px"><tr><td style="padding:24px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${benefits}</table></td></tr></table>` +
    `<h2 style="margin:32px 0 14px;font-size:18px;line-height:1.3;color:#121a33">Up and running in three steps</h2>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px">${steps}</table>` +
    `<p style="margin:0 0 8px;font-size:14px;color:#5d6478">${e(p.linkNote.before)}${until}${e(p.linkNote.after)}</p>` +
    `<p style="margin:0 0 32px;font-family:'Roboto Mono',Menlo,monospace;font-size:13px;line-height:1.5;word-break:break-all"><a href="${e(p.link)}" style="color:#0b57d0">${e(p.link)}</a></p>` +
    `</td></tr>` +
    `<tr><td style="padding:24px 40px 28px;border-top:1px solid #eceef4;${font}font-size:12px;line-height:1.6;color:#6b7286">` +
    `<p style="margin:0 0 8px">${e(p.footer)}</p>` +
    `<p style="margin:0"><a href="${e(p.appUrl)}" style="color:#6b7286">Vettora</a></p>` +
    `</td></tr></table></td></tr></table></body></html>`
  );
}

const AI_TESTS =
  "Create tests tailored to each role with your favorite AI tool: copy our prompt into any AI chat, such as ChatGPT, Claude or Gemini, and upload the test it writes.";
const PREHEADER = "Create tailored skill tests with your favorite AI tool. Free during early access.";

/** The Vettora operator's invitation to a company to create its own organization. */
export const companyInvite = (
  contactName: string,
  companyName: string,
  email: string,
  link: string,
  expiresAt: number,
  appUrl: string,
): EmailContent => {
  const hi = contactName ? `Hi ${contactName},` : "Hi there,";
  const until = inviteDate.format(expiresAt);
  const intro =
    "You're invited to create your company's organization on Vettora: one place for your hiring team to set a timed multiple-choice test, invite candidates by email and see each candidate's score.";
  const subject = `You're invited to set up ${companyName} on Vettora`;
  const text = [
    hi,
    intro,
    AI_TESTS,
    `Create your organization:\n${link}`,
    "Free during early access. No card needed.",
    `This invitation is for ${email} and works until ${until} (UTC).`,
    "Not interested? Ignore this email: nothing is created until you sign up.",
    `Vettora · ${appUrl}`,
  ].join("\n\n");
  const html = inviteHtml({
    subject,
    preheader: PREHEADER,
    eyebrow: "Early access invitation",
    heading: "Hire on skills, not guesswork.",
    lead: `Set up ${companyName} and send your first timed assessment today.`,
    hi,
    intro,
    cta: "Create your organization",
    link,
    steps: STEPS,
    linkNote: {
      before: `This invitation is for ${email} and works until`,
      until,
      after: " (UTC). If the button doesn't work, paste this link into your browser:",
    },
    footer: `You got this email because the Vettora team invited ${companyName} to early access. Not interested? Ignore it: nothing is created until you sign up.`,
    appUrl,
  });
  return { subject, text, html };
};

const REFERRAL_STEPS = [
  "Create your account and name your organization.",
  "Create a test tailored to the role with your favorite AI tool, or start from a ready-made one.",
  "Invite your first candidate: when they submit, you both get 10 extra candidates.",
];

/** A member's invitation, sent in their name, for another company to try Vettora through their referral link. */
export const referralInvite = (inviterName: string, inviterCompany: string, link: string, appUrl: string): EmailContent => {
  const subject = `${inviterName} invited you to try Vettora`;
  const intro = `${inviterName} from ${inviterCompany} uses Vettora to assess candidates and thinks your team would like it too: one place to set a timed multiple-choice test, invite candidates by email and see each candidate's score.`;
  const bonus = "When your first candidate submits a test, you both get 10 extra candidates on top of the monthly 25.";
  const text = [
    "Hi there,",
    intro,
    AI_TESTS,
    bonus,
    `Create your organization:\n${link}`,
    "Free during early access. No card needed.",
    `You got this email because ${inviterName} entered your address on Vettora. Not interested? Ignore it: nothing is created until you sign up, and we won't email you again about it.`,
    `Vettora · ${appUrl}`,
  ].join("\n\n");
  const html = inviteHtml({
    subject,
    preheader: `${inviterName} invited you. ${PREHEADER}`,
    eyebrow: `Invited by ${inviterName}`,
    heading: "Hire on skills, not guesswork.",
    lead: bonus,
    hi: "Hi there,",
    intro,
    cta: "Create your organization",
    link,
    steps: REFERRAL_STEPS,
    linkNote: { before: "If the button doesn't work, paste this link into your browser:", after: "" },
    footer: `You got this email because ${inviterName} from ${inviterCompany} entered your address on Vettora. Not interested? Ignore it: nothing is created until you sign up, and we won't email you again about it.`,
    appUrl,
  });
  return { subject, text, html };
};

export const templates = { twoFactorRequirement, verifyEmail, resetPassword, memberInvite, memberConfirm, capReached, candidateInvite, submissionReceived, companyInvite, referralInvite };
