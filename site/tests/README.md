# Automated tests

GitHub runs these before every update goes live (see `.github/workflows/deploy-site.yml`).
If one fails, nothing is published and the live site stays as it was; the run's
page on the Actions tab has a `test-report` download showing what broke.

| Folder | What it checks |
| --- | --- |
| `unit/worker.test.mjs` | The email Worker: who may send, every check on an order, server-side prices, what the emails say |
| `unit/status.test.mjs` | The "Open now / Closed" line, including holiday closures |
| `e2e/order.spec.ts` | Catering order page: a full order from start to emailed, the saved draft, too-soon dates |
| `e2e/events.spec.ts` | Private event inquiry: checks, emails, the saved draft |
| `e2e/home.spec.ts` | Hero, dish band, menu tabs and prices, structured data, phone action bar and menu, magnetic buttons |
| `e2e/preview.spec.ts` | Password screen, intro, preview mode, reduced motion, 404 page, sitemap |
| `e2e/a11y.spec.ts` | Accessibility (WCAG 2.2 AA) on every page |

Browser tests run on a desktop and a phone-sized screen.

## Running them on a computer

From the `site` folder:

```sh
npm ci
npx playwright install chromium   # first time only
npm test                          # unit tests, both builds, browser tests
```

`npm run test:unit` runs only the fast unit tests. The browser tests use
`tests/server.mjs`, which serves the built site and runs the real email Worker
with a fake email service, so no real emails are sent.
