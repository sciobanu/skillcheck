import {
  Alert,
  Box,
  Button,
  ColorInput,
  ColorSwatch,
  FileButton,
  Group,
  Image,
  Loader,
  Paper,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
  Title,
} from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  deleteWorkspace,
  getSettings,
  removeLogo,
  setNotifications,
  updateSettings,
  uploadLogo,
  type SettingsPatch,
  type WorkspaceSettings,
} from "../../api";
import { useMe } from "../../shell/useMe";
import { brandVars } from "../../theme/palette";
import { Fold } from "../../ui/Fold";
import { Icon, type IconName } from "../../ui/Icon";
import { FormError } from "../AuthCard";
import { Hero } from "../take/Hero";
import { readLogo } from "./readLogo";
import { SecurityCard } from "./SecurityCard";

const SWATCHES = ["#0b57d0", "#00897b", "#2e7d32", "#e65100", "#d81b60", "#6a1b9a", "#37474f"];
const FULL_HEX = /^#[0-9a-f]{6}$/i;
const MONTHS = Array.from({ length: 24 }, (_, i) => ({
  value: String(i + 1),
  label: `${i + 1} ${i === 0 ? "month" : "months"} after their last activity`,
}));

type Draft = Required<SettingsPatch>;
const draftOf = (s: WorkspaceSettings): Draft => ({
  name: s.name,
  brandColor: s.brandColor,
  privacyNotice: s.privacyNotice,
  retentionMonths: s.retentionMonths,
});

/** A section heading with a small icon beside it (look only). */
function SectionTitle({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <Group gap="sm" wrap="nowrap">
      <ThemeIcon variant="light" size={36} radius="xl" aria-hidden="true">
        <Icon name={icon} size={18} />
      </ThemeIcon>
      <Title order={2} fz={20}>
        {children}
      </Title>
    </Group>
  );
}

/** The custom colour: typing is kept as text until it is a full #rrggbb colour, then it becomes the brand colour. */
function BrandColorInput({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit: (hex: string) => void }) {
  const [text, setText] = useState(value.toLowerCase());
  useEffect(() => setText(value.toLowerCase()), [value]);
  return (
    <ColorInput
      label="Custom colour"
      format="hex"
      w={200}
      withPicker={false}
      eyeDropperButtonProps={{ "aria-label": "Pick a colour from the screen" }}
      value={text}
      disabled={disabled}
      onChange={(v) => {
        setText(v);
        if (FULL_HEX.test(v)) onCommit(v.toLowerCase());
      }}
      fixOnBlur={false}
      onBlur={() => setText(value.toLowerCase())}
    />
  );
}

/** The workspace's brand, privacy notice and data retention; owner and admins can change them. */
export function SettingsPage() {
  const workspaceId = useMe().data?.currentWorkspaceId;
  // Each workspace gets a fresh form: unsaved changes never carry over to another workspace.
  return <Settings key={workspaceId ?? ""} workspaceId={workspaceId} />;
}

