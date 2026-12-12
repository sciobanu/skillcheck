import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Anchor, AppShell as AppShellFrame, Box, Button, Center, Container, Divider, Group, Image, Loader, Paper, Stack, Text, ThemeIcon, Title, UnstyledButton, VisuallyHidden } from "@mantine/core";
import { Suspense, useEffect, useId, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { acceptDpa, ApiError, eraseCandidateInBlocked, resendVerification, signOut, switchWorkspace, TWO_FACTOR_EVENT, type TwoFactorEventDetail } from "../api";
import { AuthCard } from "../pages/AuthCard";
import { EraseDialog } from "../pages/candidates/EraseDialog";
import { TwoFactorBanner, TwoFactorGate, TwoFactorSignIn } from "../pages/twofactor/TwoFactorScreens";
import { TwoFactorDialog } from "../pages/twofactor/TwoFactorSetup";
import { BrandScope } from "../theme/BrandScope";
import { useMe } from "./useMe";
import { Icon, type IconName } from "../ui/Icon";
import { MenuButton, type MenuItem } from "../ui/MenuButton";
import "./shell.css";

/** Until the email address is confirmed, this replaces the whole app (the server refuses everything else too). */
const RESEND_WAIT_S = 60;

/** The only screen an account sees until its email address is confirmed (the server refuses everything else). */
function ConfirmEmail({ email, onSignOut, signingOut }: { email: string; onSignOut: () => void; signingOut: boolean }) {
  const qc = useQueryClient();
  const [note, setNote] = useState<{ tone: "ok" | "info" | "warn"; text: string } | null>(null);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const resend = useMutation({
    mutationFn: resendVerification,
    onSuccess: () => {
      setNote({ tone: "ok", text: "A new link is on its way. It can take a minute to arrive." });
      setWait(RESEND_WAIT_S);
    },
    onError: (e) =>
      setNote({ tone: e instanceof ApiError && e.status === 429 ? "info" : "warn", text: e.message }),
  });
  const check = useMutation({
    mutationFn: async () => {
      await qc.refetchQueries({ queryKey: ["me"] });
      return qc.getQueryData<{ user: { emailVerified: boolean } }>(["me"])?.user.emailVerified ?? false;
    },
    onSuccess: (confirmed) => {
      if (!confirmed)
        setNote({ tone: "warn", text: "We don't see the confirmation yet. Go to your inbox, click the link in the newest email from Vettora, then try again." });
    },
  });
  const clock = `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}`;
  return (
    <AuthCard
      title="Check your inbox"
      badge={
        <ThemeIcon size={56} radius="lg" mb={20} variant="gradient" gradient={{ from: "#7a35f0", to: "#087cfa", deg: 135 }} aria-hidden="true">
          <Icon name="mail" size={28} />
        </ThemeIcon>
      }
    >
      <Stack gap="lg">
        <Stack gap="xs">
          <Text c="dimmed">We sent a confirmation link to</Text>
          <Text fw={600} style={{ overflowWrap: "anywhere" }}>{email}</Text>
          <Text c="dimmed">Go to your inbox and click the confirmation link to start using Vettora. The link works for 48 hours.</Text>
        </Stack>
        {note && (
          <Alert
            color={note.tone === "ok" ? "green" : note.tone === "info" ? "blue" : "yellow"}
            variant="light"
            role={note.tone === "warn" ? "alert" : "status"}
            icon={<Icon name={note.tone === "ok" ? "check" : note.tone === "info" ? "info" : "error"} size={18} />}
          >
            {note.text}
          </Alert>
        )}
        <Stack gap="sm">
          <Button fullWidth size="md" radius="xl" loading={check.isPending} onClick={() => check.mutate()}>
            I've confirmed my email
          </Button>
          <Button variant="default" fullWidth size="md" radius="xl" loading={resend.isPending} disabled={wait > 0} onClick={() => resend.mutate()}>
            {wait > 0 ? `Send a new link (${clock})` : "Send a new link"}
          </Button>
        </Stack>
        <Divider />
        <Stack gap="xs">
          <Text size="xs" c="dimmed">Nothing arrived? Look in your spam or promotions folder. The email comes from Vettora.</Text>
          <Text size="xs" c="dimmed">
            Wrong address?{" "}
            <Anchor component="button" type="button" size="xs" fw={600} disabled={signingOut} onClick={onSignOut}>
              Sign out
            </Anchor>{" "}
            and sign up again with the right one.
          </Text>
        </Stack>
      </Stack>
    </AuthCard>
  );
}

/** For the owner of a workspace from before sign-up asked for the agreement; nothing is blocked meanwhile. */
function DpaBanner({ workspace }: { workspace: string }) {
  const qc = useQueryClient();
  const accept = useMutation({ mutationFn: acceptDpa, onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }) });
  return (
    <Alert color="yellow" role="status" mb="md" icon={<Icon name="gavel" />}>
      <Group gap="sm" wrap="wrap">
        <Text span>{workspace} hasn't accepted the data-processing agreement yet.</Text>
        <Button component="a" variant="subtle" href="/legal/dpa" target="_blank" rel="noopener">
          Read the agreement
        </Button>
        <Button variant="subtle" disabled={accept.isPending} onClick={() => accept.mutate()}>
          Accept the agreement
        </Button>
        {accept.error && <Text span role="alert">{accept.error.message}</Text>}
      </Group>
    </Alert>
  );
}

