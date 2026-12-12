import { Alert, Anchor, Badge, Box, Button, Group, Progress, Stack, Switch, Text } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { getTwoFactorPolicy, setTwoFactorRequired, type TwoFactorPolicy } from "../../api";
import { useMe } from "../../shell/useMe";
import { Dialog } from "../../ui/Dialog";
import { Fold } from "../../ui/Fold";
import { Icon } from "../../ui/Icon";
import { FormError } from "../AuthCard";
import { CodeField, TwoFactorDialog } from "../twofactor/TwoFactorSetup";

const names = (list: string[]) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/** Owners and admins require two-step verification (2FA) for everyone in the organization, or stop requiring it. */
export function SecurityCard({ workspace }: { workspace: string }) {
  const me = useMe().data;
  const policy = useQuery({ queryKey: ["two-factor-policy"], queryFn: getTwoFactorPolicy });
  const [dialog, setDialog] = useState<"change" | "own" | "setup" | null>(null);
  if (!policy.data || !me) return null;
  const p = policy.data;
  const without = p.people.filter((x) => !x.on);
  const onCount = p.people.length - without.length;
  const since = p.since ? new Date(p.since).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";

  return (
    <Box>
      <Fold
        title="Security"
        icon={<Icon name="shield" />}
        summary={
          <>
            Two-step verification {p.required ? "required" : "not required"} · {onCount} of {p.people.length}{" "}
            {p.people.length === 1 ? "person has" : "people have"} it on
          </>
        }
      >
        <Stack gap="md" pt="xs">
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Box>
              <Text fw={500}>Require two-step verification (2FA)</Text>
              <Text c="dimmed" size="sm" mt={4}>
                Everyone in {workspace}, owners and admins included, must use a code from an authenticator app to work here.
              </Text>
            </Box>
            <Switch
              aria-label="Require two-step verification"
              style={{ flex: "none" }}
              checked={p.required}
              onChange={() => setDialog(me.twoFactor.on ? "change" : "own")}
            />
          </Group>
          {p.required && (
            <Alert color="green" variant="light" role="note" icon={<Icon name="verified" size={18} />}>
              <b>Required since {since}</b>{p.byName ? `, turned on by ${p.byName}` : ""}.
            </Alert>
          )}
          <Group justify="space-between">
            <Text fw={500} size="sm">{onCount} of {p.people.length} people have 2FA on</Text>
            <Anchor component={Link} to="/app/members" size="sm">See all members</Anchor>
          </Group>
          <Progress value={(100 * onCount) / Math.max(p.people.length, 1)} color="green" size="sm" aria-hidden="true" />
          {without.length > 0 && (
            <Stack component="ul" gap={0} m={0} p={0} style={{ listStyle: "none" }}>
              {without.map((x) => (
                <Group component="li" key={x.userId} justify="space-between" py="xs" style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}>
                  <Text component="span">{x.name} <Text component="span" c="dimmed" size="sm">· {x.role[0]!.toUpperCase() + x.role.slice(1)}</Text></Text>
                  <Group component="span" gap="xs">
                    {p.required && <Text component="span" c="dimmed" size="sm">Blocked until they set it up</Text>}
                    <Badge color="yellow" variant="light">Off</Badge>
                  </Group>
                </Group>
              ))}
            </Stack>
          )}
        </Stack>
      </Fold>
      {dialog === "change" && <ChangeDialog policy={p} workspace={workspace} onClose={() => setDialog(null)} />}
      {dialog === "own" && (
        <Dialog open title="Turn on your own 2FA first" onClose={() => setDialog(null)}>
          <Text c="dimmed">To require 2FA for everyone, you need it yourself, so you can't lock yourself out. It takes about a minute.</Text>
          <Group justify="flex-end" gap="xs" mt="lg">
            <Button variant="default" onClick={() => setDialog(null)}>Cancel</Button>
            <Button onClick={() => setDialog("setup")}>Set up 2FA</Button>
          </Group>
        </Dialog>
      )}
      {dialog === "setup" && <TwoFactorDialog twoFactor={me.twoFactor} onClose={() => setDialog(null)} />}
    </Box>
  );
}

function ChangeDialog({ policy, workspace, onClose }: { policy: TwoFactorPolicy; workspace: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const turnOn = !policy.required;
  const change = useMutation({
    mutationFn: () => setTwoFactorRequired(turnOn, code),
    onSuccess: (next) => {
      qc.setQueryData(["two-factor-policy"], next);
      void qc.invalidateQueries({ queryKey: ["members"] });
      void qc.invalidateQueries({ queryKey: ["me"] });
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };
  const without = policy.people.filter((x) => !x.on).map((x) => x.name);
  return (
    <Dialog open title={turnOn ? `Require 2FA in ${workspace}?` : "Stop requiring 2FA?"} onClose={onClose}>
      <form onSubmit={submit}>
        <Stack gap="md">
          {turnOn ? (
            <>
              {without.length > 0 ? (
                <Text>
                  <b>{names(without)}</b> {without.length === 1 ? "doesn't" : "don't"} have 2FA yet. From now on they can't use Vettora until they
                  set it up: any page they open shows the setup. Nothing they did is lost.
                </Text>
              ) : (
                <Text>Everyone in {workspace} already has 2FA on. New members will set it up right after joining.</Text>
              )}
              <Text c="dimmed" size="sm">Owners and admins get an email about this change.</Text>
            </>
          ) : (
            <Text>People who already use 2FA keep it. Others can work in {workspace} with their password only, and see the reminder again.</Text>
          )}
          <CodeField value={code} onChange={setCode} label="Your code, to confirm" kind="either" autoFocus />
          <Text c="dimmed" size="sm">A code from your authenticator app, or one of your backup codes.</Text>
          <FormError message={change.error?.message} />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button type="submit" color={turnOn ? undefined : "red"} disabled={!code.trim()} loading={change.isPending}>
              {turnOn ? "Require 2FA" : "Stop requiring"}
            </Button>
          </Group>
        </Stack>
      </form>
    </Dialog>
  );
}
