import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { signUp } from "../api";
import { AuthCard, Field, FormError } from "./AuthCard";

export function SignUp() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [companyName, setCompanyName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const m = useMutation({
    mutationFn: signUp,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["me"] });
      navigate("/app");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // The required box below blocks the submit until it is ticked.
    m.mutate({ companyName, name, email, password, acceptDpa: true });
  };

  return (
    <AuthCard title="Create your account" intro="Set up an organization for your hiring team.">
      <form onSubmit={submit}>
        <FormError message={m.error?.message} />
        <Field label="Company name" autoComplete="organization" required maxLength={100} value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
        <Field label="Your name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        <Field label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />
        <p className="hint">At least 10 characters.</p>
        <label className="row small" style={{ margin: "12px 0" }}>
          <input type="checkbox" required />
          <span>
            I accept the{" "}
            <a href="/legal/dpa" target="_blank" rel="noopener">
              data-processing agreement
            </a>{" "}
            on behalf of my company.
          </span>
        </label>
        <button className="btn filled wide" type="submit" disabled={m.isPending}>Create account</button>
      </form>
      <p className="small" style={{ marginTop: 16 }}>
        Already have an account? <Link to="/signin">Sign in</Link>
      </p>
    </AuthCard>
  );
}
