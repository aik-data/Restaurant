# The sandbox

A private copy of the website and the order system, for trying new features
(DoorDash delivery, say) before they go live. It never touches the real site:

| | Live | Sandbox |
|---|---|---|
| Website | perfetto-site, perfettotehachapi.com | perfetto-site-staging, https://perfetto-site-staging.eatperfetto.workers.dev |
| Order system | perfetto-catering | perfetto-catering-staging |
| Database | perfetto-kitchen | perfetto-kitchen-staging (its own, starts empty) |
| Online pickup | Clover payments, prints in Clover | test mode: no payment, orders marked TEST, nothing printed |
| Schedules | promo emails, reminders, nightly email, Clover checks | none |
| Built from | `main` | `staging` |

The settings are the `[env.staging]` sections at the end of
`site/wrangler.toml` and `worker/wrangler.toml`. The live settings above them
don't change for it.

## How to use it

1. A new feature goes to the `staging` branch. Cloudflare publishes the sandbox
   in a minute or two.
2. Try it at https://perfetto-site-staging.eatperfetto.workers.dev (the kitchen
   app is at /kitchen, with the sandbox's own PINs). Every page says SANDBOX in
   the corner, and every email comes from "Perfetto SANDBOX ...".
3. Happy with it? It goes to `main`, and the real site gets it.

Test with your own email address. The email plan's daily limit is shared with
the real site, so the sandbox stops at 20 emails a day.

## One-time setup in Cloudflare

Done already: the database perfetto-kitchen-staging, and the `staging` branch.

### 1. The sandbox order system (first: the website needs it to exist)

Workers & Pages → Create → Import a repository → aik-data/Restaurant, then:

- Project name: `perfetto-catering-staging`
- Production branch: `staging`
- Root directory: `worker`
- Build command: leave empty
- Deploy command: `npx wrangler deploy --env staging`

Under Settings → Build → Branch control, leave builds for other branches off.

Once it has published, Settings → Variables and Secrets → add these secrets:

| Name | Value |
|---|---|
| `RESEND_API_KEY` | the same Resend key as the real site |
| `CATERING_TO_EMAIL` | your own email address, so test requests don't go to the restaurant's inbox |
| `KITCHEN_PIN` | a staff PIN for the sandbox kitchen app, different from the real one |
| `OWNER_PIN` | an owner PIN for the sandbox, different from the real one |
| `CLOVER_MERCHANT_ID` | the same as the real site (for menu prices) |
| `CLOVER_API_TOKEN` | best: a new token from Clover (Account & Setup → API Tokens) that can only read the inventory |

Never add `CLOVER_ECOMM_KEY` or `CLOVER_WEBHOOK_SECRET` here: without them the
sandbox can't take a card. Don't add `CATERING_FROM_EMAIL` either: it's
already in wrangler.toml, with SANDBOX in the name.

### 2. The sandbox website

Workers & Pages → Create → Import a repository → aik-data/Restaurant, then:

- Project name: `perfetto-site-staging`
- Production branch: `staging`
- Root directory: `site`
- Build command: `npm run build:staging`
- Deploy command: `npx wrangler deploy --env staging`

No secrets needed.

### 3. A password on the sandbox (recommended)

perfetto-site-staging → Settings → Domains & Routes → the workers.dev row →
Enable Cloudflare Access. Only the email addresses you allow can open it
(free for up to 50 people).

### 4. Check it

1. Open the sandbox website: SANDBOX in the corner.
2. Kitchen app (/kitchen) → Menu tab → Refresh from Clover, so the dishes get prices.
3. Turn online ordering on in the sandbox kitchen app's Hours tab if needed,
   and place a pickup order: it shows in the sandbox kitchen app as TEST.
4. Look at the real kitchen app: the test order isn't there.
