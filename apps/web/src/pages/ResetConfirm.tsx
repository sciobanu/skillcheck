import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { confirmPasswordReset } from "../api";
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
        <p className="alert" role="alert">This reset link is incomplete. <Link to="/reset">Request a new one</Link>.</p>
      ) : (
        <form onSubmit={submit}>
          <FormError message={m.error?.message} />
          <NewPassword label="New password" value={password} onChange={setPassword} />
          <button className="btn filled wide" type="submit" disabled={m.isPending}>Set password</button>
        </form>
      )}
    </AuthCard>
  );
}
