import { Anchor, Button, Code, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { setupPlatformMfa, verifyPlatformMfa } from "../../api";
import { FormError } from "../AuthCard";
import { CodeField } from "../twofactor/TwoFactorSetup";

/**
 * In front of the platform: the operator sets up an authenticator app once, then enters a code from it in each
 * session (the code holds for 12 hours).
 */
export function PlatformUnlock({ state }: { state: "setup" | "code" }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const setup = useMutation({ mutationFn: setupPlatformMfa });
  const verify = useMutation({
    mutationFn: () => verifyPlatformMfa(code),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    verify.mutate();
  };
  const askCode = state === "code" || setup.isSuccess;

  return (
    <Paper p="xl" maw={520}>
      <Stack gap="md">
        <Title order={2}>{state === "setup" ? "Set up an authenticator" : "Enter your code"}</Title>
        {state === "setup" && (
          <>
            <Text c="dimmed" size="sm">
              The platform needs a code from an authenticator app on your phone, such as Google Authenticator, Microsoft
              Authenticator or 1Password.
            </Text>
            {setup.data ? (
              <>
                <Text size="sm">Add this key to the app, then type the code it shows.</Text>
                <Code fz="lg" fw={500}>{setup.data.secret.match(/.{1,4}/g)!.join(" ")}</Code>
                <Text size="sm">
                  <Anchor href={setup.data.uri}>Open in authenticator app</Anchor>
                </Text>
              </>
            ) : (
              <Group>
                <Button loading={setup.isPending} onClick={() => setup.mutate()}>
                  Set up authenticator
                </Button>
              </Group>
            )}
            <FormError message={setup.error?.message} />
          </>
        )}
        {askCode && (
          <form onSubmit={submit}>
            <Stack gap="md">
              {state === "code" && <Text c="dimmed" size="sm">Enter the 6-digit code from your authenticator app.</Text>}
              <CodeField value={code} onChange={setCode} />
              <FormError message={verify.error?.message} />
              <Group justify="flex-end">
                <Button type="submit" disabled={!code.trim()} loading={verify.isPending}>Continue</Button>
              </Group>
            </Stack>
          </form>
        )}
      </Stack>
    </Paper>
  );
}
