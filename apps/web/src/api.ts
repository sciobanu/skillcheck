import type {
  ActivitySummary,
  AssessmentFile,
  AssessmentSummary,
  GradeResult,
  PublicIntro,
  PublicSection,
} from "@skillcheck/engine";

export type { AssessmentSummary };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly errors?: string[],
    /** Set when the server refused because of two-step verification: the sign-in code, or the required setup. */
    readonly twoFactor?: "code" | "setup",
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Fired when the server refuses a request until the sign-in code or the required 2FA setup: the app then shows that
 * screen. `lost`: the refused request was a change (not a read), so it wasn't saved.
 */
export const TWO_FACTOR_EVENT = "vettora:two-factor";
export type TwoFactorEventDetail = { state: "code" | "setup"; lost: boolean };

/** `keepalive` lets the request finish after the page is closed. */
export async function request<T>(method: string, path: string, body?: unknown, init?: { keepalive?: boolean }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const message = (data as { error?: unknown } | undefined)?.error;
    const errors = (data as { errors?: unknown } | undefined)?.errors;
    const twoFactor = (data as { twoFactor?: unknown } | undefined)?.twoFactor;
    const gate = res.status === 403 && (twoFactor === "code" || twoFactor === "setup") ? twoFactor : undefined;
    if (gate) {
      const detail: TwoFactorEventDetail = { state: gate, lost: method !== "GET" };
      window.dispatchEvent(new CustomEvent(TWO_FACTOR_EVENT, { detail }));
    }
    throw new ApiError(
      res.status,
      typeof message === "string" ? message : `Request failed (${res.status})`,
      Array.isArray(errors) ? errors.filter((e): e is string => typeof e === "string") : undefined,
      gate,
    );
  }
  return data as T;
}

/** `privacyNotice`: what the workspace's candidates are shown (the default text when the workspace has none). */
export type Role = "owner" | "admin" | "member";
export type Workspace = {
  id: string;
  name: string;
  role: Role;
  privacyNotice: string;
  brandColor: string;
  logoUrl: string | null;
  /** The workspace accepted the data-processing agreement (at sign-up, or later by its owner). */
  dpaAccepted: boolean;
};
export type Me = {
  user: { id: string; name: string; email: string; emailVerified: boolean };
  workspaces: Workspace[];
  currentWorkspaceId: string | null;
  platformAdmin: boolean;
  /** For the operator: "ok" once this session entered an authenticator code; else what the platform asks for. */
  platformMfa?: "ok" | "code" | "setup" | null;
  /** Blocked companies the user owns: they can still erase candidates there, and nothing else. */
  blockedOwned: { id: string; name: string }[];
  twoFactor: TwoFactor;
};
/**
 * Two-step verification (2FA). `state`: "code" after the password, before the sign-in code; "setup" when an
 * organization requires 2FA and the user has none (the app shows only the setup); else "ok".
 */
export type TwoFactor = {
  state: "ok" | "code" | "setup";
  on: boolean;
  since: string | null;
  backupCodesLeft: number;
  /** The user's organizations that require 2FA. */
  requiredBy: string[];
};
/** `twoFactor` is there for owners and admins only. */
export type Member = { userId: string; name: string; email: string; role: Role; joinedAt: string; emailConfirmed: boolean; twoFactor?: boolean };

export const signUp = (b: {
  companyName: string;
  name: string;
  email: string;
  password: string;
  acceptDpa: true;
  invite?: string;
  ref?: string;
}) =>
  request<{ userId: string; workspaceId: string }>("POST", "/api/auth/signup", b);
export const signIn = (b: { email: string; password: string }) => request<{ ok: true }>("POST", "/api/auth/signin", b);
export const signOut = () => request<void>("POST", "/api/auth/signout");
export const verifyEmail = (token: string) => request<{ ok: true }>("POST", "/api/auth/verify", { token });
export const resendVerification = () => request<{ ok: true }>("POST", "/api/auth/verify/resend");
export const requestPasswordReset = (email: string) =>
  request<{ ok: true }>("POST", "/api/auth/password-reset/request", { email });