function Settings({ workspaceId }: { workspaceId: string | null | undefined }) {
  const qc = useQueryClient();
  const key = ["settings", workspaceId];
  const settings = useQuery({ queryKey: key, queryFn: getSettings });
  // Unsaved changes; null shows the saved values.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  const [logoError, setLogoError] = useState("");
  const resetLogoInput = useRef<() => void>(null);

  const stored = (s: WorkspaceSettings) => {
    qc.setQueryData(key, s);
    // The shell shows the name, colour and logo from /api/me.
    void qc.invalidateQueries({ queryKey: ["me"] });
  };
  const save = useMutation({
    mutationFn: updateSettings,
    onSuccess: (s) => {
      stored(s);
      setDraft(null);
      setSavedNote(true);
    },
  });
  const upload = useMutation({ mutationFn: uploadLogo, onSuccess: stored });
  const notify = useMutation({
    mutationFn: setNotifications,
    onSuccess: ({ submissions }) =>
      qc.setQueryData<WorkspaceSettings>(key, (s) => (s ? { ...s, notifySubmissions: submissions } : s)),
  });
  const remove = useMutation({ mutationFn: removeLogo, onSuccess: stored });

  if (settings.isError) return <FormError message={settings.error.message} />;
  if (!settings.data)
    return (
      <Group role="status" gap="sm">
        <Loader size="sm" />
        <Text>Loading…</Text>
      </Group>
    );

  const s = settings.data;
  const d = draft ?? draftOf(s);
  const canManage = s.role !== "member";
  const isOwner = s.role === "owner";
  const edit = (patch: SettingsPatch) => {
    setDraft({ ...d, ...patch });
    setSavedNote(false);
  };

  const pickLogo = async (f: File | null) => {
    resetLogoInput.current?.(); // the same file can be chosen again
    if (!f) return;
    setLogoError("");
    upload.reset();
    remove.reset();
    try {
      upload.mutate(await readLogo(f));
    } catch (err) {
      setLogoError((err as Error).message);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(d);
  };
  const logoBusy = upload.isPending || remove.isPending;

  return (
    <>
      <Box mt="xs" mb="xl">
        <Title order={1} fz={28}>
          Settings
        </Title>
        <Text c="dimmed">Your brand on the candidate pages, the invitation emails and the PDF reports.</Text>
      </Box>
      <Stack gap="md" maw={860}>
        {!canManage && (
          <Alert color="gray" variant="light" role="note" icon={<Icon name="info" size={18} />}>
            Only admins can change these settings.
          </Alert>
        )}
        <Paper component="form" p="xl" onSubmit={submit}>
          <Stack gap="lg">
            <SectionTitle icon="palette">Brand</SectionTitle>
            <TextInput
              label="Organization name"
              value={d.name}
              maxLength={100}
              required
              withAsterisk={false}
              disabled={!canManage}
              onChange={(e) => edit({ name: e.target.value })}
            />

            <Box component="fieldset" m={0} p={0} style={{ border: 0, minWidth: 0 }}>
              <Text component="legend" fw={500} size="sm" p={0} mb={8}>
                Brand colour
              </Text>
              <Group gap="md" align="flex-end">
                <Group gap={8}>
                  {SWATCHES.map((c) => {
                    const on = d.brandColor.toLowerCase() === c;
                    return (
                      <ColorSwatch
                        key={c}
                        component="button"
                        type="button"
                        color={c}
                        size={32}
                        aria-pressed={on}
                        aria-label={`Colour ${c}`}
                        disabled={!canManage}
                        style={{ cursor: canManage ? "pointer" : "default" }}
                        onClick={() => edit({ brandColor: c })}
                      >
                        {on && <Icon name="check" size={16} />}
                      </ColorSwatch>
                    );
                  })}
                </Group>
                <BrandColorInput value={d.brandColor} disabled={!canManage} onCommit={(hex) => edit({ brandColor: hex })} />
              </Group>
              <Text size="sm" c="dimmed" mt={8}>
                The app builds all its colours from this one, in light and dark mode.
              </Text>
            </Box>

            <Box component="fieldset" m={0} p={0} style={{ border: 0, minWidth: 0 }}>
              <Text component="legend" fw={500} size="sm" p={0} mb={8}>
                Logo
              </Text>
              <Group gap="md">
                <Paper
                  miw={160}
                  h={72}
                  p="xs"
                  bg="var(--mantine-color-default-hover)"
                  style={{ display: "grid", placeItems: "center", borderStyle: s.logoUrl ? "solid" : "dashed" }}
                >
                  {s.logoUrl ? (
                    <Image src={s.logoUrl} alt="Logo preview" mah={56} maw={220} w="auto" fit="contain" />
                  ) : (
                    <Text size="sm" c="dimmed">
                      No logo
                    </Text>
                  )}
                </Paper>
                {canManage && (
                  <>
                    <FileButton
                      accept="image/png,image/jpeg,image/webp"
                      resetRef={resetLogoInput}
                      inputProps={{ "aria-label": "Logo file" }}
                      onChange={(f) => void pickLogo(f)}
                    >
                      {(props) => (
                        <Button {...props} variant="light" leftSection={<Icon name="upload" size={18} />} disabled={logoBusy}>
                          {s.logoUrl ? "Replace logo" : "Upload logo"}
                        </Button>
                      )}
                    </FileButton>
                    {s.logoUrl && (
                      <Button variant="subtle" color="red" disabled={logoBusy} onClick={() => remove.mutate()}>
                        Remove
                      </Button>
                    )}
                  </>
                )}
              </Group>
              <Text size="sm" c="dimmed" mt={8}>
                PNG, JPEG or WebP, up to 200 KB. Wide logos work best.
              </Text>
            </Box>
            <FormError message={logoError || upload.error?.message || remove.error?.message} />

            <Stack gap={8}>
              <Text id="brand-preview" fw={500} size="sm">
                Preview
              </Text>
              <div role="group" aria-labelledby="brand-preview" style={brandVars(d.brandColor) as CSSProperties}>
                <Hero company={d.name || s.name} logoUrl={s.logoUrl} mini>
                  <p className="hero-t">Hello, Alex</p>
                  <p>Your assessments are ready.</p>
                </Hero>
              </div>
            </Stack>

            <Stack gap={8} pt="lg" style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}>
              <SectionTitle icon="picture_as_pdf">Privacy notice</SectionTitle>
              <Text size="sm" c="dimmed">
                Candidates must accept this before they start. Leave it empty to use the standard notice.
              </Text>
            </Stack>
            <Textarea
              label="Notice text"
              autosize
              minRows={5}
              maxLength={3000}
              value={d.privacyNotice}
              placeholder={s.defaultPrivacyNotice}
              disabled={!canManage}
              styles={{ input: { "--input-placeholder-color": "var(--mantine-color-gray-6)" } }}
              onChange={(e) => edit({ privacyNotice: e.target.value })}
            />

            <Box pt="lg" style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}>
              <SectionTitle icon="database">Candidate data</SectionTitle>
            </Box>
            <Select
              label="Keep candidate data for"
              description="Older candidate data is deleted automatically every hour."
              inputWrapperOrder={["label", "input", "description", "error"]}
              data={MONTHS}
              value={String(d.retentionMonths)}
              allowDeselect={false}
              disabled={!canManage}
              onChange={(v) => v && edit({ retentionMonths: Number(v) })}
            />

            <FormError message={save.error?.message} />
            <div role="status">{savedNote && <Text>Settings saved.</Text>}</div>
            {canManage && (
              <Group justify="flex-end" gap="sm">
                <Button
                  type="button"
                  variant="default"
                  disabled={!draft || save.isPending}
                  onClick={() => {
                    setDraft(null);
                    save.reset();
                  }}
                >
                  Discard changes
                </Button>
                <Button type="submit" leftSection={<Icon name="save" size={18} />} loading={save.isPending}>
                  Save settings
                </Button>
              </Group>
            )}
          </Stack>
        </Paper>

        {canManage && <SecurityCard workspace={s.name} />}

        <Paper p="lg">
          <Group justify="space-between" wrap="nowrap">
            <SectionTitle icon="bell">Your notifications</SectionTitle>
            <Switch
              labelPosition="left"
              label="Email me when a candidate submits"
              checked={s.notifySubmissions}
              disabled={notify.isPending}
              onChange={(e) => notify.mutate(e.currentTarget.checked)}
            />
          </Group>
          <FormError message={notify.error?.message} />
        </Paper>

        {isOwner && <DeleteWorkspace name={s.name} />}
      </Stack>
    </>
  );
}

