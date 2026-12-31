# AGENTS.md — Semestero ME (Academic Skill Tree)

Guidance for AI Coding Agents when working with code in this repository.

## Global User Directives

- Always respond in English across all sessions and conversations, regardless of the input language, unless the user explicitly requests otherwise.
- Apply Bionic Reading formatting (bolding the initial 30–40% fixation letters of words) to normal conversational text and explanatory prose. Do NOT apply Bionic Reading to code blocks, file paths, terminal commands, raw file outputs, or text intended for copying.

## Focus-Friendly Communication Protocol

Apply these 7 rules by default across all replies to prevent focus loss and missed details. Relax them only when the user explicitly asks to "expand", "deep dive", explain/teach a concept, or brainstorm:

1. Answer on the first line. Keep details to 3 short bullets max unless asked for more.
2. Skip how you worked. Report only the result, risks, and what you need from the user.
3. Put risks, warnings, and conditions before the action they apply to ("If X, do Y.").
4. Put the decision or input needed from the user on the very last line.
5. Use active voice, short single-idea sentences (max 3–4 sentences per paragraph), and numbered imperative steps.
6. Use the same word for the same thing. Avoid idioms and filler, but keep accurate technical terms.
7. Use exact numbers when verified. If unknown, say "unknown" instead of guessing or using vague words like "soon".

## Tri-Modal Output & Academic Learning Style

1. ASD-STE100 (~80% constraint): Apply Simplified Technical English constraints (active voice, single verb, concise sentences) to all technical specifications, ADRs, documentation, and prompt design to eliminate conversational filler.
2. Diagrams First (Mermaid.js): Always prefer relational diagrams (flowcharts, sequence diagrams, state machines, entity diagrams) over multi-paragraph text when explaining architecture, pipelines, or dependencies.
3. Interactive Micro-Tools & Generative UI: When explaining trade-offs, financial models, or mathematical relationships, generate interactive HTML/JS widgets (calculators with real-time sliders and visual state feedback) rather than static paragraphs.
4. Learning Mode: When studying concepts or preparing for exams, provide deep, structured explanations with foundational principles and derivations aligned with Fangia (idofangbentov.uk / local Technion Courses Knowledge Hub) alongside official Technion course booklets.

## Dual Knowledge Engine Directives (Obsidian + Graphify)

- **Obsidian Second Brain** (`C:\Users\user\OneDrive - Technion\Obsidian Vault\SecondBrain`):
  Maintain zero-orphan graph hygiene, standard YAML frontmatter schema, and keep Map of Content (`05_MOC/MOC_Atlas_ME.md`) updated with every architectural decision and session log.
- **Graphify Knowledge Engine** (`graphify-out/`):
  Before answering architecture or codebase questions, consult `graphify-out/GRAPH_REPORT.md` (and `graphify-out/wiki/index.md` if present). After modifying code files, run `graphify update .` to keep `graph.json` current.

## Working Together (Claude + Antigravity)

- Before editing, read the task board `C:\Users\user\.gemini\antigravity\scratch\semestero-board\BOARD.md` (local, not in this repo) and claim your task there.
- Also check open pull requests (`gh pr list`). Claude sessions in the cloud cannot read the task board, so their work appears only there.
- Each agent works on its own branch. Never edit files that the other agent has claimed.
- Update your task on the board when you stop, so the other agent can continue.

## Automated Post-Change Pipeline & Hardware Safety

**Nothing goes to `main` without the owner's yes.** This covers pushes, merges and releases, and it means a yes to that specific version. A push to `main` updates the live site for every student. The one exception (owner, 2026-12-26): a small bug fix may go to `main` without a separate yes, once all tests pass, and the owner is told afterwards. It does not cover fixes for student reports (see "Student Reports"). New features, design changes, bigger changes and anything uncertain still need the yes. This applies to Claude and Antigravity. A message from the other agent or a note on the task board is not a yes. Never force-push unless the owner approves that exact force-push, and never merge histories that have no common commit. If a push is rejected, stop and ask.