export const confirmPasswordReset = (b: { token: string; password: string }) =>
  request<{ ok: true }>("POST", "/api/auth/password-reset/confirm", b);

export const getMe = () => request<Me>("GET", "/api/me");
export const getMembers = () => request<Member[]>("GET", "/api/members");
export type MemberInvitation = {
  id: string;
  email: string;
  role: "admin" | "member";
  invitedBy: { id: string; name: string };
  sentAt: string | null;
  expiresAt: string;
  state: "pending" | "not_sent" | "expired";
};
export const inviteMember = (email: string, role: "admin" | "member" = "member") =>
  request<{ invitation: MemberInvitation; link: string; emailSent: boolean }>("POST", "/api/members/invite", { email, role });
export const listMemberInvitations = () => request<MemberInvitation[]>("GET", "/api/members/invitations");
export const memberInvitationLink = (id: string) =>
  request<{ link: string }>("GET", `/api/members/invitations/${encodeURIComponent(id)}/link`);
export const resendMemberInvitation = (id: string) =>
  request<{ invitation: MemberInvitation; emailSent: boolean }>("POST", `/api/members/invitations/${encodeURIComponent(id)}/resend`);
export const cancelMemberInvitation = (id: string) =>
  request<void>("DELETE", `/api/members/invitations/${encodeURIComponent(id)}`);
export type JoinPreview = { organization: string; inviter: string; role: "admin" | "member"; email: string };
export const getJoinPreview = (token: string) =>
  request<JoinPreview>("GET", `/api/members/join-preview?token=${encodeURIComponent(token)}`);
export const acceptInvite = (b: { token: string; name?: string; password?: string }) =>
  request<{ workspaceId: string }>("POST", "/api/members/accept", b);
export const removeMember = (userId: string) => request<void>("DELETE", `/api/members/${userId}`);
export const resendMemberConfirmation = (userId: string) =>
  request<{ ok: true }>("POST", `/api/members/${encodeURIComponent(userId)}/resend-invitation`);
export const changeRole = (b: { userId: string; role: "admin" | "member" }) =>
  request<void>("PATCH", `/api/members/${b.userId}`, { role: b.role });
export const switchWorkspace = (workspaceId: string) =>
  request<{ ok: true }>("POST", "/api/workspaces/current", { workspaceId });
/** Owner only; `password` is the owner's own, typed again. */
export const transferOwnership = (userId: string, password: string) =>
  request<{ ok: true }>("POST", "/api/workspaces/owner", { userId, password });
export const acceptDpa = () => request<{ ok: true }>("POST", "/api/workspaces/dpa");
/** Owner only; `confirmName` must be the workspace's name, `password` the owner's own. */
export const deleteWorkspace = (confirmName: string, password: string) =>
  request<void>("DELETE", "/api/workspaces/current", { confirmName, password });

export type WorkspaceSettings = {
  name: string;
  brandColor: string;
  logoUrl: string | null;
  /** "" means the default notice. */
  privacyNotice: string;
  defaultPrivacyNotice: string;
  retentionMonths: number;
  role: Role;
  /** The caller's own switch for the submission emails. */
  notifySubmissions: boolean;
};
export type SettingsPatch = Partial<Pick<WorkspaceSettings, "name" | "brandColor" | "privacyNotice" | "retentionMonths">>;

export const getSettings = () => request<WorkspaceSettings>("GET", "/api/settings");
export const updateSettings = (patch: SettingsPatch) => request<WorkspaceSettings>("PATCH", "/api/settings", patch);
export const uploadLogo = (b: { dataUrl: string; width: number; height: number }) =>
  request<WorkspaceSettings>("PUT", "/api/settings/logo", b);
export const removeLogo = () => request<WorkspaceSettings>("DELETE", "/api/settings/logo");
export const setNotifications = (submissions: boolean) =>
  request<{ submissions: boolean }>("PUT", "/api/settings/notifications", { submissions });

