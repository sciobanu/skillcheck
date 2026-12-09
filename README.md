# SkillCheck

SkillCheck is a single-page prototype for timed, auto-scored candidate assessments in a Material Design style. Admins create projects, upload a question file, assign candidates and review the results. Candidates sign in and take a timed quiz with a visible countdown.

Everything runs in the browser. There is no server, and all data is kept in the browser's local storage.

> **Prototype only.** Do not use it with real candidates. See [Limitations](#limitations).

## Features

**Admins**
- Projects, each with one assessment uploaded as a JSON file, its candidates and their evaluations.
- An evaluations list with score, provisional result, decision, time spent and activity, plus search, filters and sorting.
- Side-by-side comparison of 2-3 candidates, and a blind-review mode that hides names.
- An evaluation detail page with threshold checks, time per section, the full answers, when each question was first answered and how often it was changed, and the activity log (left the page, copy, paste).
- An Advance / Hold / Reject decision with notes.
- Downloads: evaluation report as PDF, evaluations list as CSV, assessment as JSON.
- Question statistics: % correct, how often each option was picked, and flags for broken, too-hard or too-easy questions.
- Edit a single question in the app.
- Preview the quiz as a candidate. Nothing is saved.
- Users: create accounts, import candidates from CSV, give extra time (+25 %, +50 %, +100 %).
- Settings: organisation name, brand colour (the whole palette is derived from it, light and dark), logo and privacy notice.
- Duplicate and archive projects.

**Candidates**
- Branded home page, welcome message per project, untimed practice question, privacy consent.
- Total and per-section countdowns. A section moves on by itself when its time ends, and the quiz is submitted automatically when the total time ends, even if the page was closed.
- Question navigator, flags to come back to a question, warnings at 5 and 1 minute left, keys 1-9 to choose an option, larger-text toggle.

## Run it

Requirements: a modern browser and an internet connection (Google Fonts and the jsPDF library load from CDNs).

```bash
git clone https://github.com/sciobanu/skillcheck.git
cd skillcheck
python3 -m http.server 8000
```

Open http://localhost:8000.

Serving the folder over HTTP matters: opened directly from disk (`file://`), the browser blocks loading the PDF fonts, and PDF reports fall back to a basic font that can't print letters such as ș or ț.

## Run locally

Requirements: Node 22, pnpm (run `corepack enable` once; the version is pinned in `package.json`) and Docker.

```bash
cp .env.example .env     # then set SESSION_SECRET in .env (see below)
docker compose up -d
pnpm install
pnpm --filter @skillcheck/api db:setup
pnpm --filter @skillcheck/api dev    # API on http://localhost:3000
pnpm --filter @skillcheck/web dev    # in a second terminal
```

Set `SESSION_SECRET` in `.env` to a random string of 32 or more characters, for example the output of `openssl rand -base64 48`. The API refuses to start with the placeholder value from `.env.example`.

Open http://localhost:5173 and sign up. Mailpit catches outgoing mail (verification and invitation links) at http://localhost:8025. The API health check is `curl localhost:3000/api/health`.

`pnpm test` runs all packages; the API tests start Postgres in Docker, so Docker must be running. Docker Desktop users may need to point to its socket first, for example `export DOCKER_HOST=unix://$HOME/.docker/desktop/docker.sock`.

## Demo accounts

| Username | Password | Role |
|---|---|---|
| `admin` | `admin123` | Admin |
| `maria.lopez` | `demo123` | Candidate, two assessments not started, +25 % extra time |
| `james.carter` | `demo123` | Candidate, already submitted |
| `priya.nair` | `demo123` | Candidate, already submitted, marked "Advance" |

**Reset demo data** on the sign-in page or under Settings deletes everything in this browser and restores these accounts.

Sign-in is kept per browser tab, while the data is shared between tabs. Sign in as `admin` in one tab and as a candidate in another to see results arrive.

## How to test it

### Admin
1. Sign in as `admin`.
2. **Settings**: choose a brand colour, upload a logo, change the organisation name, then save.
3. **Projects › Customer support associate**:
   - **Evaluations**: search, filter, sort by column, switch on Blind review, tick 2-3 candidates and press **Compare**.
   - Open a candidate: record a decision with a note, then press **Download PDF**. Back on the list, press **Download CSV**.
   - **Question statistics**: % correct and flags per question.
   - **Assessment**: expand the questions, press **Edit** on one, press **Download JSON**.
4. Press **Preview as candidate** and go through the quiz. **Skip to next section** speeds it up.
5. **Users**: create a user, or press **Import CSV** (see [Importing candidates](#importing-candidates)).
6. **New project**: upload a question file, for example [`examples/backend-developer-screening.json`](examples/backend-developer-screening.json), then assign candidates on the **Candidates** tab.

### Candidate
1. Sign in as `maria.lopez` and start **Customer support associate**.
2. Answer the practice question, tick the privacy notice and press **Begin assessment**.
3. Use the numbered buttons and flags, and press 1-9 inside a question to choose an option.
4. Switch to another browser tab and come back. Admins see it under **Activity**.
5. Press **Next section** and **Submit**, or let the timers run out to see the automatic move to the next section and the automatic submission.
6. **Backend developer** shows code blocks, a random draw of questions from a pool, and shuffled options.

## Question files

An assessment is one JSON object:

```json
{
  "title": "Backend Developer - Screening",
  "totalTimeMinutes": 8,
  "shuffleOptions": true,
  "candidateFields": [{"title": "Candidate name", "type": "TEXT", "required": true}],
  "sections": [
    {
      "id": "A", "title": "Code reading", "timeLimitMinutes": 3, "pickQuestions": 1,
      "questions": [
        {"id": "A1", "title": "What is the value of y?", "code": "const xs = [3, 1, 2];\nconst y = [...xs].sort()[2] - xs[0];",
         "type": "RADIO", "options": ["0", "1", "2", "-1"], "correctAnswers": ["0"], "points": 2}
      ]
    }
  ],
  "hrOnly": {"provisionalMinimumTotal": 2, "limitations": "Pilot before use."}
}
```

The main points of the format:
- `type` is `RADIO` (one correct answer) or `CHECKBOX` (select all that apply). A question scores only when the selection matches `correctAnswers` exactly. There is no partial credit.
- `code` (optional) is shown in a monospace block that keeps indentation.
- `pickQuestions` (optional, per section) gives each candidate that many questions drawn at random. All questions in that section must have the same points.
- `shuffleQuestions` and `shuffleOptions` (optional) shuffle the order for each candidate.
- `hrOnly` holds thresholds that only admins see: minimum total, minimum per section, questions that must be correct, and an early-versus-late concentration check.

The complete specification is in [`assessment-generator-prompt.md`](assessment-generator-prompt.md). A full example is in [`examples/`](examples/).

## Generating a question file with an LLM

[`assessment-generator-prompt.md`](assessment-generator-prompt.md) is a prompt for an LLM chat assistant. Paste it as the first message, or as the system prompt. The assistant then:

1. **Interviews** you, one question at a time: the role, the skills to test, time, difficulty, question format and scoring rules. It ends with a blueprint for you to approve.
2. **Builds** the JSON in the strict format.
3. **Reviews** every question with you, one by one. Reply `approve`, `reveal` (show the correct answer), `alternatives`, `change: <instructions>` or `remove`.
4. **Verifies** the file, using the Python checker included in the prompt, until it reports `COMPATIBLE`.

You can also run the checker yourself. Copy the Python block from the prompt's "Phase 4" into `check.py` and run:

```bash
python3 check.py my_assessment.json
```

## Importing candidates

**Users › Import CSV** accepts a comma- or semicolon-separated file with a header row:

```csv
name;username;password;projects;extra time
Alex Morgan;;;Backend developer;25
Sam Rivera;sam.rivera;;Customer support associate|Backend developer;
```

- Only `name` is required. Missing usernames and passwords are generated.
- `projects` lists project names separated by `|`.
- `extra time` is 25, 50 or 100.
- You see a preview before anything is created. Afterwards you get the sign-in details to copy or download.

## Limitations

This is a prototype, not a product:
- **No server.** Data lives in one browser's local storage. Candidates on another computer can't see projects created on yours, and clearing the browser data deletes everything.
- **No real security.** Passwords are stored in plain text, and correct answers are in the page, so a technical candidate could read them.
- The activity log records leaving the page, copying and pasting. It can't prove or prevent cheating, and leaving the page can have innocent reasons.
- The thresholds are provisional. Pilot an assessment before using its results in hiring decisions.

## Project layout

| Path | What it is |
|---|---|
| `index.html` | The whole app: HTML, CSS and JavaScript |
| `LICENSE` | MIT license for the code and documents |
| `fonts/` | Noto Sans subsets used for PDF reports, with their license (`OFL.txt`) |
| `assessment-generator-prompt.md` | LLM prompt and checker for creating question files |
| `examples/` | A valid sample question file |

## Third-party components

- [Noto Sans and Noto Sans Mono](https://fonts.google.com/noto) by Google, SIL Open Font License 1.1 (`fonts/OFL.txt`). Included as subsets.
- [jsPDF](https://github.com/parallax/jsPDF) 2.5.1 (MIT), loaded from cdnjs when a PDF is first created.
- [Roboto, Roboto Mono and Material Symbols](https://fonts.google.com) from Google Fonts (SIL OFL 1.1 and Apache 2.0), loaded from Google's CDN.

## License

SkillCheck is released under the [MIT License](LICENSE). The fonts in `fonts/` keep their own license, the SIL Open Font License 1.1 (`fonts/OFL.txt`).
