# Fly | Smarter Flashcard Revision

[Live app](https://fly-e20.pages.dev/) · [GitHub Pages mirror](https://keshavpanchal01.github.io/fly/)

## What it does
A flashcard app that changes when a learner sees each card based on how well they remember it.

## How it works
- Learners rate their recall, and the FSRS-6 scheduling library calculates the next review.
- Revision queues prioritise overdue, unfamiliar and harder cards, while a full-coverage mode helps learners review the whole deck.
- Progress and recall forecasts show what needs practice. Cards are stored on the device, with JSON backup and restore.

**My contribution:** Defined the learning workflow, feature priorities and usability improvements; development was AI-assisted.

**Why it matters:** Helps learners avoid repeatedly practising familiar cards while neglecting weaker topics. The forecasts are estimates, not guaranteed learning outcomes.

**Technology:** JavaScript, HTML/CSS, Tailwind CSS, ts-fsrs 5.4.2, TypeScript, React, Vite, Node.js, Playwright.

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

**Verification:** Six viewport sizes checked; type checking and build passed. Cloud sync is not enabled.

[Technical audit, scheduling details and supporting research](docs/TECHNICAL_NOTES.md).
