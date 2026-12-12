import { useMutation } from "@tanstack/react-query";
import { Anchor, Button, Text } from "@mantine/core";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { requestPasswordReset } from "../api";
import { AuthCard, Field, FormError } from "./AuthCard";

export function ResetRequest() {
  const [email, setEmail] = useState("");
  const m = useMutation({ mutationFn: requestPasswordReset });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate(email);
  };

  return (
    <AuthCard title="Reset your password" intro="Enter your email and we will send you a link to choose a new password.">
      {m.isSuccess ? (
        <Text role="status">If that address has an account, a reset link is on its way.</Text>
      ) : (
        <form onSubmit={submit}>
          <FormError message={m.error?.message} />
          <Field label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button type="submit" fullWidth size="md" radius="xl" loading={m.isPending}>Send reset link</Button>
        </form>
      )}
      <Text size="sm" mt="md">
        <Anchor component={Link} to="/signin" fw={600}>Back to sign in</Anchor>
      </Text>
    </AuthCard>
  );
}