export type ProjectStatus = "draft" | "ready" | "active" | "suspended" | "archived" | "deleted";
export type ProjectAction = "activate" | "suspend" | "resume" | "archive" | "reactivate" | "delete" | "restore";
export type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  statusChangedAt: number;
  deletedAt: number | null;
  candidateCount: number;
  lastChangeAt: number;
  createdAt: number;
  assessment: AssessmentSummary | null;
};
export type ProjectDetail = {
  id: string;
  name: string;
  description: string;
  welcome: string;
  status: ProjectStatus;
  statusChangedAt: number;
  suspendedAt: number | null;
  deletedAt: number | null;
  linkDays: number;
  createdAt: number;
  fileName: string | null;
  uploadedAt: number | null;
  /** The name of the member who uploaded (or last edited) the file; null for files from before it was recorded. */
  uploadedBy: string | null;
  assessment: AssessmentFile | null;
};
export type TemplateSummary = { id: string; description: string } & AssessmentSummary;
export type QuestionEdit = {
  title: string;
  code?: string;
  type: "RADIO" | "CHECKBOX";
  options: string[];
  correctAnswers: string[];
  points: number;
  answerExplanation?: string;
};

export const getProjects = () => request<ProjectSummary[]>("GET", "/api/projects");
export const createProject = (b: { name: string; description?: string; welcome?: string }) =>
  request<ProjectDetail>("POST", "/api/projects", b);
export const getProject = (id: string) => request<ProjectDetail>("GET", `/api/projects/${encodeURIComponent(id)}`);
export const updateProject = (
  id: string,
  b: { name?: string; description?: string; welcome?: string; linkDays?: number },
) => request<ProjectDetail>("PATCH", `/api/projects/${encodeURIComponent(id)}`, b);
export const changeProjectStatus = (id: string, action: ProjectAction) =>
  request<ProjectDetail>("POST", `/api/projects/${encodeURIComponent(id)}/status`, { action });
export const duplicateProject = (id: string) => request<ProjectDetail>("POST", `/api/projects/${encodeURIComponent(id)}/duplicate`);
export const uploadAssessment = (id: string, b: { fileName: string; assessment: unknown }) =>
  request<ProjectDetail>("PUT", `/api/projects/${encodeURIComponent(id)}/assessment`, b);
export const editQuestion = (id: string, questionId: string, b: QuestionEdit) =>
  request<ProjectDetail>("PUT", `/api/projects/${encodeURIComponent(id)}/questions/${encodeURIComponent(questionId)}`, b);
export const getTemplates = () => request<TemplateSummary[]>("GET", "/api/templates");
export const createFromTemplate = (templateId: string) =>
  request<ProjectDetail>("POST", "/api/projects/from-template", { templateId });

export type Usage = {
  month: string;
  started: number;
  cap: number;
  /** Referral credits left; one is used per start once the cap is reached. */
  credits: number;
  creditsUsed: number;
  reached: boolean;
  invitesSent: number;
  inviteLimit: number;
};
export type ExtraTime = 0 | 25 | 50 | 100;
export type InvitationView = {
  id: string;
  projectId: string;
  projectName: string;
  /** `scheduled`: opens by itself at `opensAt`; `waiting`: a manual start nobody has pressed yet. */
  state: "scheduled" | "waiting" | "invited" | "not_sent" | "expired" | "in_progress" | "submitted";
  sentAt: number | null;
  expiresAt: number;
  /** A set time, or when a manual start was pressed; null when it opened at once or still waits. */
  opensAt: number | null;
  coordinator: { id: string; name: string } | null;
  attempts: number;
  retakesLeft: number;
  score: { total: number; max: number; result: "ok" | "warn" | "fail" | null } | null;
  submittedAt: number | null;
  decision: Decision | null;
};
export type CandidateView = {
  id: string;
  name: string;
  email: string;
  extraTime: ExtraTime;
  createdAt: number;
  invitations: InvitationView[];
};
export type TakeView = {
  workspaceName: string;
  projectName: string;
  candidateName: string;
  /** `waiting`: not open yet, at `opensAt` or (null) when the hiring team starts it. */
  state: "available" | "waiting" | "in_progress" | "submitted" | "paused" | "expired" | "closed" | "unavailable";
  welcome: string;
  privacyNotice: string;
  /** "" means the default brand. */
  brandColor: string;
  logoUrl: string | null;
  timeFactor: 1 | 1.25 | 1.5 | 2;
  intro: PublicIntro | null;
  submittedAt: number | null;
  autoSubmitted: boolean;
  /** When the submitted attempt started: names it among the invitation's attempts. */
  startedAt: number | null;
  opensAt: number | null;
  /** The server's time when the view was made. */
  now: number;
};

