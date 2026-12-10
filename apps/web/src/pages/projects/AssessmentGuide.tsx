import { useState } from "react";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { writeClipboardText } from "../../ui/clipboard";

const FILENAME = "vettora-assessment-prompt.md";
const LOAD_FAILED = "The prompt could not be loaded. Try again.";

const STEPS = [
  { title: "Get the prompt", text: "Download it, or copy it to the clipboard." },
  { title: "Paste it in an AI chat", text: "As the first message, or as the system prompt." },
  { title: "Answer its questions", text: "One at a time: the role, skills, time and scoring. Then review each question." },
  { title: "Upload the file", text: "Save the JSON it gives you and drop it in the box below." },
];

// The prompt is about 37 KB, so it is its own chunk, fetched when the guide is first opened.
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

/**
 * AI chats the prompt can run in. Tested 2026-12-10: ChatGPT's `?q=` carries the whole prompt (about 57 KB as a URL) and
 * sends it; Claude's `?q=` carries it and only fills the message box; Gemini has no such parameter and refuses a URL that
 * long, so for Gemini Run explains how to upload the prompt as a file instead.
 */
const CHATS = [
  { id: "chatgpt", name: "ChatGPT", dot: "#10a37f", url: (t: string) => `https://chatgpt.com/?q=${encodeURIComponent(t)}`, done: "ChatGPT opened in a new tab with the prompt." },
  { id: "claude", name: "Claude", dot: "#d97757", url: (t: string) => `https://claude.ai/new?q=${encodeURIComponent(t)}`, done: "Claude opened in a new tab with the prompt filled in. Press send to start." },
  { id: "gemini", name: "Gemini", dot: "#4f7df3", url: null, done: "" },
] as const;
type Chat = (typeof CHATS)[number];

const GEMINI_URL = "https://gemini.google.com/app";

const sizeLabel = (text: string) => `${text.split("\n").length} lines · ${(new Blob([text]).size / 1024).toFixed(0)} KB`;

