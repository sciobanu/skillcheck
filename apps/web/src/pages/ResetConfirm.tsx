import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { confirmPasswordReset } from "../api";
import { AuthCard, Field, FormError } from "./AuthCard";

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
    if (token) m.mutate({ token, password });
  };

  return (
    <AuthCard title="Choose a new password">
      {!token ? (
        <p className="alert" role="alert">This reset link is incomplete. <Link to="/reset">Request a new one</Link>.</p>
      ) : (
        <form onSubmit={submit}>
          <FormError message={m.error?.message} />
          <Field label="New password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="hint">At least 10 characters.</p>
          <button className="btn filled wide" type="submit" disabled={m.isPending}>Set password</button>
        </form>
      )}
    </AuthCard>
  );
}
