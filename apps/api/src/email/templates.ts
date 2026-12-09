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
    "Confirm your SkillCheck email",
    "Welcome to SkillCheck. Please confirm your email address.",
    "Confirm email",
    link,
    "This link works for 48 hours. If you did not sign up, you can ignore this email.",
  );

export const resetPassword = (link: string): EmailContent =>
  build(
    "Reset your SkillCheck password",
    "We received a request to reset your SkillCheck password.",
    "Choose a new password",
    link,
    "This link works for 1 hour and only once. If you did not ask for this, you can ignore this email.",
  );

export const memberInvite = (workspaceName: string, inviterName: string, link: string): EmailContent =>
  build(
    `${inviterName} invited you to ${workspaceName} on SkillCheck`,
    `${inviterName} invited you to join ${workspaceName} on SkillCheck.`,
    "Join the workspace",
    link,
    "This invitation works for 7 days.",
  );

export const templates = { verifyEmail, resetPassword, memberInvite };
