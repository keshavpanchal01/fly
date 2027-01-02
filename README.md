# Fly | Adaptive Spaced Repetition

A browser-based flashcard workspace designed to adapt revision intervals to actual recall performance.

[Live app](https://fly-e20.pages.dev/) · [GitHub Pages mirror](https://keshavpanchal01.github.io/fly/)

## Problem & approach

Fixed intervals and repetitive queues can leave unfamiliar cards under-practised. Fly integrates the official **FSRS-6** scheduler with coverage-aware queues and recall forecasts.

**Contribution:** Product direction, learning-workflow requirements and iterative usability improvements; development was AI-assisted. FSRS-6 is an existing open-source library.

## Features

- Four recall grades, adaptive intervals and 90% or 95% retention targets.
- All-due and full-coverage revision modes, prioritising overdue and unreviewed cards.
- Distinct-card progress, first-attempt recall and interactive recall forecasts.
- Library, Progress and Settings; local data, JSON backup/restore, responsive and keyboard-accessible interface.

**Stack:** JavaScript · HTML/CSS · Tailwind CSS · ts-fsrs 5.4.2 · TypeScript · React · Vite · Node.js · Playwright

## Structure

| Path | Purpose |
|---|---|
| `index.html` | Static entry point |
| `src/fly/engine.js` | Study UI and persistence |
| `src/fly/scheduler.js` | FSRS adapter and queue logic |
| `src/lib/fly-srs.ts`, `src/lib/fly-sync.ts` | Optional backend validation and sync |
| `scripts/` | Build and regression checks |

## Run locally

Serve the repository root: `python -m http.server 8000`. Open `http://localhost:8000`. No account or database required.

For development, use a recent Node.js version:

```bash
npm ci
npm run build:static
npm run test:fly
npm test
npm run typecheck
npm run build
npm run preview -- --host 127.0.0.1 --port 8099
```

**Outcome:** The January 2027 audit documented six viewport checks, typecheck and build success. The live static app keeps study data on-device; cloud sync is not enabled. Recall forecasts are estimates, not measured learning outcomes.

[Technical audit, scheduling details and supporting research](docs/TECHNICAL_NOTES.md).
