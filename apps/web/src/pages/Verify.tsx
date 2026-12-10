import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ApiError, verifyEmail } from "../api";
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
        <p className="alert" role="alert">This verification link is incomplete.</p>
      ) : q.isError && q.error instanceof ApiError && q.error.status === 401 ? (
        <>
          <p role="status">Sign in to the account you created to confirm your email address.</p>
          <Link className="btn filled" to={`/signin?next=${encodeURIComponent(here.pathname + here.search)}`}>Sign in</Link>
        </>
      ) : q.isError ? (
        <p className="alert" role="alert">{q.error.message}</p>
      ) : q.isSuccess ? (
        <>
          <p role="status">Your email is verified.</p>
          <Link className="btn filled" to="/app">Continue</Link>
        </>
      ) : (
        <p role="status">Verifying…</p>
      )}
    </AuthCard>
  );
}