/** The owner of a blocked company can still delete everything about a candidate's email address. */
function BlockedErase({ workspace }: { workspace: { id: string; name: string } }) {
  const headingId = useId();
  const [erasing, setErasing] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <Paper component="section" withBorder p="md" mb="md" aria-labelledby={headingId}>
      <Title order={2} size="h4" id={headingId}>Delete candidate data for {workspace.name}</Title>
      <Text my="xs">Your organization's access is blocked, but you can still delete everything about a candidate's email address.</Text>
      <Button variant="subtle" color="red" onClick={() => setErasing(true)}>Delete by email</Button>
      <Text role="status" c="dimmed" mt="xs">{message}</Text>
      {erasing && (
        <EraseDialog
          erase={(email) => eraseCandidateInBlocked(workspace.id, email)}
          onClose={() => setErasing(false)}
          onErased={(email) => {
            setErasing(false);
            setMessage(`Everything about ${email} is deleted.`);
          }}
        />
      )}
    </Paper>
  );
}

/** "Loading…" for screen readers, a spinner for everyone else. */
function Loading() {
  return (
    <Center mih="50vh" role="status">
      <Loader />
      <VisuallyHidden>Loading…</VisuallyHidden>
    </Center>
  );
}

export function AppShell() {
  const data = useMe().data;
  const current = data?.workspaces.find((w) => w.id === data.currentWorkspaceId);
  return (
    <BrandScope brand={current?.brandColor}>
      <AppShellBody />
    </BrandScope>
  );
}

