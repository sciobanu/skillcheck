import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Anchor, Button, Checkbox, Text } from "@mantine/core";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getCompanyInvitePreview, getReferrer, signUp } from "../api";
import { Icon } from "../ui/Icon";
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
        <Alert color="blue" variant="light" role="status" mb="md" icon={<Icon name="info" size={18} />}>
          Sign up with <b>{invited.email}</b> and your email is confirmed right away.
        </Alert>
      )}
      {referrer && !invited && (
        <Alert color="blue" variant="light" role="status" mb="md" icon={<Icon name="info" size={18} />}>
          Invited by <b>{referrer.companyName}</b>: when your first candidate submits a test, you both get 10 extra candidates.
        </Alert>
      )}
      {preview.isError && (
        <Alert color="red" variant="light" role="alert" mb="md" icon={<Icon name="error" size={18} />}>
          This invitation has expired or was already used. You can still create an account.
        </Alert>
      )}
      <form onSubmit={submit}>
        <FormError message={m.error?.message} />
        <Field label="Company name" autoComplete="organization" required maxLength={100} value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
        <Field label="Your name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        <Field label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <NewPassword value={password} onChange={setPassword} />
        <Checkbox
          required
          size="sm"
          mb="md"
          label={
            <>
              I accept the{" "}
              <Anchor href="/legal/dpa" target="_blank" rel="noopener" inherit>
                data-processing agreement
              </Anchor>{" "}
              on behalf of my company.
            </>
          }
        />
        <Button type="submit" fullWidth size="md" radius="xl" loading={m.isPending}>Create account</Button>
      </form>
      <Text size="sm" ta="center" mt="md">
        Already have an account? <Anchor component={Link} to="/signin" fw={600}>Sign in</Anchor>
      </Text>
    </AuthCard>
  );
}