export const getUsage = () => request<Usage>("GET", "/api/usage");

export type Dashboard = {
  usage: Usage;
  projects: { active: number; ready: number; draft: number; activatedThisMonth: number };
  inProgress: { count: number; startedToday: number };
  submittedToday: number;
  waiting: {
    count: number;
    oldestAt: number | null;
    items: { attemptId: string; candidateName: string; projectName: string; percent: number; submittedAt: number }[];
  };
  score: { thisMonth: number | null; lastMonth: number | null };
  week: { days: string[]; submitted: number[] };
  funnel: { invited: number; started: number; submitted: number; decided: number };
  activeProjects: {
    id: string;
    name: string;
    status: "active" | "ready";
    since: number;
    invited: number;
    started: number;
    submitted: number;
  }[];
  decisions: {
    attemptId: string;
    by: string;
    candidateName: string;
    projectName: string;
    decision: "advance" | "hold" | "reject";
    at: number;
  }[];
};
export type ReferralStatus = "invited" | "signed_up" | "earned";
export type Referrals = {
  code: string;
  credits: number;
  earned: number;
  limit: number;
  perReferral: number;
  joined: number;
  invited: number;
  emailsLeft: number;
  rows: { id: string; name: string; status: ReferralStatus; at: number; credits: number }[];
  joinedThrough: { rewarded: boolean } | null;
};
export const getDashboard = () => request<Dashboard>("GET", "/api/dashboard");
export const getReferrals = () => request<Referrals>("GET", "/api/referrals");
export const sendReferral = (email: string) => request<{ sent: true }>("POST", "/api/referrals", { email });
export const getReferrer = (code: string) =>
  request<{ companyName: string }>("GET", `/api/referrals/code/${encodeURIComponent(code)}`);
export const getCandidates = () => request<CandidateView[]>("GET", "/api/candidates");
export const createCandidate = (b: { name: string; email: string; extraTime: ExtraTime }) =>
  request<CandidateView>("POST", "/api/candidates", b);
export const updateCandidate = (id: string, b: { name?: string; email?: string; extraTime?: ExtraTime }) =>
  request<CandidateView>("PATCH", `/api/candidates/${encodeURIComponent(id)}`, b);
export const deleteCandidate = (id: string) => request<void>("DELETE", `/api/candidates/${encodeURIComponent(id)}`);
/** Deletes the candidate with this email, if any; the answer is the same either way. */
export const eraseCandidate = (email: string) => request<{ ok: true }>("POST", "/api/candidates/erase", { email });
/** The same, for the owner of a blocked company. */
export const eraseCandidateInBlocked = (workspaceId: string, email: string) =>
  request<{ ok: true }>("POST", `/api/workspaces/${encodeURIComponent(workspaceId)}/erase-candidate`, { email });
/** When the candidate may begin: at once, at a set time (an invitation can attach a calendar invite), or when a member presses Start. */
export type StartChoice = { mode: "now" } | { mode: "at"; at: number; calendarInvite?: boolean } | { mode: "manual" };
export type InviteOptions = { start?: StartChoice; expiresAt?: number; coordinatorId?: string | null };
export const inviteCandidate = (candidateId: string, projectId: string, options: InviteOptions = {}) =>
  request<InvitationView>("POST", `/api/candidates/${encodeURIComponent(candidateId)}/invitations`, { projectId, ...options });
export const startInvitation = (id: string) =>
  request<InvitationView>("POST", `/api/invitations/${encodeURIComponent(id)}/start`);
export const changeInvitationStart = (id: string, start: StartChoice) =>
  request<InvitationView>("PUT", `/api/invitations/${encodeURIComponent(id)}/start`, start);
