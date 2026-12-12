import { Alert, Box, Button, Checkbox, Code, Group, List, Paper, Stack, Stepper, Text, TextInput } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { encode } from "uqr";
import { disableTwoFactor, enableTwoFactor, newBackupCodes, setupTwoFactor, type TwoFactor } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";

/** The otpauth link as a QR code for the authenticator app. */
export function QrCode({ text, size = 168 }: { text: string; size?: number }) {
  const qr = encode(text, { border: 2 });
  const path = qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <Paper withBorder p="xs" radius="md" bg="#fff" style={{ flex: "none", lineHeight: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges">
        <rect width={qr.size} height={qr.size} fill="#fff" />
        <path d={path} fill="#000" />
      </svg>
    </Paper>
  );
}

/**
 * A code field. "app": the 6-digit code; "backup": a backup code; "either": an app code or a backup code (shown as an
 * app code, which most people type).
 */
export function CodeField({ value, onChange, label = "Code", kind = "app", autoFocus = false }: { value: string; onChange: (v: string) => void; label?: string; kind?: "app" | "backup" | "either"; autoFocus?: boolean }) {
  return (
    <TextInput
      label={label}
      inputMode={kind === "app" ? "numeric" : "text"}
      autoComplete="one-time-code"
      autoCapitalize="off"
      spellCheck={false}
      maxLength={kind === "app" ? 7 : 12}
      placeholder={kind === "backup" ? "xxxx-xxxx" : "000 000"}
      data-autofocus={autoFocus || undefined}
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
      styles={{
        input: {
          fontFamily: "var(--mantine-font-family-monospace)",
          fontWeight: 500,
          fontSize: kind === "backup" ? 18 : 24,
          letterSpacing: kind === "backup" ? "0.12em" : "0.3em",
          textAlign: "center",
        },
      }}
    />
  );
}

function Steps({ at }: { at: 1 | 2 | 3 }) {
  return (
    <Stepper active={at - 1} size="sm" allowNextStepsSelect={false} role="list" aria-label="Steps">
      {["Scan", "Confirm", "Backup codes"].map((name, i) => (
        <Stepper.Step key={name} label={name} component="li" role="listitem" aria-current={i + 1 === at ? "step" : undefined} />
      ))}
    </Stepper>
  );
}

const download = (codes: string[]) => {
  const text = `Vettora backup codes\nEach code works once, instead of a code from your authenticator app.\n\n${codes.join("\n")}\n`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  a.download = "vettora-backup-codes.txt";
  a.click();
  URL.revokeObjectURL(a.href);
};

/** The backup codes, shown once, with copy and download; `onDone` after "I saved my backup codes". */
export function BackupCodes({ codes, done, onDone }: { codes: string[]; done: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <Stack gap="sm">
      <Text c="dimmed" size="sm">Each code works once, if you lose your phone. They're shown only now.</Text>
      <List
        aria-label="Backup codes"
        listStyleType="none"
        p="sm"
        bg="var(--mantine-color-default-hover)"
        ff="monospace"
        fw={500}
        style={{ borderRadius: "var(--mantine-radius-md)", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 20px" }}
      >
        {codes.map((c) => <List.Item key={c}>{c}</List.Item>)}
      </List>
      <Group gap="xs">
        <Button
          variant="default"
          leftSection={<Icon name={copied ? "check" : "content_copy"} />}
          onClick={() => void navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button variant="default" leftSection={<Icon name="download" />} onClick={() => download(codes)}>
          Download .txt
        </Button>
      </Group>
      <Checkbox label="I saved my backup codes" checked={saved} onChange={(e) => setSaved(e.currentTarget.checked)} />
      <Button fullWidth disabled={!saved} onClick={onDone}>{done}</Button>
    </Stack>
  );
}

/** Scan → confirm with a code → backup codes. `onDone` once the codes are saved (2FA is on from the confirm step). */
export function SetupFlow({ done = "Done", onDone }: { done?: string; onDone: () => void }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const setup = useMutation({ mutationFn: setupTwoFactor });
  const enable = useMutation({ mutationFn: () => enableTwoFactor(code), onSuccess: () => setStep(3) });
  const start = setup.mutate;
  useEffect(() => start(), [start]);

  const confirm = (e: FormEvent) => {
    e.preventDefault();
    enable.mutate();
  };

  if (step === 3 && enable.data) {
    return (
      <Stack gap="md">
        <Steps at={3} />
        <BackupCodes codes={enable.data.backupCodes} done={done} onDone={onDone} />
      </Stack>
    );
  }
  if (step === 2) {
    return (
      <form onSubmit={confirm}>
        <Stack gap="md">
          <Steps at={2} />
          <Text c="dimmed" size="sm">Enter the 6-digit code the app shows for Vettora.</Text>
          <CodeField value={code} onChange={setCode} autoFocus />
          <FormError message={enable.error?.message} />
          <Group justify="space-between" wrap="nowrap">
            <Button variant="subtle" onClick={() => setStep(1)}>Back</Button>
            <Button type="submit" disabled={!code.trim()} loading={enable.isPending}>Turn on 2FA</Button>
          </Group>
        </Stack>
      </form>
    );
  }
  const key = setup.data?.secret.match(/.{1,4}/g)!.join(" ");
  return (
    <Stack gap="md">
      <Steps at={1} />
      <Text c="dimmed" size="sm">Scan this code with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.</Text>
      {setup.data ? (
        <Group gap="md">
          <QrCode text={setup.data.uri} />
          <Box>
            <Text c="dimmed" size="sm" mb={6}>Can't scan it? Enter this key:</Text>
            <Code data-testid="secret-key" fz="sm" fw={500} style={{ overflowWrap: "anywhere" }}>{key}</Code>
            <Box>
              <Button
                variant="subtle"
                size="compact-md"
                mt={6}
                leftSection={<Icon name={copied ? "check" : "content_copy"} />}
                onClick={() => void navigator.clipboard.writeText(setup.data!.secret).then(() => setCopied(true))}
              >
                {copied ? "Copied" : "Copy key"}
              </Button>
            </Box>
          </Box>
        </Group>
      ) : (
        !setup.error && <Text role="status">Preparing…</Text>
      )}
      <FormError message={setup.error?.message} />
      <Button fullWidth disabled={!setup.data} onClick={() => setStep(2)}>Next</Button>
    </Stack>
  );
}

type Manage = "view" | "codes" | "off";

/** From the profile menu (and Settings): set up 2FA, or see it, get new backup codes and turn it off. */
export function TwoFactorDialog({ twoFactor, onClose }: { twoFactor: TwoFactor; onClose: () => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<Manage>("view");
  const [code, setCode] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["me"] });
  const fresh = useMutation({ mutationFn: () => newBackupCodes(code), onSuccess: () => setCode("") });
  const off = useMutation({ mutationFn: () => disableTwoFactor(code), onSuccess: async () => { await refresh(); onClose(); } });
  const close = () => {
    void refresh();
    onClose();
  };

  if (!twoFactor.on) {
    return (
      <Dialog open title="Set up two-step verification" onClose={close}>
        <SetupFlow onDone={close} />
      </Dialog>
    );
  }
  const required = twoFactor.requiredBy[0];
  const since = twoFactor.since ? new Date(twoFactor.since).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
  return (
    <Dialog open title="Two-step verification" onClose={close}>
      {mode === "codes" && fresh.data ? (
        <BackupCodes codes={fresh.data.backupCodes} done="Done" onDone={close} />
      ) : mode === "codes" || mode === "off" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            (mode === "codes" ? fresh : off).mutate();
          }}
        >
          <Stack gap="md">
            <Text c="dimmed" size="sm">
              {mode === "codes"
                ? "New codes replace the old ones, which stop working. Enter a code from your app to continue."
                : "Signing in will need only your password. Enter a code from your app, or a backup code, to confirm."}
            </Text>
            <CodeField value={code} onChange={setCode} label={mode === "off" ? "Code or backup code" : "Code"} kind={mode === "off" ? "either" : "app"} autoFocus />
            <FormError message={(mode === "codes" ? fresh : off).error?.message} />
            <Group justify="flex-end" gap="xs">
              <Button variant="default" onClick={() => setMode("view")}>Cancel</Button>
              <Button type="submit" color={mode === "off" ? "red" : undefined} disabled={!code.trim()} loading={fresh.isPending || off.isPending}>
                {mode === "codes" ? "Get new codes" : "Turn off"}
              </Button>
            </Group>
          </Stack>
        </form>
      ) : (
        <Stack gap="md">
          <Alert color="green" variant="light" role="note" icon={<Icon name="verified" size={18} />}>
            <b>On since {since}.</b> Vettora asks for a code from your app each time you sign in.
          </Alert>
          <Group justify="space-between" wrap="nowrap">
            <Text>Backup codes<br /><Text component="span" c="dimmed" size="sm">{twoFactor.backupCodesLeft} of 10 left</Text></Text>
            <Button variant="default" onClick={() => { setCode(""); setMode("codes"); }}>New backup codes</Button>
          </Group>
          <Group justify="space-between" wrap="nowrap">
            <Text>
              Turn off 2FA
              {required && <><br /><Text component="span" c="dimmed" size="sm">{required} requires 2FA, so it stays on while you're a member there.</Text></>}
            </Text>
            <Button variant="default" disabled={!!required} onClick={() => { setCode(""); setMode("off"); }}>Turn off</Button>
          </Group>
          <Group justify="flex-end">
            <Button variant="subtle" onClick={close}>Close</Button>
          </Group>
        </Stack>
      )}
    </Dialog>
  );
}
