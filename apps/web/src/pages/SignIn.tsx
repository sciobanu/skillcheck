import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Anchor, Button, Text } from "@mantine/core";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getMe, signIn } from "../api";
import { AuthCard, Field, FormError, safeNext } from "./AuthCard";

export function SignIn() {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const m = useMutation({
    mutationFn: signIn,
    onSuccess: async () => {
      const me = await qc.fetchQuery({ queryKey: ["me"], queryFn: getMe, staleTime: 0 });
      // Someone in two or more organizations picks one first.
      navigate(me.workspaces.length > 1 ? `/choose?next=${encodeURIComponent(next)}` : next);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate({ email, password });
  };

  return (
    <AuthCard title="Sign in">
      <form onSubmit={submit}>
        <FormError message={m.error?.message} />
        <Field label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" fullWidth size="md" radius="xl" loading={m.isPending}>Sign in</Button>
      </form>
      <Text size="sm" mt="md">
        <Anchor component={Link} to="/reset" fw={600}>Forgot your password?</Anchor> · <Anchor component={Link} to="/signup" fw={600}>Create an account</Anchor>
      </Text>
    </AuthCard>
  );
}