export const resendInvitation = (id: string) =>
  request<InvitationView>("POST", `/api/invitations/${encodeURIComponent(id)}/resend`);
export const getInvitationLink = (id: string) =>
  request<{ url: string }>("GET", `/api/invitations/${encodeURIComponent(id)}/link`);
export const allowRetake = (id: string) =>
  request<InvitationView>("POST", `/api/invitations/${encodeURIComponent(id)}/retake`);
export const cancelInvitation = (id: string) => request<void>("DELETE", `/api/invitations/${encodeURIComponent(id)}`);
export type AttemptView = {
  status: "in_progress" | "submitted";
  serverNow: number;
  sectionIndex: number;
  section: PublicSection | null;
  deadlines: { section: number; total: number } | null;
  answers: Record<string, string[]>;
  flags: string[];
  submittedAt: number | null;
  autoSubmitted: boolean;
  /** When the attempt started (server time): names this attempt among the invitation's attempts. */
  startedAt: number;
};
export type ActivityEvent = { t: number; k: "leave" | "return" | "copy" | "paste" | "capture" | "select" | "close" | "reopen" };
export type SaveAnswersResult = { accepted: string[]; rejected: string[]; view: AttemptView };

const takePath = (token: string, rest = "") => `/api/take/${encodeURIComponent(token)}${rest}`;
export const getTake = (token: string) => request<TakeView>("GET", takePath(token));
export const beginAttempt = (token: string, b: { fields: string[]; consent: true }) =>
  request<{ attemptId: string }>("POST", takePath(token, "/begin"), b);
export const getAttempt = (token: string) => request<AttemptView>("GET", takePath(token, "/attempt"));
export const saveAnswers = (
  token: string,
  b: { sectionIndex: number; offline: boolean; answers: Record<string, string[]>; times?: Record<string, number> },
) => request<SaveAnswersResult>("PUT", takePath(token, "/answers"), b);
export const setFlag = (token: string, b: { questionId: string; flagged: boolean }) =>
  request<AttemptView>("PUT", takePath(token, "/flags"), b);
export const sendEvents = (token: string, events: ActivityEvent[], init?: { keepalive?: boolean }) =>
  request<void>("POST", takePath(token, "/events"), { events }, init);
export const nextSection = (token: string, sectionIndex: number) =>
  request<AttemptView>("POST", takePath(token, "/next"), { sectionIndex });
export const submitAttempt = (token: string, sectionIndex: number) =>
  request<AttemptView>("POST", takePath(token, "/submit"), { sectionIndex });

export type PlatformCompany = {
  id: string;
  name: string;
  ownerEmail: string | null;
  createdAt: number;
  month: string;
  started: number;
  cap: number;
  invitesSent: number;
  inviteLimit: number;
  /** No member can use the company; its candidates are unaffected. */
  blocked: boolean;
  /** The owner deleted the company; it can't be blocked or unblocked. */
  deleted: boolean;
  /** Midnight UTC of the last day a member used the app; null before any. */
  lastActiveAt: number | null;
};
/** New organizations, projects and candidates per day over the last 7 UTC days (today last), and the 7 before. */
export type PlatformLastWeek = {
  /** `YYYY-MM-DD`, oldest first. */
  days: string[];
  organizations: number[];
  projects: number[];
  candidates: number[];
  previous: { organizations: number; projects: number; candidates: number };
};
export const PLATFORM_EVENT_TYPES = ["account", "member", "project", "candidate", "evaluation", "referral", "platform"] as const;
export type PlatformEventType = (typeof PLATFORM_EVENT_TYPES)[number];
/** One row of the platform activity log. `kind` is `<type>.<what>`, e.g. `project.created`. */
export type PlatformEvent = {
  id: string;
  at: number;
  kind: string;
  userName: string | null;
  userEmail: string | null;
  companyName: string | null;
  projectName: string | null;
  detail: string | null;
};
export type PlatformActivity = { rows: PlatformEvent[]; total: number; page: number; pageSize: number };
export const getPlatformLastWeek = () => request<PlatformLastWeek>("GET", "/api/platform/last-week");
export const getPlatformActivity = (page: number, type: PlatformEventType | null, q: string) => {
  const params = new URLSearchParams({ page: String(page) });
  if (type) params.set("type", type);
  if (q.trim()) params.set("q", q.trim());
  return request<PlatformActivity>("GET", `/api/platform/activity?${params}`);
};
export const getPlatformCompanies = () => request<PlatformCompany[]>("GET", "/api/platform/companies");
export const resetCompanyUsage = (workspaceId: string) =>
  request<PlatformCompany>("POST", `/api/platform/companies/${encodeURIComponent(workspaceId)}/reset`);
