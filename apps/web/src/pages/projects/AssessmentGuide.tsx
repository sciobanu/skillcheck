import { useState } from "react";
import type { ProjectDetail } from "../../api";
import { Icon } from "../../ui/Icon";
import { uploadedLine } from "./AssessmentView";

const FILENAME = "vettora-assessment-prompt.md";
const LOAD_FAILED = "The prompt could not be loaded. Try again.";
const AIS = ["ChatGPT", "Claude", "Gemini"];

// The prompt is about 45 KB, so it is its own chunk, fetched when the guide is first opened.
let prompt: Promise<string> | undefined;
const loadPrompt = (): Promise<string> => {
  prompt ??= import("../../../../../assessment-generator-prompt.md?raw").then(
    (m) => m.default,
    (e: unknown) => {
      prompt = undefined;
      throw e;
    },
  );
  return prompt;
};

const sizeLabel = (text: string) => `${text.split("\n").length} lines · ${(new Blob([text]).size / 1024).toFixed(0)} KB`;

/**
 * How to make an assessment file with an AI chat: download the prompt, drop it into the chat, upload the file it
 * makes in the box below. Step 3 shows the file uploaded so far, with who uploaded it and when.
 */
export function AssessmentGuide({ project }: { project: Pick<ProjectDetail, "fileName" | "uploadedAt" | "uploadedBy"> }) {
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [text, setText] = useState<string>();
  const [error, setError] = useState<string>();

  const toggle = () => {
    setOpen(!open);
    if (!open && text === undefined) loadPrompt().then(setText, () => setError(LOAD_FAILED));
  };
  const download = async () => {
    setError(undefined);
    try {
      const url = URL.createObjectURL(new Blob([await loadPrompt()], { type: "text/markdown" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = FILENAME;
      document.body.append(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError(LOAD_FAILED);
    }
  };
  const toUpload = () => {
    const zone = document.getElementById("upload-assessment");
    zone?.scrollIntoView?.({ block: "center", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    zone?.querySelector("button")?.focus({ preventScroll: true });
  };

  return (
    <section className="card" style={{ padding: 0 }}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="aiguide"
        onClick={toggle}
        style={{ width: "100%", display: "flex", alignItems: "center", gap: 14, padding: "16px 20px", border: 0, background: "none", textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit" }}
      >
        <span style={{ width: 40, height: 40, borderRadius: 12, background: "linear-gradient(135deg, #7a35f0, #087cfa)", color: "#fff", display: "grid", placeItems: "center", flex: "none" }}>
          <Icon name="auto_awesome" size={20} />
        </span>
        <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
          <b style={{ fontWeight: 500, fontSize: 16 }}>Create your assessment with AI</b>
          <span className="muted small">Three steps, about 10 minutes. Vettora checks the file when you upload it.</span>
        </span>
        <span style={{ width: 40, height: 40, display: "grid", placeItems: "center", color: "var(--ink2)", flex: "none", transition: "transform .15s", transform: open ? "rotate(180deg)" : "none" }}>
          <Icon name="chevron_down" />
        </span>
      </button>
      {open && (
        <div id="aiguide" style={{ padding: "4px 20px 20px", borderTop: "1px solid var(--sch)" }}>
          <ol className="ag-steps">
            <li className="ag-step">
              <span className="ag-n">1</span>
              <b>Download the prompt</b>
              <span className="t">It tells the AI how to write a Vettora test.</span>
              <div className="ag-file">
                <span className="ic-box"><Icon name="picture_as_pdf" size={18} /></span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{FILENAME}</b>
                  <span className="muted small">{text !== undefined ? sizeLabel(text) : "Assessment generator prompt"}</span>
                </span>
              </div>
              <div className="ag-acts">
                <button type="button" className="btn filled" onClick={() => void download()}>
                  <Icon name="download" />Download
                </button>
                <button type="button" className="btn outlined" aria-expanded={viewing} aria-controls="aiprompt" onClick={() => setViewing(!viewing)}>
                  <Icon name="visibility" />{viewing ? "Hide" : "View"}
                </button>
              </div>
            </li>
            <li className="ag-step">
              <span className="ag-n">2</span>
              <b>Drop it into your AI chat</b>
              <span className="t">Attach the file to a new chat in your favourite AI and answer its questions: the role, the skills, the time.</span>
              <ul className="ag-ais" aria-label="For example">
                {AIS.map((ai) => (
                  <li key={ai}>{ai}</li>
                ))}
              </ul>
              <p className="ag-tip" style={{ margin: 0 }}>
                <Icon name="lightbulb" size={18} />
                <span><b style={{ fontWeight: 500 }}>Tip:</b> ChatGPT handles charts and drawings best in the chat.</span>
              </p>
            </li>
            <li className="ag-step">
              <span className="ag-n">3</span>
              <b>Upload the file it makes</b>
              <span className="t">Download the file the AI gives you and drop it in the box below.</span>
              {project.fileName && project.uploadedAt !== null && (
                <div className="ag-file">
                  <span className="ic-box"><Icon name="file_check" size={18} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <b>{project.fileName}</b>
                    <span className="muted small">{uploadedLine(project)}</span>
                  </span>
                </div>
              )}
              <button type="button" className="ag-down" onClick={toUpload}>
                <Icon name="arrow_downward" size={16} />Upload below
              </button>
            </li>
          </ol>

          {viewing && (
            <pre id="aiprompt" tabIndex={0} style={{ margin: "16px 0 0", height: 260, overflow: "auto", padding: "18px 20px", borderRadius: 12, font: "13px/1.6 'Roboto Mono', ui-monospace, monospace", background: "#121a33", color: "#dfe5ff", whiteSpace: "pre-wrap" }}>
              {text ?? "Loading…"}
            </pre>
          )}
          {error && <p className="ferr" role="alert" style={{ marginTop: 12 }}>{error}</p>}
          <p className="muted small" style={{ margin: "12px 0 0", lineHeight: 1.5 }}>Review every question before you use the test for hiring.</p>
        </div>
      )}
    </section>
  );
}
