import type { AssessmentFile, AssessmentSummary } from "@skillcheck/engine";

export type { AssessmentSummary };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly errors?: string[],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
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
    throw new ApiError(
      res.status,
      typeof message === "string" ? message : `Request failed (${res.status})`,
      Array.isArray(errors) ? errors.filter((e): e is string => typeof e === "string") : undefined,
    );
  }
  return data as T;
}

export type Workspace = { id: string; name: string; isOwner: boolean };
export type Me = {
  user: { id: string; name: string; email: string; emailVerified: boolean };
  workspaces: Workspace[];
  currentWorkspaceId: string | null;
};
export type Member = { userId: string; name: string; email: string; isOwner: boolean };

export const signUp = (b: { companyName: string; name: string; email: string; password: string }) =>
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
export const inviteMember = (email: string) => request<{ ok: true }>("POST", "/api/members/invite", { email });
export const acceptInvite = (b: { token: string; name?: string; password?: string }) =>
  request<{ workspaceId: string }>("POST", "/api/members/accept", b);
export const removeMember = (userId: string) => request<void>("DELETE", `/api/members/${userId}`);
export const switchWorkspace = (workspaceId: string) =>
  request<{ ok: true }>("POST", "/api/workspaces/current", { workspaceId });
export const transferOwnership = (userId: string) => request<{ ok: true }>("POST", "/api/workspaces/owner", { userId });

export type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  archived: boolean;
  createdAt: number;
  assessment: AssessmentSummary | null;
};
export type ProjectDetail = {
  id: string;
  name: string;
  description: string;
  welcome: string;
  archived: boolean;
  createdAt: number;
  fileName: string | null;
  uploadedAt: number | null;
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
  b: { name?: string; description?: string; welcome?: string; archived?: boolean },
) => request<ProjectDetail>("PATCH", `/api/projects/${encodeURIComponent(id)}`, b);
export const duplicateProject = (id: string) => request<ProjectDetail>("POST", `/api/projects/${encodeURIComponent(id)}/duplicate`);
export const deleteProject = (id: string) => request<void>("DELETE", `/api/projects/${encodeURIComponent(id)}`);
export const uploadAssessment = (id: string, b: { fileName: string; assessment: unknown }) =>
  request<ProjectDetail>("PUT", `/api/projects/${encodeURIComponent(id)}/assessment`, b);
export const editQuestion = (id: string, questionId: string, b: QuestionEdit) =>
  request<ProjectDetail>("PUT", `/api/projects/${encodeURIComponent(id)}/questions/${encodeURIComponent(questionId)}`, b);
export const getTemplates = () => request<TemplateSummary[]>("GET", "/api/templates");
export const createFromTemplate = (templateId: string) =>
  request<ProjectDetail>("POST", "/api/projects/from-template", { templateId });
