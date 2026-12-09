import { useMutation } from "@tanstack/react-query";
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
        <p role="status">If that address has an account, a reset link is on its way.</p>
      ) : (
        <form onSubmit={submit}>
          <FormError message={m.error?.message} />
          <Field label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn filled wide" type="submit" disabled={m.isPending}>Send reset link</button>
        </form>
      )}
      <p className="small" style={{ marginTop: 16 }}>
        <Link to="/signin">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}