/** The owner deletes the workspace, confirmed by typing its name exactly; then the app opens what is left. */
function DeleteWorkspace({ name }: { name: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const remove = useMutation({
    mutationFn: () => deleteWorkspace(typed, password),
    onSuccess: async () => {
      await qc.invalidateQueries();
      navigate("/app");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    remove.mutate();
  };
  return (
    <Fold
      title="Danger area"
      summary="Delete the organization"
      danger
      icon={
        <ThemeIcon variant="light" color="red" size={36} radius="xl">
          <Icon name="warning" size={18} />
        </ThemeIcon>
      }
    >
      <form onSubmit={submit}>
        <Stack gap="md" pt="xs">
          <Box>
            <Title order={3} fz={16} mb={4}>
              Delete organization
            </Title>
            <Text size="sm" c="dimmed">
              Deletes all projects, candidates, results and members of {name}. This can't be undone.
            </Text>
          </Box>
          <TextInput label={`Type ${name} to confirm`} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <TextInput
            label="Your password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <FormError message={remove.error?.message} />
          <Group justify="flex-end">
            <Button
              type="submit"
              color="red"
              leftSection={<Icon name="delete_forever" size={18} />}
              loading={remove.isPending}
              disabled={typed !== name || !password}
            >
              Delete organization
            </Button>
          </Group>
        </Stack>
      </form>
    </Fold>
  );
}