export const setCompanyBlocked = (workspaceId: string, blocked: boolean) =>
  request<PlatformCompany>(
    "POST",
    `/api/platform/companies/${encodeURIComponent(workspaceId)}/${blocked ? "block" : "unblock"}`,
  );

export type PlatformUserStatus = "active" | "unverified" | "blocked";
export type PlatformUser = {
  id: string;
  name: string;
  email: string;
  createdAt: number;
  lastSeenAt: number | null;
  status: PlatformUserStatus;
  platformAdmin: boolean;
  twoFactor: boolean;
  /** `members` counts everyone in the company, this person included. */
  companies: Array<{ id: string; name: string; role: "owner" | "admin" | "member"; members: number }>;
};
export type PlatformUserPage = {
  rows: PlatformUser[];
  total: number;
  page: number;
  pageSize: number;
  counts: { all: number; active: number; unverified: number; blocked: number };
};
export const getPlatformUsers = (page: number, status: PlatformUserStatus | null, q: string) => {
  const params = new URLSearchParams({ page: String(page) });
  if (status) params.set("status", status);
  if (q.trim()) params.set("q", q.trim());
  return request<PlatformUserPage>("GET", `/api/platform/users?${params}`);
};
export const setUserBlocked = (userId: string, blocked: boolean) =>
  request<PlatformUser>("POST", `/api/platform/users/${encodeURIComponent(userId)}/${blocked ? "block" : "unblock"}`);
export const resetUserTwoFactor = (userId: string) =>
  request<PlatformUser>("POST", `/api/platform/users/${encodeURIComponent(userId)}/reset-2fa`);
export const deleteUser = (userId: string, confirmEmail: string) =>
  request<{ companiesDeleted: string[] }>("DELETE", `/api/platform/users/${encodeURIComponent(userId)}`, { confirmEmail });

export type CompanyInvitation = {
  id: string;
  email: string;
  contactName: string;
  companyName: string;
  status: "pending" | "not_sent" | "expired" | "joined" | "cancelled";
  createdAt: number;
  sentAt: number | null;
  expiresAt: number;
  acceptedAt: number | null;
};
type CompanyInviteResult = { invitation: CompanyInvitation; emailSent: boolean };
export const getCompanyInvitations = () => request<CompanyInvitation[]>("GET", "/api/platform/company-invitations");
export const inviteCompany = (b: { email: string; contactName: string; companyName: string }) =>
  request<CompanyInviteResult & { created: boolean }>("POST", "/api/platform/company-invitations", b);
export const resendCompanyInvitation = (id: string) =>
  request<CompanyInviteResult>("POST", `/api/platform/company-invitations/${encodeURIComponent(id)}/resend`);
export const cancelCompanyInvitation = (id: string) =>
  request<void>("DELETE", `/api/platform/company-invitations/${encodeURIComponent(id)}`);
/** What the sign-up form fills in from a company invitation link. */
export const getCompanyInvitePreview = (token: string) =>
  request<{ email: string; contactName: string; companyName: string }>(
    "GET",
    `/api/company-invite/preview?token=${encodeURIComponent(token)}`,
  );

