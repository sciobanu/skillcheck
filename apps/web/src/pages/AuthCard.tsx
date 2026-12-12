import { Alert, Badge, Box, List, Paper, Text, TextInput, ThemeIcon, Title, type TextInputProps } from "@mantine/core";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "../ui/Icon";
import { AI_TITLE, CONSENT_TITLE, HERO_FINE, HERO_HEADLINE, HERO_HEADLINE_GRADIENT, HERO_LEAD, HERO_PILL, KEEPS_TIME_TITLE, SAVED_TITLE } from "../brand/copy";
import "./auth.css";

const CHECKS = [AI_TITLE, KEEPS_TIME_TITLE, SAVED_TITLE, CONSENT_TITLE];

/**
 * Two-panel auth layout: the dark brand panel on the left, the Vettora mark above the form card on the right.
 * Below 900 px the panel is hidden and the mark becomes a slim dark header.
 */
export function AuthCard({
  title,
  intro,
  badge,
  children,
}: {
  title: string;
  /** Shown above the title, e.g. an icon tile. */
  badge?: ReactNode;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <div className="auth">
      <aside className="auth-brand">
        <div className="auth-glow" aria-hidden="true" />
        <div className="auth-copy">
          <Badge className="auth-pill" variant="outline" radius="xl" size="lg" leftSection={<span className="auth-dot" aria-hidden="true" />}>
            {HERO_PILL}
          </Badge>
          <Title order={2} className="auth-headline">
            {HERO_HEADLINE} <span>{HERO_HEADLINE_GRADIENT}</span>
          </Title>
          <Text size="lg" className="auth-lead">
            {HERO_LEAD}
          </Text>
          <List
            spacing="sm"
            center
            c="inherit"
            icon={
              <ThemeIcon size={24} radius="xl" variant="gradient" gradient={{ from: "#7a35f0", to: "#087cfa", deg: 135 }}>
                <Icon name="check" size={14} />
              </ThemeIcon>
            }
          >
            {CHECKS.map((c) => (
              <List.Item key={c}>{c}</List.Item>
            ))}
          </List>
        </div>
        <Text size="sm" className="auth-fine">
          {HERO_FINE}
        </Text>
      </aside>
      <main className="auth-main">
        <div className="auth-mark">
          <img src="/brand/vettora-icon.svg" alt="Vettora" />
          <span>Vettora</span>
        </div>
        <Paper className="auth-card" withBorder radius="lg" shadow="xs" p={32}>
          {badge}
          <Title order={1} fz={28}>
            {title}
          </Title>
          {intro && (
            <Text c="dimmed" mt={6}>
              {intro}
            </Text>
          )}
          <Box mt={24}>{children}</Box>
        </Paper>
      </main>
    </div>
  );
}

export function Field({ label, ...input }: { label: string } & Omit<TextInputProps, "label"> & { type?: string; maxLength?: number; autoComplete?: string }) {
  return <TextInput mb="md" withAsterisk={false} {...input} label={label} variant={input.readOnly ? "filled" : "default"} />;
}

export const PASSWORDS_DIFFER = "The passwords don't match.";

/**
 * A new password and the same password again. Until both match, the repeat field is invalid, so the form's
 * `checkValidity()` fails and the browser won't submit it; the mismatch shows under the field once something is typed.
 */
export function NewPassword({
  label = "Password",
  hint = "At least 10 characters.",
  value,
  onChange,
}: {
  label?: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [again, setAgain] = useState("");
  const repeat = useRef<HTMLInputElement>(null);
  const id = useId();
  const differ = again !== value;
  useEffect(() => repeat.current?.setCustomValidity(differ ? PASSWORDS_DIFFER : ""), [differ]);
  const shown = differ && again !== "";
  return (
    <>
      <TextInput
        id={`${id}-pw`}
        type="password"
        label={label}
        description={hint}
        autoComplete="new-password"
        required
        withAsterisk={false}
        minLength={10}
        maxLength={200}
        mb="md"
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
      <TextInput
        id={`${id}-again`}
        ref={repeat}
        type="password"
        label={`Repeat ${label.toLowerCase()}`}
        description={shown ? undefined : "Type it again so a typo doesn't lock you out."}
        error={shown ? <span role="alert">{PASSWORDS_DIFFER}</span> : undefined}
        autoComplete="new-password"
        required
        withAsterisk={false}
        maxLength={200}
        mb="md"
        value={again}
        onChange={(e) => setAgain(e.currentTarget.value)}
      />
    </>
  );
}

export function FormError({ message }: { message?: string | undefined }) {
  return message ? (
    <Alert color="red" variant="light" role="alert" mb="md" icon={<Icon name="error" size={18} />}>
      {message}
    </Alert>
  ) : null;
}

const FORBIDDEN = /[\x00-\x20\\]/;

/** Only same-origin paths are allowed as a post-sign-in target; anything else becomes /app. */
export function safeNext(next: string | null): string {
  const fallback = "/app";
  if (!next || !next.startsWith("/") || next.startsWith("//")) return fallback;
  try {
    // Control characters and backslashes are stripped or rewritten by browsers, which can turn
    // "/<TAB>/host" into "//host", so reject them raw and percent-decoded.
    if (FORBIDDEN.test(next) || FORBIDDEN.test(decodeURIComponent(next))) return fallback;
    const u = new URL(next, window.location.origin);
    if (u.origin !== window.location.origin) return fallback;
    const path = u.pathname + u.search + u.hash;
    return /^\/(?![/\\])/.test(path) ? path : fallback;
  } catch {
    return fallback;
  }
}
