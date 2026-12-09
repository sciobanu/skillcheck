import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { acceptInvite, ApiError } from "../api";
import { AuthCard, Field, FormError } from "./AuthCard";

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

  // First try with the token alone: it succeeds for a signed-in invitee. A query (not an effect) so
  // React's double-mount in development sends the single-use token once.
  const attempt = useQuery({
    queryKey: ["join", token],
    enabled: !!token,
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
    create.mutate({ name, password });
  };

  const err = attempt.error;
  const needsAccount = err instanceof ApiError && err.status === 400 && /name and password/i.test(err.message);
  const needsSignIn = err instanceof ApiError && err.status === 401;

  return (
    <AuthCard title="Join your team">
      {!token ? (
        <p className="alert" role="alert">This invitation link is incomplete.</p>
      ) : needsAccount ? (
        <form onSubmit={submit}>
          <p className="muted">Create your account to accept the invitation.</p>
          <FormError message={create.error?.message} />
          <Field label="Your name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <Field label="Password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="hint">At least 10 characters.</p>
          <button className="btn filled wide" type="submit" disabled={create.isPending}>Join</button>
        </form>
      ) : needsSignIn ? (
        <>
          <p className="alert" role="alert">{err.message}</p>
          <Link className="btn filled" to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`}>Sign in</Link>
        </>
      ) : err ? (
        <p className="alert" role="alert">{err.message}</p>
      ) : (
        <p role="status">Joining…</p>
      )}
    </AuthCard>
  );
}