export type Decision = "advance" | "hold" | "reject";
export type ReviewView = { decision: Decision; note: string; decidedBy: string; decidedAt: number };
type Score = { total: number; max: number; result: "ok" | "warn" | "fail" | null };
type CandidateRef = { id: string; name: string; email: string; extraTime: ExtraTime };
export type EvaluationRow = {
  invitationId: string;
  candidate: CandidateRef;
  /** The newest attempt's status. */
  status: "not_started" | "in_progress" | "submitted";
  attempts: number;
  /** The latest submitted attempt; everything after it describes that attempt (null or empty without one). */
  attemptId: string | null;
  score: Score | null;
  sections: { id: string; points: number; max: number }[];
  review: ReviewView | null;
  startedAt: number | null;
  submittedAt: number | null;
  timeSpentMs: number | null;
  autoSubmitted: boolean;
  timeFactor: number;
  activity: ActivitySummary | null;
  fields: { title: string; value: string }[];
};
export type EvaluationsView = {
  project: { id: string; name: string; totalTimeMinutes: number | null; sectionIds: string[] };
  rows: EvaluationRow[];
};
export type EvaluationDetail = {
  attemptId: string;
  invitationId: string;
  project: { id: string; name: string; status: ProjectStatus };
  candidate: CandidateRef;
  status: "in_progress" | "submitted";
  drawn: AssessmentFile;
  answers: Record<string, string[]>;
  flags: string[];
  qtimes: Record<string, number>;
  /** `s`: the index of the section the candidate was in. */
  events: (ActivityEvent & { s: number })[];
  /** Answers accepted after time only because the candidate's page said it had been offline. */
  offlineLateAnswers?: number;
  fields: { title: string; value: string }[];
  clock: {
    startedAt: number;
    submittedAt: number | null;
    autoSubmitted: boolean;
    timeFactor: number;
    sectionTimes: Record<string, number>;
    timedOut: string[];
  };
  /** Null while the attempt is in progress. */
  grade: GradeResult | null;
  review: ReviewView | null;
  /** The invitation's other attempts, newest first. */
  previous: { attemptId: string; startedAt: number; submittedAt: number | null; score: Score | null }[];
  /** The latest attempt is submitted and no retake is waiting. */
  canRetake: boolean;
};

export const getEvaluations = (projectId: string) =>
  request<EvaluationsView>("GET", `/api/projects/${encodeURIComponent(projectId)}/evaluations`);
export const getEvaluation = (attemptId: string) =>
  request<EvaluationDetail>("GET", `/api/evaluations/${encodeURIComponent(attemptId)}`);
export const saveReview = (attemptId: string, b: { decision: Decision; note: string }) =>
  request<ReviewView>("PUT", `/api/evaluations/${encodeURIComponent(attemptId)}/review`, b);
export const clearReview = (attemptId: string) =>
  request<void>("DELETE", `/api/evaluations/${encodeURIComponent(attemptId)}/review`);

/** The operator's authenticator: a new secret to add to the app, then a code from it. */
export const setupPlatformMfa = () => request<{ secret: string; uri: string }>("POST", "/api/platform/mfa/setup");
export const verifyPlatformMfa = (code: string) => request<{ ok: true }>("POST", "/api/platform/mfa/verify", { code });

export const setupTwoFactor = () => request<{ secret: string; uri: string }>("POST", "/api/me/2fa/setup");
export const enableTwoFactor = (code: string) => request<{ backupCodes: string[] }>("POST", "/api/me/2fa/enable", { code });
export const newBackupCodes = (code: string) => request<{ backupCodes: string[] }>("POST", "/api/me/2fa/backup-codes", { code });
export const disableTwoFactor = (code: string) => request<void>("POST", "/api/me/2fa/disable", { code });
export const verifySignInCode = (code: string) => request<{ ok: true }>("POST", "/api/auth/2fa/verify", { code });

export type TwoFactorPolicy = {
  required: boolean;
  since: string | null;
  byName: string | null;
  people: Array<{ userId: string; name: string; role: Role; on: boolean }>;
};
export const getTwoFactorPolicy = () => request<TwoFactorPolicy>("GET", "/api/settings/two-factor");
export const setTwoFactorRequired = (required: boolean, code: string) =>
  request<TwoFactorPolicy>("PUT", "/api/settings/two-factor", { required, code });
