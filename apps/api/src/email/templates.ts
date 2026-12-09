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

export const memberInvite = (workspaceName: string, inviterName: string, link: string): EmailContent =>
  build(
    `${inviterName} invited you to ${workspaceName} on Vettora`,
    `${inviterName} invited you to join ${workspaceName} on Vettora.`,
    "Join the workspace",
    link,
    "This invitation works for 7 days.",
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

export const templates = { verifyEmail, resetPassword, memberInvite, capReached };
