import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Center, Loader, Text, VisuallyHidden } from "@mantine/core";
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
    <Text mb="sm">
      {p.inviter ? `${p.inviter} invited you` : "You are invited"} to join <b>{p.organization}</b> as {p.role === "admin" ? "an admin" : "a member"}.
    </Text>
  );
  const signIn = (
    <Button component={Link} radius="xl" to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`}>Sign in</Button>
  );

  return (
    <AuthCard title="Join your team">
      {!token ? (
        <FormError message="This invitation link is incomplete." />
      ) : preview.error ? (
        <>
          <FormError message={preview.error.message} />
          {preview.error instanceof ApiError && preview.error.status === 410 && signIn}
        </>
      ) : !p ? (
        <Center mih={120} role="status">
          <Loader />
          <VisuallyHidden>Loading…</VisuallyHidden>
        </Center>
      ) : needsAccount ? (
        <form onSubmit={submit}>
          {invited}
          <Text c="dimmed" mb="md">Create your account to accept the invitation.</Text>
          <FormError message={create.error?.message} />
          <Field label="Email" type="email" readOnly value={p.email} />
          <Field label="Your name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <NewPassword hint="At least 10 characters. We'll email a link to confirm your address." value={password} onChange={setPassword} />
          <Button type="submit" fullWidth size="md" radius="xl" loading={create.isPending}>Join</Button>
        </form>
      ) : needsSignIn ? (
        <>
          {invited}
          <Field label="Email" type="email" readOnly value={p.email} />
          <FormError message={err.message} />
          {signIn}
        </>
      ) : err ? (
        <FormError message={err.message} />
      ) : (
        <>
          {invited}
          <Text role="status">Joining…</Text>
        </>
      )}
    </AuthCard>
  );
}
