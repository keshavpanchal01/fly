# Fly

Minimal spaced-repetition flashcards. Live: https://fly-e20.pages.dev/  
Mirror: https://keshavpanchal01.github.io/fly/

## Development
- `npm ci` installs locked dependencies.
- `npm run build:static` regenerates the committed stylesheet from the static markup and shared engine.
- `npm run test:fly` runs browser regression tests; on Windows it uses Edge, elsewhere Playwright Chromium, or set `FLY_BROWSER` to a browser executable.
- `npm test`, `npm run typecheck`, and `npm run build` verify the unit suite and compiled output.
- `npm run preview -- --host 127.0.0.1 --port 8099` runs the built app.

## January 2027 audit

| Area | Finding and resolution |
| --- | --- |
| Design / UX | Preserved the monochrome flight aesthetic, Create/Revise flow and five hub tabs. Added due-card and stack counts, sample-data identification, subject search and confirmation/error states. |
| Functionality / reliability | Settings no longer erase unfinished cards. Prevented duplicate save/review actions and duplicate subjects, confirmed card deletion and made resets persist. Added local JSON export and validated additive import without overwriting existing records. |
| Accessibility / mobile | Keyboard tabs and flashcards, modal focus management, labeled fields, visible focus, accessible curve and answer labels, 44px tab targets, multiline cards, reduced-motion support and system theme preference. |
| Performance | Removed the runtime Tailwind compiler, remote icon script and remote fonts. HTML fell from about 126 KB to 7.5 KB, with reusable local CSS, icons and fonts. Capped decorative rendering at 30 fps and limited canvas bitmap density. Ordinary static visits require no third-party resources. |
| SEO | Descriptive title, description, canonical, Open Graph and Twitter metadata, robots and sitemap. |
| Security / privacy | Same-origin scripts, no inline handlers, script CSP, privacy-preserving referrer policy and camera/microphone/location restrictions. Verified synthetic OAuth callback checks. Migrated local data into account-specific storage. Updated Better Auth to 1.7.32; production dependency audit reported zero known vulnerabilities. |
| Code quality | Shared engine, extracted CSS and icons, cross-platform build runner, reproducible test fixtures. Optional server sync uses optimistic concurrent-update retries and rejects oversized payloads rather than truncating them. |

### Verification

Static checks at 320×568, 390×844, 576×390, 768×1024, 1024×768 and 1440×900 covered creation, search, editing, reviewing, double triggering, draft preservation, theme, deletion confirmation, export/import, reset, storage migration and account isolation. Six synthetic OAuth cases covered valid and rejected credentials. Compiled preview rendered and accepted input at 390 and 1440px with no JS errors or horizontal overflow. Unit suite: 252 passed, four skipped because optional scaffold documentation is not present. Typecheck and build passed.

### Remaining limitations

The public static site stores cards on the device. Google sign-in identifies the browser's study account, not a cloud database. Backups contain study data, not login tokens. Browser storage is not encrypted and can be cleared or accessed by someone with physical or browser-profile access. A real Google sign-in requires an authorized user account; the optional Grok broker/Neon backend requires deployment credentials and registered OAuth callback routes. Neither was exercised with actual credentials in these tests. Do not store confidential patient data in cards. A clean dependency audit is a point-in-time result, not a security guarantee.

Icons: Lucide (ISC). Fonts: Inter and Plus Jakarta Sans (SIL OFL), licenses included in public assets.


## Adaptive scheduling (FSRS-6)

Fly uses the official MIT-licensed ts-fsrs 5.4.2 package, vendored locally by npm run vendor:fsrs (also performed by npm run build:static). No network service or account is required for scheduling. The pinned FSRS-6 model applies a 90% recall target by default; users can select 95% at the cost of more reviews. A target change applies at the next rated review, preserving already scheduled dates.

New cards are due immediately. Initial learning uses 10- and 20-minute steps; lapses use a 10-minute relearning step. After revealing the answer, the learner selects Again (failed recall), Hard (correct with effort), Good (correct), or Easy (effortless), with the next estimated interval shown. The official scheduler calculates stability, difficulty and the next due timestamp from the actual rating; no fixed universal day sequence is enforced. The curve simulation uses the same FSRS-6 functions as the actual scheduler, while mature cards have a personal model-derived recall forecast. Later-today cards are not treated as currently due.

Migration is deliberately conservative: legacy card IDs, content, creation dates, old milestones and completion history are left unchanged. The original earliest unfinished milestone is honored until the first graded review. Old unrated milestones are never replayed as fabricated successful recalls. Version-2 backups include complete adaptive state and graded history; version-1 backups remain importable. Model state and valid review events are kept on merge, including divergent actual grades when multiple clients edit the same card. Local data remains browser-local in the public static deployment; the optional server validates adaptive payloads but live cloud sync is not enabled. Refresh older open Fly tabs before reviewing after deployment.

Research: Cepeda et al. (2006/2008, doi:10.1037/0033-2909.132.3.354, doi:10.1111/j.1467-9280.2008.02209.x); Latimier et al. (2021, doi:10.1007/s10648-020-09572-8); Lindsey et al. (2014, doi:10.1177/0956797613504302); Su et al. (2023, doi:10.1109/TKDE.2023.3251721). These support spaced retrieval and personalization, not a guarantee of individual recall or a single optimal sequence. Model accuracy is reported only from actual graded long-term reviews; FSRS predictions are estimates, not measured knowledge.

### Coverage-aware review policy

FSRS-6 computes intervals from genuine recall ratings; coverage ordering never replaces or changes the interval model. **Review all due** includes every valid due card across every stack, once per pass, with untouched-today cards ahead of same-day retries. Older overdue days come first, then ungraded and weak/low-recall cards within a due day. Repeated attempts become eligible only when FSRS says they are due. There is no random sampling or hidden daily cap.

**Full coverage** is an optional exam-preparation pass through all valid cards not yet graded that local calendar day, including cards scheduled for later. Ungraded cards come first, then the least recently graded cards; early ratings update the genuine FSRS schedule. Reloading or switching stacks cannot erase today's recorded attempts. Incomplete coverage remains visible; invalid schedules are flagged rather than dropped or guessed. No promises of complete mastery or coverage without the learner completing the work.

Progress reports distinct graded cards, first-attempt recall today, and the latest spaced attempt per card. A repeated successful answer cannot erase today's first failed attempt. Again/Hard and cards still learning/relearning are marked as needing practice. Legacy milestones are not fabricated into grades.

Research rationale: [Karpicke & Roediger (2008)](https://pubmed.ncbi.nlm.nih.gov/18276894/) on repeated retrieval and inaccurate self-prediction; [Kornell & Bjork (2008)](https://pubmed.ncbi.nlm.nih.gov/18286417/) on premature flashcard dropping; [Rawson & Dunlosky (2011)](https://pubmed.ncbi.nlm.nih.gov/21707204/) on successive spaced relearning. These studies support spaced retrieval and coverage safeguards; the exact ordering rule is Fly's engineering policy, not a separately clinically validated optimal sequence.
