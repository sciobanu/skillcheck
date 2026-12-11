import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getCompanyInvitePreview, getReferrer, signUp } from "../api";
import { AuthCard, Field, FormError, NewPassword } from "./AuthCard";

export function SignUp() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  // A company invitation link (/signup?invite=…) fills in the invited address and company.
  const [params] = useSearchParams();
  const invite = params.get("invite") ?? undefined;
  // A referral link (/signup?ref=…) names the company that invited this one; both get credits later.
  const ref = params.get("ref") ?? undefined;
  const referrer = useQuery({
    queryKey: ["referrer", ref],
    queryFn: () => getReferrer(ref!),
    enabled: ref !== undefined,
    retry: false,
  }).data;
  const preview = useQuery({
    queryKey: ["company-invite", invite],
    queryFn: () => getCompanyInvitePreview(invite!),
    enabled: invite !== undefined,
    retry: false,
  });
  const [companyName, setCompanyName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const invited = preview.data;
  useEffect(() => {
    if (!invited) return;
    setCompanyName((v) => v || invited.companyName);
    setEmail((v) => v || invited.email);
  }, [invited]);

  const m = useMutation({
    mutationFn: signUp,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["me"] });
      navigate("/app");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // The repeated password must match (jsdom and old browsers don't stop the submit themselves).
    if (!(e.currentTarget as HTMLFormElement).checkValidity()) return;
    // The required box below blocks the submit until it is ticked.
    m.mutate({ companyName, name, email, password, acceptDpa: true, ...(invited ? { invite } : {}), ...(referrer ? { ref } : {}) });
  };

  return (
    <AuthCard
      title={invited ? `Set up ${invited.companyName}` : "Create your account"}
      intro={invited ? "You're invited to create your company's organization on Vettora." : "Set up an organization for your hiring team."}
    >
      {invited && (
        <p className="invite-note">
          Sign up with <b>{invited.email}</b> and your email is confirmed right away.
        </p>
      )}
      {referrer && !invited && (
        <p className="invite-note">
          Invited by <b>{referrer.companyName}</b>: when your first candidate submits a test, you both get 10 extra candidates.
        </p>
      )}
      {preview.isError && (
        <p className="alert" role="alert">This invitation has expired or was already used. You can still create an account.</p>
      )}
      <form onSubmit={submit}>
        <FormError message={m.error?.message} />
        <Field label="Company name" autoComplete="organization" required maxLength={100} value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
        <Field label="Your name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        <Field label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <NewPassword value={password} onChange={setPassword} />
        <label className="consent small" style={{ margin: "12px 0 16px" }}>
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
