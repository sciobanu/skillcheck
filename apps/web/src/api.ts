export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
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
    throw new ApiError(res.status, typeof message === "string" ? message : `Request failed (${res.status})`);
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
