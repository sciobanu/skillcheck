import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { acceptInvite, ApiError, getJoinPreview } from "../api";
import { AuthCard, Field, FormError, NewPassword } from "./AuthCard";

export function Join() {
  const token = useSearchParams()[0].get("token");
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");

  const done = async () => {
    await qc.invalidateQueries({ queryKey: ["me"] });
    navigate("/app");
  };

  const preview = useQuery({
    queryKey: ["join-preview", token],
    enabled: !!token,
    retry: false,
    queryFn: () => getJoinPreview(token!),
  });

  // First try with the token alone: it succeeds for a signed-in invitee. A query (not an effect) so
  // React's double-mount in development sends the single-use token once.
  const attempt = useQuery({
    queryKey: ["join", token],
    enabled: !!token && preview.isSuccess,
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      await acceptInvite({ token: token! });
      await done();
      return true;
    },
  });
  const create = useMutation({
    mutationFn: (b: { name: string; password: string }) => acceptInvite({ token: token!, ...b }),
    onSuccess: done,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // The repeated password must match (jsdom and old browsers don't stop the submit themselves).
    if (!(e.currentTarget as HTMLFormElement).checkValidity()) return;
    create.mutate({ name, password });
  };

  const err = attempt.error;
  const needsAccount = err instanceof ApiError && err.status === 400 && /name and password/i.test(err.message);
  const needsSignIn = err instanceof ApiError && err.status === 401;

  const p = preview.data;
  const invited = p && (
    <p>
      {p.inviter ? `${p.inviter} invited you` : "You are invited"} to join <b>{p.organization}</b> as {p.role === "admin" ? "an admin" : "a member"}.
    </p>
  );
  const signIn = (
    <Link className="btn filled" to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`}>Sign in</Link>
  );

  return (
    <AuthCard title="Join your team">
      {!token ? (
        <p className="alert" role="alert">This invitation link is incomplete.</p>
      ) : preview.error ? (
        <>
          <p className="alert" role="alert">{preview.error.message}</p>
          {preview.error instanceof ApiError && preview.error.status === 410 && signIn}
        </>
      ) : !p ? (
        <p role="status">Loading…</p>
      ) : needsAccount ? (
        <form onSubmit={submit}>
          {invited}
          <p className="muted">Create your account to accept the invitation.</p>
          <FormError message={create.error?.message} />
          <Field label="Email" type="email" readOnly value={p.email} />
          <Field label="Your name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <NewPassword hint="At least 10 characters. We'll email a link to confirm your address." value={password} onChange={setPassword} />
          <button className="btn filled wide" type="submit" disabled={create.isPending}>Join</button>
        </form>
      ) : needsSignIn ? (
        <>
          {invited}
          <Field label="Email" type="email" readOnly value={p.email} />
          <p className="alert" role="alert">{err.message}</p>
          {signIn}
        </>
      ) : err ? (
        <p className="alert" role="alert">{err.message}</p>
      ) : (
        <>
          {invited}
          <p role="status">Joining…</p>
        </>
      )}
    </AuthCard>
  );
}