function AppShellBody() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const me = useMe();
  const data = me.data;
  const current = data?.workspaces.find((w) => w.id === data.currentWorkspaceId);
  const first = data?.workspaces[0];

  const [twoFactorOpen, setTwoFactorOpen] = useState(false);
  // A request refused for 2FA (the code step, or a requirement that started while this tab was open): show that screen.
  const [lostChange, setLostChange] = useState(false);
  useEffect(() => {
    const onRefused = (e: Event) => {
      if ((e as CustomEvent<TwoFactorEventDetail>).detail.lost) setLostChange(true);
      void qc.invalidateQueries({ queryKey: ["me"] });
    };
    window.addEventListener(TWO_FACTOR_EVENT, onRefused);
    return () => window.removeEventListener(TWO_FACTOR_EVENT, onRefused);
  }, [qc]);

  const switcher = useMutation({
    mutationFn: switchWorkspace,
    onSuccess: () => qc.invalidateQueries(),
  });
  const out = useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      qc.clear();
      navigate("/signin");
    },
  });

  // The current workspace is gone (the user was removed from it): fall back to the first one, once per id.
  const fallbackTried = useRef<string | null>(null);
  const switchTo = switcher.mutate;
  useEffect(() => {
    if (data && !current && first && fallbackTried.current !== first.id) {
      fallbackTried.current = first.id;
      switchTo(first.id);
    }
  }, [data, current, first, switchTo]);

  const profileItems: MenuItem[] = data
    ? [
        { heading: data.user.name, sub: data.user.email },
        ...(data.workspaces.length > 1
          ? [
              { heading: "Switch organization" },
              ...data.workspaces.map((w) => ({
                label: w.name,
                checked: w.id === current?.id,
                disabled: switcher.isPending,
                onSelect: () => {
                  if (w.id !== current?.id) switcher.mutate(w.id);
                },
              })),
              { separator: true as const },
            ]
          : []),
        {
          label: "Two-step verification (2FA)",
          icon: data.twoFactor.on ? "shield_check" : "shield",
          chip: data.twoFactor.on ? { label: "On", tone: "ok" as const } : { label: "Off", tone: "warn" as const },
          onSelect: () => setTwoFactorOpen(true),
        },
        { separator: true as const },
        { label: "Sign out", icon: "log_out", disabled: out.isPending, onSelect: () => out.mutate() },
      ]
    : [];

  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (me.isError) return <Alert color="red" m="md">{me.error.message}</Alert>;
  if (!data) return <Loading />;
  if (!data.user.emailVerified) return <ConfirmEmail email={data.user.email} onSignOut={() => out.mutate()} signingOut={out.isPending} />;
  if (data.twoFactor.state === "code") return <TwoFactorSignIn me={data} onSignOut={() => out.mutate()} signingOut={out.isPending} />;
  if (data.twoFactor.state === "setup") {
    return <TwoFactorGate me={data} lost={lostChange} onSignOut={() => out.mutate()} signingOut={out.isPending} />;
  }

  // Shown to an owner of a blocked company wherever they are: also above an active company's pages.
  const blockedErase = data.blockedOwned.map((w) => <BlockedErase key={w.id} workspace={w} />);
  const body = current ? (
    <>
      {blockedErase}
      <Suspense fallback={<Loading />}>
        <Outlet />
      </Suspense>
    </>
  ) : first ? (
    <>
      {blockedErase}
      <Text role="status">Switching organization…</Text>
    </>
  ) : (
    <>
      <Text>You don't have access to any organization. If your organization's access was blocked, contact Vettora support.</Text>
      {blockedErase}
    </>
  );

  const railItem = (to: string, label: string, icon: IconName) => (
    <UnstyledButton component={NavLink} to={to} className="rail-item">
      <span className="rail-pill"><Icon name={icon} /></span>
      <Text size="xs" fw={600} c="inherit">{label}</Text>
    </UnstyledButton>
  );

  return (
    <AppShellFrame layout="alt" header={{ height: 64 }} navbar={{ width: 88, breakpoint: 0 }} padding={0}>
      <AppShellFrame.Navbar component="nav" aria-label="Main" className="rail" withBorder={false} style={{ alignItems: "center", gap: 12 }}>
        <NavLink to="/app" end aria-label="Home" className="rail-home">
          <img src="/brand/vettora-icon.svg" alt="" width={36} height={36} style={{ display: "block" }} />
        </NavLink>
        {railItem("/app/projects", "Projects", "folder")}
        {railItem("/app/candidates", "Candidates", "users")}
        {railItem("/app/members", "Members", "user_cog")}
        {railItem("/app/settings", "Settings", "settings")}
        {data.platformAdmin && railItem("/app/platform", "Platform", "shield")}
      </AppShellFrame.Navbar>
      <AppShellFrame.Header withBorder={false} className="rail-header">
        <Group h="100%" px="max(3vw, 16px)" gap="sm" wrap="nowrap">
          <Box flex={1} miw={0}>
            {current?.logoUrl ? (
              <Image src={current.logoUrl} alt={current.name} title={current.name} h={36} maw={220} w="auto" fit="contain" />
            ) : (
              <Text fz={{ base: 18, sm: 22 }} truncate>{current?.name ?? "Vettora"}</Text>
            )}
          </Box>
          <MenuButton label={data.user.name} variant="profile" align="end" ariaLabel={`Account: ${data.user.name}`} items={profileItems} dot={data.twoFactor.on ? undefined : "2FA is off"} />
        </Group>
      </AppShellFrame.Header>
      <AppShellFrame.Main className="rail-main">
        <Container size={1180} px="max(3vw, 16px)" pt="xs" pb={48}>
          {switcher.error && <Alert color="red" mb="md">{switcher.error.message}</Alert>}
          {current?.role === "owner" && !current.dpaAccepted && <DpaBanner workspace={current.name} />}
          {!data.twoFactor.on && <TwoFactorBanner onSetUp={() => setTwoFactorOpen(true)} />}
          {body}
        </Container>
      </AppShellFrame.Main>
      {twoFactorOpen && <TwoFactorDialog twoFactor={data.twoFactor} onClose={() => setTwoFactorOpen(false)} />}
    </AppShellFrame>
  );
}
