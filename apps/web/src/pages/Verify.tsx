import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Text } from "@mantine/core";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ApiError, verifyEmail } from "../api";
import { Icon } from "../ui/Icon";
import { AuthCard } from "./AuthCard";

export function Verify() {
  const token = useSearchParams()[0].get("token");
  const here = useLocation();
  const qc = useQueryClient();
  // A query (not an effect) so React's double-mount in development sends the single-use token once.
  const q = useQuery({
    queryKey: ["verify", token],
    enabled: !!token,
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      await verifyEmail(token!);
      await qc.invalidateQueries({ queryKey: ["me"] });
      return true;
    },
  });

  return (
    <AuthCard title="Verify your email">
      {!token ? (
        <Alert color="red" variant="light" role="alert" icon={<Icon name="error" size={18} />}>This verification link is incomplete.</Alert>
      ) : q.isError && q.error instanceof ApiError && q.error.status === 401 ? (
        <>
          <Text role="status" mb="md">Sign in to the account you created to confirm your email address.</Text>
          <Button component={Link} radius="xl" to={`/signin?next=${encodeURIComponent(here.pathname + here.search)}`}>Sign in</Button>
        </>
      ) : q.isError ? (
        <Alert color="red" variant="light" role="alert" icon={<Icon name="error" size={18} />}>{q.error.message}</Alert>
      ) : q.isSuccess ? (
        <>
          <Text role="status" mb="md">Your email is verified.</Text>
          <Button component={Link} radius="xl" to="/app">Continue</Button>
        </>
      ) : (
        <Text role="status">Verifying…</Text>
      )}
    </AuthCard>
  );
}
