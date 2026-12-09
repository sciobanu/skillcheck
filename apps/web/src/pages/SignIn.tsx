import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { signIn } from "../api";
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
      await qc.invalidateQueries({ queryKey: ["me"] });
      navigate(next);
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
        <button className="btn filled wide" type="submit" disabled={m.isPending}>Sign in</button>
      </form>
      <p className="small" style={{ marginTop: 16 }}>
        <Link to="/reset">Forgot your password?</Link> · <Link to="/signup">Create an account</Link>
      </p>
    </AuthCard>
  );
}