/** How to make an assessment file with an AI chat assistant: the steps and the prompt to view, copy or download. */
export function AssessmentGuide() {
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [text, setText] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [chat, setChat] = useState<Chat>(CHATS[0]);
  const [error, setError] = useState<string>();
  const [gemini, setGemini] = useState(false);

  const toggle = () => {
    setOpen(!open);
    if (!open && text === undefined) loadPrompt().then(setText, () => setError(LOAD_FAILED));
  };
  const copy = () => {
    setError(undefined);
    // Started inside the click: Safari allows the clipboard write only in the user's gesture.
    writeClipboardText(loadPrompt).then(
      () => setNotice("Prompt copied. Paste it as the first message in your AI chat."),
      (e: Error) => {
        setNotice(undefined);
        setError(e.message);
      },
    );
  };
  // The tab opens inside the click, so pop-up blockers allow it. The prompt is copied too, in case the chat drops it.
  const run = () => {
    if (text === undefined) return;
    setError(undefined);
    setNotice(undefined);
    if (chat.url === null) return setGemini(true);
    window.open(chat.url(text), "_blank", "noopener");
    const done = chat.done;
    writeClipboardText(() => Promise.resolve(text)).then(
      () => setNotice(done),
      () => setNotice(done),
    );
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
          <b style={{ fontWeight: 500, fontSize: 16 }}>How to create an assessment with an AI assistant</b>
          <span className="muted small">Use our prompt in any AI chat to get a ready-to-upload question file.</span>
        </span>
        <span style={{ width: 40, height: 40, display: "grid", placeItems: "center", color: "var(--ink2)", flex: "none", transition: "transform .15s", transform: open ? "rotate(180deg)" : "none" }}>
          <Icon name="chevron_down" />
        </span>
      </button>
      {open && (
        <div id="aiguide" style={{ padding: "4px 20px 20px", borderTop: "1px solid var(--sch)" }}>
          <ol style={{ listStyle: "none", margin: "16px 0 20px", padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
            {STEPS.map((s, i) => (
              <li key={s.title} style={{ display: "flex", gap: 12, padding: 14, borderRadius: 12, background: "var(--sc)" }}>
                <span style={{ width: 28, height: 28, borderRadius: 14, background: "var(--inv)", color: "var(--oninv)", display: "grid", placeItems: "center", fontSize: 13, fontWeight: 500, flex: "none" }}>{i + 1}</span>
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <b style={{ fontWeight: 500, fontSize: 14 }}>{s.title}</b>
                  <span className="muted small" style={{ lineHeight: 1.45 }}>{s.text}</span>
                </span>
              </li>
            ))}
          </ol>

          <div className="aic">
            <span style={{ display: "flex", flexDirection: "column", gap: 2, flex: "1 1 220px" }}>
              <b style={{ fontWeight: 500, fontSize: 15 }}>Run it in your AI chat</b>
              <span className="muted small">Opens a new chat in a new tab, with your own account there. The prompt is also copied to the clipboard.</span>
            </span>
            <div role="radiogroup" aria-label="AI chat" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {CHATS.map((c) => (
                <label key={c.id} className="aic-chip">
                  <input type="radio" name="aichat" checked={chat.id === c.id} onChange={() => setChat(c)} />
                  <span className="aic-dot" style={{ background: c.dot }} aria-hidden="true" />
                  {c.name}
                </label>
              ))}
            </div>
            <button type="button" className="btn filled" disabled={text === undefined} onClick={run}>
              <Icon name="play_arrow" />Run in {chat.name}
            </button>
          </div>

          <div style={{ border: "1px solid var(--olv)", borderRadius: 12, overflow: "hidden" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, padding: "12px 14px", background: "var(--sf)" }}>
              <span style={{ width: 36, height: 36, borderRadius: 8, background: "var(--prc)", color: "var(--onprc)", display: "grid", placeItems: "center", flex: "none" }}>
                <Icon name="picture_as_pdf" />
              </span>
              <span style={{ flex: 1, minWidth: 180, display: "flex", flexDirection: "column" }}>
                <b style={{ fontWeight: 500, fontFamily: "'Roboto Mono', ui-monospace, monospace", fontSize: 14 }}>{FILENAME}</b>
                <span className="muted small">Assessment generator prompt{text !== undefined && ` · ${sizeLabel(text)}`}</span>
              </span>
              <button type="button" className="btn outlined" aria-expanded={viewing} onClick={() => setViewing(!viewing)}>
                <Icon name="visibility" />{viewing ? "Hide" : "View"}
              </button>
              <button type="button" className="btn outlined" onClick={copy}>
                <Icon name="content_copy" />Copy
              </button>
              <button type="button" className="btn filled" onClick={() => void download()}>
                <Icon name="download" />Download
              </button>
            </div>
            {viewing && (
              <pre tabIndex={0} style={{ margin: 0, height: 260, overflow: "auto", padding: "18px 20px", font: "13px/1.6 'Roboto Mono', ui-monospace, monospace", background: "#121a33", color: "#dfe5ff", whiteSpace: "pre-wrap" }}>
                {text ?? "Loading…"}
              </pre>
            )}
          </div>

          {notice && (
            <p role="status" style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: "12px 0 0", padding: "8px 12px", borderRadius: 10, background: "var(--inv)", color: "var(--oninv)", fontSize: 13 }}>
              <Icon name="check" size={16} />{notice}
            </p>
          )}
          {error && <p className="ferr" role="alert" style={{ marginTop: 12 }}>{error}</p>}
          <p className="muted small" style={{ margin: "12px 0 0", lineHeight: 1.5 }}>
            If the assistant can run code, it checks the file with the checker included in the prompt. Vettora checks it again when you upload it. Review the questions before you use them for hiring.
          </p>
        </div>
      )}
      {gemini && (
        <Dialog open title="Use the prompt in Gemini" onClose={() => setGemini(false)}>
          <p className="muted">Gemini doesn't accept a prompt this long in a link. Download the prompt as a file, then upload it in Gemini:</p>
          <ol className="muted" style={{ margin: "0 0 8px", paddingLeft: 20, lineHeight: 1.7 }}>
            <li>Download the prompt.</li>
            <li>Open Gemini and attach the file with the + button.</li>
            <li>Send it, and answer Gemini's questions.</li>
          </ol>
          <div className="dlg-act">
            <button type="button" className="btn text" onClick={() => setGemini(false)}>Close</button>
            <a className="btn outlined" href={GEMINI_URL} target="_blank" rel="noopener noreferrer">
              <Icon name="external" />Open Gemini
            </a>
            <button type="button" className="btn filled" onClick={() => void download()}>
              <Icon name="download" />Download prompt
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
