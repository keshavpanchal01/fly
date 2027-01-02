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