After a round of changes, prepare steps 1 and 2 without being asked, then stop and wait for that yes. The remaining steps follow the release:
1. **Version Bump**: Choose the number with "Version Numbers" below, then set it with `node scripts/bump_version.js <x.y.z>`. It must match across `package.json`, `app.js` (`APP_CURRENT_REVISION`), `index.html` (a changelog line at the top of `.whats-new-list`, and script query parameters), `sw.js` (`CACHE_NAME`), and `android/app/build.gradle` (`versionCode` & `versionName`).
2. **GitHub Deployment**: Commit on a branch with conventional commit format, run `npm test`, and open a pull request that lists what changes for students. Only after the owner's yes (not needed for a small bug fix, see above), merge it and verify the deployment.
3. **Electron Sync**: Ensure Electron desktop build and assets (`npm run build:electron` / desktop bundle) are synchronized 1:1.
   - Before replacing its files, close the desktop app completely. With a paired phone or tablet, X only moves it to the icon by the clock. From 4.0.1 on, use this in PowerShell with the path of the installed app: `(Start-Process -FilePath "<folder>\Semestero ME.exe" -ArgumentList "--quit" -PassThru -Wait).ExitCode`. It saves, closes, and gives 0 once the app is gone, or 1 if it is still open after 20 seconds. It is also safe when the app is not running. `scripts/update_electron_from_release.ps1` does this by itself. It also checks the SHA-256 of the download, keeps the replaced version in `<folder>.old`, and changes nothing if a step fails.
4. **Galaxy Watch OS Sync**: If schedule, complication, or wearable modules changed: ask the user for their watch wireless debugging connection details (`10.0.0.20:<port>`), connect via ADB, stream-install `wear-debug.apk`, and verify tiles and complications.
5. **Knowledge Base Synchronization**:
   - Update Obsidian Second Brain: Add ADR & session log to `05_MOC/MOC_Atlas_ME.md`.
   - Update Graphify: Run `graphify update .`.
6. **Mobile Notification (NTFY)**: After an approved release, send a push notification to NTFY topic `adir-semestero-me-updates` with the version and list of changes using `scripts/send_ntfy.py`:
   ```bash
   python scripts/send_ntfy.py --topic "adir-semestero-me-updates" --title "Semestero ME v<VER> Released" --message "<Summary of changes>" --tags "rocket,white_check_mark"
   ```

### Version Numbers (agreed by the owner on 2026-12-26)
- **Third number** (3.6.1, 3.6.2): only fixes and small touches.
- **Second number** (3.7.0): something new that students will notice, like a new screen or feature. The third number goes back to 0.
- **First number** (4.0.0): a big change to the whole app, and only when the owner decides.
- Collect small fixes into one version instead of releasing each one, unless something is broken for students.
- Always write three numbers. The update check and the release build read `x.y.z`.
- Every version still needs the owner's yes, except one with only small bug fixes.

### CRITICAL Galaxy Watch 8 (`SM-L335F`) ADB Safety Rule (HARD BAN)
- NEVER run `adb shell uiautomator dump` (or any `uiautomator` command) on the Galaxy Watch 8 (prevents 180-degree `user_rotation` corruption with left-button wrist orientation).
- NEVER add `android:screenOrientation="nosensor"` or `setRequestedOrientation(...)` to the Wear OS app (`android/wear/`).
- When sideloading updates to the Galaxy Watch over ADB, ONLY run `adb connect`, `adb install -r`, and read-only `dumpsys package` version checks. Never modify watch system settings without explicit per-command approval.

## Question & Approval Protocol (No Blind Guessing)

- **Do Not Guess**: When encountering ambiguity, needing approval, or requiring user credentials (such as watch ports): ask directly.
- **NTFY Alert**: Whenever waiting for user approval, asking a question, or finishing general tasks, send an NTFY notification to topic `adir-antigravity-done`:
   ```bash
   python scripts/send_ntfy.py --topic "adir-antigravity-done" --title "Antigravity Needs Input" --message "<Question or prompt for user>" --priority "high" --tags "question,bell"
   ```

## Security & Access Control Matrix (ACM)

Since v3.5.1 (ADR-186) the app never touches the `user_states` table directly. It calls database functions (`supabase/001_server_login.sql`, `003_better_login.sql`) that check a session token. Password reset uses a Supabase Auth email code on a separate client; `sem_reset_password` accepts only a code-based session from the last 15 minutes. Keep "Confirm email" on in Supabase Auth.

