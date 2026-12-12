import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Center, Loader, Stack, Text, VisuallyHidden } from "@mantine/core";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, switchWorkspace } from "../api";
import { Icon } from "../ui/Icon";
import { useMe } from "../shell/useMe";
import { ROLE_LABEL } from "./roles";
import { AuthCard, FormError, safeNext } from "./AuthCard";

/** After sign-in, someone in two or more organizations picks the one to open. */
export function ChooseWorkspace() {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  const choose = useMutation({
    mutationFn: switchWorkspace,
    onSuccess: async () => {
      await qc.invalidateQueries();
      navigate(next, { replace: true });
    },
  });

  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to="/signin" replace />;
  if (me.isError) return <Alert color="red" variant="light" role="alert" m="md" icon={<Icon name="error" size={18} />}>{me.error.message}</Alert>;
  if (!me.data)
    return (
      <Center mih="50vh" role="status">
        <Loader />
        <VisuallyHidden>Loading…</VisuallyHidden>
      </Center>
    );
  if (me.data.workspaces.length < 2) return <Navigate to={next} replace />;

  return (
    <AuthCard title="Choose an organization" intro="You're a member of more than one organization. You can switch later from the top of the app.">
      <FormError message={choose.error?.message} />
      <Stack component="ul" aria-label="Organizations" gap="sm" m={0} p={0} style={{ listStyle: "none" }}>
        {me.data.workspaces.map((w) => (
          <li key={w.id}>
            <Button
              variant="default"
              fullWidth
              radius="xl"
              h={56}
              justify="flex-start"
              disabled={choose.isPending}
              onClick={() => choose.mutate(w.id)}
            >
              <Stack gap={0} align="flex-start">
                <Text component="span" fw={600}>{w.name}</Text>
                <Text component="span" size="sm" c="dimmed">
                  {ROLE_LABEL[w.role]}
                  {w.id === me.data.currentWorkspaceId ? " · last used" : ""}
                </Text>
              </Stack>
            </Button>
          </li>
        ))}
      </Stack>
    </AuthCard>
  );
}
