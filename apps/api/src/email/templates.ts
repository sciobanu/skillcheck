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
    "This link works for 48 hours. If you did not sign up, you can ignore this email.",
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

const inviteDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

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
): EmailContent => {
  const mail = build(
    `${workspaceName} invited you to an assessment`,
    `Hello ${candidateName}, ${workspaceName} invited you to take the ${projectName} assessment on Vettora.`,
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

export const templates = { verifyEmail, resetPassword, memberInvite, capReached, candidateInvite, submissionReceived };
