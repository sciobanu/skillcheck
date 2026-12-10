import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, switchWorkspace } from "../api";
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
  if (me.isError) return <p className="alert" role="alert">{me.error.message}</p>;
  if (!me.data) return <p role="status" className="page">Loading…</p>;
  if (me.data.workspaces.length < 2) return <Navigate to={next} replace />;

  return (
    <AuthCard title="Choose an organization" intro="You're a member of more than one organization. You can switch later from the top of the app.">
      <FormError message={choose.error?.message} />
      <ul className="ws-choice" aria-label="Organizations">
        {me.data.workspaces.map((w) => (
          <li key={w.id}>
            <button className="btn outlined wide" type="button" disabled={choose.isPending} onClick={() => choose.mutate(w.id)}>
              <span>{w.name}</span>
              <small className="muted">
                {ROLE_LABEL[w.role]}
                {w.id === me.data.currentWorkspaceId ? " · last used" : ""}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </AuthCard>
  );
}