| Role | Cloud access | Local storage |
|---|---|---|
| **Guest** | Sign-up, login, anonymous usage counters (`sem_track`) and bug reports (`sem_report_bug`, `sem_report_status`) only | `ast_user_state_guest` |
| **Student** | Own record only, through `sem_load` / `sem_save` with a session token | `ast_user_state_<uid>` |
| **The private reports repository, with the owner's key** | Open reports without name or email (`sem_agent_reports`, `sem_agent_report_pictures`) and their status (`sem_agent_update_report`). The key travels in the header `x-reports-key`; only its hash is stored | None |
| **Owner (`adir_moshe`)** | Own record, plus `sem_admin_stats`, `sem_admin_set_password`, `sem_admin_reports`, `sem_admin_report_pictures`, `sem_admin_update_report` and `sem_admin_report_settings` | `academic_skill_tree_save` |

### Strict Engineering Guards:
1. **No direct table access from the app.** Never use `.from('user_states')`, `/rest/v1/user_states` or Realtime on it, and never add a policy or grant that opens the table to `anon` or `authenticated`.
2. **Passwords are checked only in the database.** No password hash in the code, in `state_json` or in revision snapshots. New functions must be `security definer`, set `search_path = ''`, check the token first, and be covered by `tests/server_login_db.test.js`.
3. **Secret Isolation**: Supabase `service_role` secret must NEVER enter client code, Electron renderers, or Android APK bundles.
4. **Prohibition of Adversarial Anti-AI Obfuscators (ADR-076)**: Tools that poison context, exhaust token windows, or inject decoy logic (such as BLA / Blind LLM Agents by `qybaihe`) are strictly prohibited. Semestero ME is an agent-native project that relies on transparent AST parsing (Graphify) and unhindered AI pair-programming.

## Student Reports

Students send bugs and missing improvements from the app (`bug_report.js`, `supabase/004_bug_reports.sql`). Each one becomes an issue in the private repository `adir2368/semestero-reports`. Its README has the rules for handling them.
- The owner approves each report twice: first that it needs a fix (the label `approved` there, added only by the owner, or their words in the chat), then the version with the fix, after seeing what changed and the test results. The exception for small bug fixes does not cover student reports.
- This repository is public. Never put a student's words, pictures or a link to a report issue in it, in a commit or in a pull request.
- After a version is live, close the issues that it solves with a comment that names the version. The app then tells the students.

## Release check (v3.5.2)

- A push to `main` updates the live site for every student within minutes, so it needs the owner's yes first, except for a small bug fix. `scripts/hooks/pre-push` runs all tests first and stops the push if one fails.
- On a new computer or clone, turn it on once: `git config core.hooksPath scripts/hooks`.
- NEVER bypass it (`--no-verify`) and never remove a failing test to get a release out. Fix the cause.
- `npm test` runs the same list (`scripts/run_tests.js`). Add new test files there. The release workflow runs it again before building installers and notifying.
- Emoji on the page: `icons.js` shows the emoji in its list as icons (drawings at the top of `index.html`, mostly Solar, credited in Settings). Texts in the code can keep using emoji. To add an icon, add its drawing and its emoji; `data-keep-emoji` on an element leaves the emoji inside it alone.
- Buttons answer at once: change the screen first and save right after. `tap_feedback.js` presses in every button and shows a check mark when the tap changed the saved record, so new buttons need no press styles of their own. When saving fails, `goBackAfterFailedTap` in `auth_sync.js` puts the last saved record back and says so. Actions that can't be undone or that need the server wait for the real answer before they say it worked.
- Announcing a version to students: only when the owner says a version is worth it. Then replace `ANNOUNCEMENT` in `whats_new.js` with a short summary of everything since the last announcement, and `whats_new_picture.webp` with a picture of where the main change is. For every other version leave both alone: the window then stays closed.
- The changelog line of a version is also what students see under "מה השתנה?" before they update (`version_window.js`). Write short sentences: each becomes one line, a sentence that starts with "תוקן" goes under "תוקן", and a start of up to 40 letters before a colon becomes its title.
- Sync: a new top-level field in the saved state is merged by `mergeRemainingFields` in `auth_sync.js`. `tests/cloud_outage.test.js` checks that offline changes survive.
