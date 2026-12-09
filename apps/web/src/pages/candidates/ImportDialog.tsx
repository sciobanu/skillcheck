import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { importCandidates, type ImportResult, type ImportRow } from "../../api";
import { Dialog } from "../../ui/Dialog";
import { FormError } from "../AuthCard";
import { csvRows } from "./csv";

const readText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Reads a CSV file, previews it, imports it and shows each row's result. Mounted only while open. */
export function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [result, setResult] = useState<ImportResult>();
  const [error, setError] = useState<string>();

  const send = useMutation({
    mutationFn: () => importCandidates(rows),
    onSuccess: (r) => {
      setError(undefined);
      setResult(r);
      onImported();
    },
    onError: (e) => setError(e.message),
  });

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setResult(undefined);
    let parsed: ReturnType<typeof csvRows>;
    try {
      parsed = csvRows(await readText(file));
    } catch {
      setRows([]);
      return setError("This file could not be read.");
    }
    if ("error" in parsed) {
      setRows([]);
      return setError(parsed.error);
    }
    setError(undefined);
    setRows(parsed.rows);
  };

  const byLine = new Map(result?.rows.map((r) => [r.line, r]));
  const count = (status: string) => result?.rows.filter((r) => r.status === status).length ?? 0;
  const invited = result?.rows.reduce((n, r) => n + r.invited, 0) ?? 0;

  return (
    <Dialog open title="Import candidates" onClose={onClose}>
      <input
        type="file"
        accept=".csv,text/csv"
        aria-label="CSV file"
        disabled={send.isPending}
        onChange={(e) => {
          const input = e.target;
          const file = input.files?.[0];
          input.value = ""; // so picking the same file again fires onChange
          void pick(file);
        }}
      />
      <p className="hint">
        A header row with name and email, and optionally projects (names separated by |) and extra time (25, 50 or 100).
      </p>
      <FormError message={error} />
      {result && (
        <p role="status" className="notice">
          {count("created")} created, {count("existing")} already existed, {count("error")} skipped. {plural(invited, "invitation")} sent.
        </p>
      )}
      {rows.length > 0 && (
        <div className="tablewrap" style={{ maxHeight: "50vh", overflow: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Row</th>
                <th>Name</th>
                <th>Email</th>
                <th>Projects</th>
                <th>Extra time</th>
                {result && <th>Result</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const out = byLine.get(r.line);
                return (
                  <tr key={r.line}>
                    <td>{r.line}</td>
                    <td>{r.name || "—"}</td>
                    <td>{r.email || "—"}</td>
                    <td>{r.projects.join(", ") || "—"}</td>
                    <td>{r.extraTime || "—"}</td>
                    {result && (
                      <td>
                        {out && (
                          <span className="chips">
                            {out.status !== "error" && <span className="chip ok s">{out.status}</span>}
                            {out.errors.map((m) => (
                              <span key={m} className="chip fail s">{m}</span>
                            ))}
                            {out.warnings.map((m) => (
                              <span key={m} className="chip warn s">{m}</span>
                            ))}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="dlg-act">
        <button className="btn text" type="button" onClick={onClose}>{result ? "Close" : "Cancel"}</button>
        {rows.length > 0 && !result && (
          <button className="btn filled" type="button" disabled={send.isPending} onClick={() => send.mutate()}>
            Import {plural(rows.length, "candidate")}
          </button>
        )}
      </div>
    </Dialog>
  );
}
