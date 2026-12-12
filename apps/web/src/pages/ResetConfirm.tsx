import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Anchor, Button } from "@mantine/core";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { confirmPasswordReset } from "../api";
import { Icon } from "../ui/Icon";
import { AuthCard, FormError, NewPassword } from "./AuthCard";

export function ResetConfirm() {
  const token = useSearchParams()[0].get("token");
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const m = useMutation({
    mutationFn: confirmPasswordReset,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["me"] });
      navigate("/app");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // The repeated password must match (jsdom and old browsers don't stop the submit themselves).
    if (!(e.currentTarget as HTMLFormElement).checkValidity()) return;
    if (token) m.mutate({ token, password });
  };

  return (
    <AuthCard title="Choose a new password">
      {!token ? (
        <Alert color="red" variant="light" role="alert" icon={<Icon name="error" size={18} />}>
          This reset link is incomplete. <Anchor component={Link} to="/reset" fw={600} inherit>Request a new one</Anchor>.
        </Alert>
      ) : (
        <form onSubmit={submit}>
          <FormError message={m.error?.message} />
          <NewPassword label="New password" value={password} onChange={setPassword} />
          <Button type="submit" fullWidth size="md" radius="xl" loading={m.isPending}>Set password</Button>
        </form>
      )}
    </AuthCard>
  );
}
