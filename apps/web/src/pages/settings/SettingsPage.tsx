import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent } from "react";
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
import { FormError } from "../AuthCard";
import { Hero } from "../take/Hero";
import { readLogo } from "./readLogo";
import { SecurityCard } from "./SecurityCard";
import { Icon } from "../../ui/Icon";

const SWATCHES = ["#0b57d0", "#00897b", "#2e7d32", "#e65100", "#d81b60", "#6a1b9a", "#37474f"];
const MONTHS = Array.from({ length: 24 }, (_, i) => i + 1);

type Draft = Required<SettingsPatch>;
const draftOf = (s: WorkspaceSettings): Draft => ({
  name: s.name,
  brandColor: s.brandColor,
  privacyNotice: s.privacyNotice,
  retentionMonths: s.retentionMonths,
});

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
  const file = useRef<HTMLInputElement>(null);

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
  if (!settings.data) return <p role="status">Loading…</p>;

  const s = settings.data;
  const d = draft ?? draftOf(s);
  const canManage = s.role !== "member";
  const isOwner = s.role === "owner";
  const edit = (patch: SettingsPatch) => {
    setDraft({ ...d, ...patch });
    setSavedNote(false);
  };

  const pickLogo = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ""; // the same file can be chosen again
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

  return (
    <>
      <div className="ph">
        <div>
          <h1>Settings</h1>
          <p className="muted">Your brand on the candidate pages, the invitation emails and the PDF reports.</p>
        </div>
      </div>
      {!canManage && (
        <p className="banner" role="status">
          Only admins can change these settings.
        </p>
      )}
      <form className="card settings-card" onSubmit={submit}>
        <h2>Brand</h2>
        <label className="tf" style={{ marginTop: 16 }}>
          <span>Organization name</span>
          <input value={d.name} maxLength={100} required disabled={!canManage} onChange={(e) => edit({ name: e.target.value })} />
        </label>

        <fieldset className="tf">
          <legend>Brand colour</legend>
          <div className="swatches">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                className="swatch"
                style={{ background: c }}
                aria-pressed={d.brandColor.toLowerCase() === c}
                aria-label={`Colour ${c}`}
                disabled={!canManage}
                onClick={() => edit({ brandColor: c })}
              />
            ))}
            <input
              type="color"
              aria-label="Custom colour"
              value={d.brandColor.toLowerCase()}
              disabled={!canManage}
              onChange={(e) => edit({ brandColor: e.target.value })}
            />
          </div>
        </fieldset>
        <p className="hint">The app builds all its colours from this one, in light and dark mode.</p>

        <fieldset className="tf">
          <legend>Logo</legend>
          <div className="logobox">
            <div className="logoprev">
              {s.logoUrl ? <img src={s.logoUrl} alt="Logo preview" /> : <span className="muted small">No logo</span>}
            </div>
            {canManage && (
              <>
                <input
                  ref={file}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Logo file"
                  hidden
                  onChange={(e) => void pickLogo(e)}
                />
                <button
                  type="button"
                  className="btn tonal"
                  disabled={upload.isPending || remove.isPending}
                  onClick={() => file.current?.click()}
                >
                  <Icon name="upload" />
                  {s.logoUrl ? "Replace logo" : "Upload logo"}
                </button>
                {s.logoUrl && (
                  <button
                    type="button"
                    className="btn text danger"
                    disabled={upload.isPending || remove.isPending}
                    onClick={() => remove.mutate()}
                  >
                    Remove
                  </button>
                )}
              </>
            )}
          </div>
        </fieldset>
        <p className="hint">PNG, JPEG or WebP, up to 200 KB. Wide logos work best.</p>
        <FormError message={logoError || upload.error?.message || remove.error?.message} />

        <div className="tf">
          <span id="brand-preview">Preview</span>
          <div role="group" aria-labelledby="brand-preview" style={brandVars(d.brandColor) as CSSProperties}>
            <Hero company={d.name || s.name} logoUrl={s.logoUrl} mini>
              <p className="hero-t">Hello, Alex</p>
              <p>Your assessments are ready.</p>
            </Hero>
          </div>
        </div>

        <h2 style={{ marginTop: 12 }}>Privacy notice</h2>
        <p className="muted small">Candidates must accept this before they start. Leave it empty to use the standard notice.</p>
        <label className="tf">
          <span>Notice text</span>
          <textarea
            rows={5}
            maxLength={3000}
            value={d.privacyNotice}
            placeholder={s.defaultPrivacyNotice}
            disabled={!canManage}
            onChange={(e) => edit({ privacyNotice: e.target.value })}
          />
        </label>

        <h2 style={{ marginTop: 12 }}>Candidate data</h2>
        <label className="tf" style={{ marginTop: 16 }}>
          <span>Keep candidate data for</span>
          <select
            value={d.retentionMonths}
            disabled={!canManage}
            onChange={(e) => edit({ retentionMonths: Number(e.target.value) })}
          >
            {MONTHS.map((n) => (
              <option key={n} value={n}>
                {`${n} ${n === 1 ? "month" : "months"} after their last activity`}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">Older candidate data is deleted automatically every hour.</p>

        <FormError message={save.error?.message} />
        {savedNote && <p role="status">Settings saved.</p>}
        {canManage && (
          <div className="row end">
            <button
              type="button"
              className="btn text"
              disabled={!draft || save.isPending}
              onClick={() => {
                setDraft(null);
                save.reset();
              }}
            >
              Discard changes
            </button>
            <button type="submit" className="btn filled" disabled={save.isPending}>
              <Icon name="save" />
              Save settings
            </button>
          </div>
        )}
      </form>

      {canManage && <SecurityCard workspace={s.name} />}

      <section className="card settings-card" style={{ marginTop: 16 }}>
        <h2>Your notifications</h2>
        <label className="sw" style={{ marginTop: 16 }}>
          <input
            type="checkbox"
            checked={s.notifySubmissions}
            disabled={notify.isPending}
            onChange={(e) => notify.mutate(e.target.checked)}
          />
          Email me when a candidate submits
        </label>
        <FormError message={notify.error?.message} />
      </section>

      {isOwner && <DeleteWorkspace name={s.name} />}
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
    <details className="card settings-card danger-zone fold" style={{ marginTop: 16 }}>
      <summary>
        <Icon name="chevron_down" className="fold-chev" />
        <span className="fold-t">
          <h2>Danger area</h2>
          <span className="muted small">Delete the organization</span>
        </span>
        <Icon name="warning" className="fold-ic danger" />
      </summary>
      <h3>Delete organization</h3>
      <form onSubmit={submit}>
        <p className="muted small">Deletes all projects, candidates, results and members of {name}. This can't be undone.</p>
        <label className="tf">
          <span>{`Type ${name} to confirm`}</span>
          <input value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
        </label>
        <label className="tf">
          <span>Your password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <FormError message={remove.error?.message} />
        <div className="row end">
          <button type="submit" className="btn filled danger" disabled={typed !== name || !password || remove.isPending}>
            <Icon name="delete_forever" />
            Delete organization
          </button>
        </div>
      </form>
    </details>
  );
}
