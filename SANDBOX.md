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

The sandbox takes pickup (and delivery) orders at any hour, any day, so you
can try it whenever: pickups from 30 minutes out until 11:45 PM, whatever the
Hours tab says (PICKUP_ANY_TIME in worker/wrangler.toml; the real site keeps
its hours). Pause and busy mode still work there.

Test with your own email address. The email plan's daily limit is shared with
the real site, so the sandbox stops at 20 emails a day.

The sales it shows are made up (`SAMPLE_SALES` in worker/wrangler.toml, the
sandbox only; worker/src/sample.js): a year of realistic nights in store and
online, with specials on some of them, the same ones every time, up to this
moment tonight, so the sales screens, What's selling and how each special sold
can be tried. They say "Sample numbers" wherever they show, are never saved,
and Clover's payments aren't read. Tonight's orders, reservations, catering
jobs and gift cards are the sandbox's own. Never set it on the live Worker.

## The dining room

In the kitchen app, **Orders > Dining room**: a map of the restaurant's tables, and beside it, larger, the table
that's tapped, or with none tapped **What needs doing** (each thing with the one button that does it: Print, Take the
entrées, Table is free, Picked up) and **Tonight** (the special, the soup, what's sold out, who's coming in). A server saves an order on the Clover Flex with the table's number as its name ("4"); it shows on
that table, and a tap prints what's picked on the kitchen's printer (Clover can't print part of a check, so
that's a $0 order of its own, deleted about ten minutes later). Owners arrange the tables, turn it on or off and choose what prints in
**Settings > Dining room**. It starts off on the real site.

**Take the order** on a table opens the order pad: the server taps what the whole table wants, in the order it's
served (appetizers, entrées, drinks, desserts), reads it back and sends it. That saves the check in Clover, named for the
table ("Table 4"), to be paid on the Flex or the register, and prints only what the kitchen makes: the drinks,
side salads, soup and garlic bread are on the check but not on the ticket. **Appetizers first** holds the dinners until
someone taps Print. An order that isn't sent yet waits on that tablet. Whether full salads, soup and desserts print is in
Settings > Dining room. Not tried yet with the restaurant's own Clover, Flex and printer: do that before
turning it on there.

Next to when guests sat down is how long ago that was, until their order is in. A table with only drinks or appetizers on its check says **Entrées next**, from the pad or the Flex, until the entrées are
in (its button opens the pad right there) or someone taps **No entrées**. It's in What needs doing too, even while an
appetizer still has to print. What counts as an entrée is what isn't under
appetizers, salads, sides or drinks on the menu, or in a category named like those in Clover; a dessert counts too.

What the pad offers and its prices are Clover's. What servers pick from is in **Menu > Order pad** (owners only; also from
Settings > Dining room): the quick notes, the salad dressings, the beers, sodas and house wines, and the fillings and
sauces. Clover has just one "Beer", so the one that's picked goes on the check as its note. The lists start as the ones in
`site/src/lib/pad.js` (`CHOICES`), and the owners' changes are kept in the `orderPad` setting; the dressings are the
website's own. The dishes' names and descriptions are in **Menu > Dishes**. A dish marked sold out or out of stock there turns off on every open
pad within seconds; what's only in Clover is at the end of that list.

Nobody marks food ready or served. Once the check is paid in Clover the table says **Paid**, until someone taps
**Table is free** or seats the next guests, or by itself after ten minutes (Settings > Dining room).

In the sandbox it starts on, with a pretend evening: nothing is read from Clover or printed. The **Practice**
buttons do what the Flex would (save an order, add dessert, take payment) and start the evening over.

The pictures are made in 3D: see site/art/floor/README.md.

## Printing menus, cards and signs

In the kitchen app's owner view, **Menu > Print**: the full menu, the limited menu, wine and drinks, the
specials for tonight or a planned night, cards from a part of the menu, or a sign, on 8½ × 11, 8½ × 14 or
11 × 17 paper. The dishes, prices, specials and hours fill in from what the website has right now. What's
on it, how it looks and its words can all be changed, and a setup saved under a name shows on every device.
An iPad or iPhone prints a PDF of the exact paper size (Safari's own printing resizes a page); a computer
prints the page itself. **Save as PDF** makes a file for a print shop.

## One-time setup in Cloudflare

Done already:

- the database perfetto-kitchen-staging
- the Workers perfetto-catering-staging and perfetto-site-staging, each
  rebuilt and published by Cloudflare on every change to the `staging`
  branch (Settings → Build: `npx wrangler deploy --env staging`; the website's
  build command is `npm run build:staging`). The live Workers only build from `main`.
- the sandbox kitchen app's PINs (KITCHEN_PIN and OWNER_PIN, different from the real ones)

Still to do, in perfetto-catering-staging → Settings → Variables and Secrets
(add each as a Secret):

| Name | Value |
|---|---|
| `RESEND_API_KEY` | the same Resend key as the real site |
| `CATERING_TO_EMAIL` | your own email address, so test requests don't go to the restaurant's inbox |
| `CLOVER_MERCHANT_ID` | the same as the real site (for menu prices) |
| `CLOVER_API_TOKEN` | best: a new token from Clover (Account & Setup → API Tokens) that can only read the inventory |
| `DOORDASH_DEVELOPER_ID`, `DOORDASH_KEY_ID`, `DOORDASH_SIGNING_SECRET` | the DoorDash **sandbox** access key |
| `UBER_CUSTOMER_ID`, `UBER_CLIENT_ID`, `UBER_CLIENT_SECRET` | Uber Direct's **test** keys (Uber Direct dashboard → Developer, test mode) |
| `UBER_WEBHOOK_SECRET` | optional: the signing key of the Uber webhook (Developer → Webhooks) |

Never add `CLOVER_ECOMM_KEY` or `CLOVER_WEBHOOK_SECRET` here: without them the
sandbox can't take a card. Don't add `CATERING_FROM_EMAIL` either: it's
already in wrangler.toml, with SANDBOX in the name.

A password on the sandbox (recommended): Zero Trust → turn on Access (free
for up to 50 people), then perfetto-site-staging → Settings → Domains & Routes
→ the workers.dev row → Enable Cloudflare Access.

## Check it

1. Open the sandbox website: SANDBOX in the corner.
2. Kitchen app (/kitchen) → Menu → Clover → Refresh from Clover, so the dishes get prices.
3. Turn online ordering on in the sandbox kitchen app's Hours tab if needed,
   and place a pickup order: it shows in the sandbox kitchen app as TEST.
4. Look at the real kitchen app: the test order isn't there.

## Delivery by DoorDash

The owners turn delivery on in the sandbox kitchen app: Settings → Delivery
by DoorDash. Customers then choose Pickup or Delivery on the pickup page; the
tip goes to the Dasher. There are two ways deliveries get booked:

- **By hand on DoorDash's website** (works now, no API approval needed).
  Customers pay the owners' fee for how far away they are (straight-line
  miles from the restaurant, as DoorDash's booking page shows them).
- **Automatically (Uber Direct)**. Customers pay Uber's quote rounded up to the
  dollar; Uber delivers up to about 10 miles. Only offered with the Uber keys saved.
- **Automatically (DoorDash's API)**, once DoorDash approves it. Customers pay
  DoorDash's quote rounded up to the dollar. Only offered with the DoorDash keys
  saved.

The addresses suggested while a customer types, and how far each one is, come from
the website's own list (28,000 around Tehachapi, about 25 miles each way), so
they come up at once and nobody outside is asked. A house number that isn't on
it can still be used: the page asks to check it. New streets and houses: build
the list again once or twice a year with `site/scripts/build-addresses.py` (how
is at its top).

### Booking by hand

1. Settings → Delivery → How deliveries are booked: **By hand on
   DoorDash's website** (without the DoorDash keys it's the only way).
2. **Delivery fee by distance**: up to 5 rows ("Up to 3 miles: $8"). Set each
   a little above what DoorDash charges for that distance. Farther than the
   last row, the pickup page says it's too far and offers pickup instead.
3. **DoorDash's booking page (optional)**: paste your store's Request a
   delivery address from DoorDash so Open DoorDash goes straight there.

When a delivery order comes in, its card in the kitchen app says **Book it on
DoorDash by** (25 minutes before it's ready; the new-order notification and
email say so too). Tap **Open DoorDash**, copy each detail across with its
Copy button (name, phone, address, driver note, order subtotal, Dasher tip),
book it, then tap **Booked it**: enter what DoorDash charged and, if you have
it, DoorDash's tracking link (the customer gets it by email). If DoorDash
cancels, tap **DoorDash cancelled it** and the card asks for it to be booked
again. Cancelling the order in the app doesn't cancel it on DoorDash: do that
on DoorDash's website too.

### Booking automatically with Uber Direct

1. Uber Direct dashboard (direct.uber.com) → Developer: copy the **test**
   Customer ID, Client ID and Client Secret into Cloudflare → Workers →
   perfetto-catering-staging → Settings → Variables and Secrets, as secrets
   named `UBER_CUSTOMER_ID`, `UBER_CLIENT_ID` and `UBER_CLIENT_SECRET`.
2. Sandbox kitchen app → Settings → Delivery → How deliveries are booked:
   **Automatically (Uber Direct)**, and turn delivery on. "Test an Uber
   delivery" checks the keys without booking anything.
3. Optional, for updates the moment they happen: Developer → Webhooks → add the
   address shown under Live delivery updates, then save the webhook's signing
   key in Cloudflare as `UBER_WEBHOOK_SECRET`. Without it the kitchen app asks
   Uber every couple of minutes.

The sandbox asks for Uber's pretend courier (`UBER_TEST_COURIER = "auto"` in
worker/wrangler.toml), so a test delivery moves along by itself: driver
assigned, picked up, delivered. Uber's test keys never send a real driver.

Uber takes only so much of a tip when booking ($5 on the test account). A bigger
one is booked with the most Uber takes, and the rest is added once the driver is
on the way to the customer. The order's card tells the owners how much is still
to come, and if Uber won't take the rest.

### Booking automatically (DoorDash's API)

**Live delivery updates (optional).** The kitchen app checks DoorDash every
couple of minutes on its own. For updates the moment they happen:

1. Kitchen app → Settings → Delivery → Live delivery updates:
   copy the Address and the Key.
2. DoorDash Developer Portal → Webhooks → add an endpoint: paste the Address,
   choose Basic authentication, and paste the Key in the Authorization box.

**Try a delivery.** Place a delivery order on the sandbox site, then in the
Developer Portal open the Delivery Simulator and move the delivery along
(Dasher assigned, picked up, delivered). The order's card in the kitchen app
follows. Cancel the order in the kitchen app and DoorDash's delivery is
cancelled too.

**Free delivery codes.** Promos tab → new promo email or gift → Free delivery,
and set "Free on orders of ($)" (50 to start; each code keeps the minimum it
was sent with). The code only works on delivery orders, and only while
delivery is on. Sales and History show what deliveries cost, what customers
paid for them, and what the restaurant covered.

## Gift cards

Our own gift cards (no Clover gift card plan): codes like `PF-7KQ9-M2XD-W4HT`,
the balance kept in the order system's database.

- **Finding it:** "Gift cards" in the header (and the phone menu), a
  "Give dinner at Perfetto" section on the home page between the reviews and
  catering, and the footer.
- **Buying one:** /gift-cards ($25, $50, $100 or any amount from $10 to $500),
  for someone else (their name, email, a message, now or on a date) or for
  yourself. Paid on Clover's payment page; the code is only made once Clover
  says it's paid. The recipient gets the envelope email (the animated card at
  the top, then the amount, code and message); the buyer gets a copy.
  The buyer goes on the customer list, and on the email list only if they tick
  "Email me Perfetto coupons" (as at pickup checkout). Ticking it again later
  changes nothing, and no welcome code comes from it.
- **Balance:** anyone can type a code into "Check balance" on /gift-cards. It
  shows the balance only, and one connection gets 20 tries an hour.
- **Pickup and delivery orders:** "Have a gift card?" at checkout. If the card
  covers the whole order, no card payment is needed; otherwise Clover's page
  charges what's left.
- **Dining in:** kitchen app → Gift cards. Look up the code, enter the check
  (and tip), tap **Take $X off the card**, then close the check in Clover with
  **External Gift Card** for the same amount (Clover's
  own tender, turned on in Setup → Tenders). Undo works the same night.
  A code looked up, or tapped in a list, opens that card over the page (a wrong
  code just says so).
  Owners only: selling one at the counter (ring it up in Clover, type the
  customer's name, then **Sold: make a $X card** and **Yes, make it** gives the
  code, and **Print the card** a page that folds in three for an envelope), giving one away (their name and a reason, confirmed the same way), cashing
  out a card under $10, voiding one, **Void and refund** (a card bought online:
  what's left on it goes back to the buyer's card through Clover, after a
  reason and an "Are you sure?"; its bonus card is voided too; if Clover says
  no, the card stays as it was), emailing it again, every card, in
  four groups to tap (with money left, never used, emails to go out, used up),
  what was sold and used each month, and **All activity**: everything
  that ever happened on any card, by kind.
  **Today** shows what to match against Clover; it starts fresh at midnight, and
  owners can step back to earlier days.

**Clover set-up is automatic (live site):** the first time an owner opens the
kitchen app's Gift cards tab, the order system adds a `Gift card` item to
Clover: non-revenue (gift cards aren't counted as sales until they're spent),
price entered at the register, no tax. If there's already an item named Gift
card, it's switched to non-revenue instead. The **Gift card** tender is added
the first time a gift card pays for something. Both show in the kitchen app's log.

**In the sandbox** everything is test mode: buying a card makes it straight
away (no payment, marked TEST), and pickup orders paid with it go nowhere near
Clover. Cards made in the sandbox only work in the sandbox. The sandbox has no
schedules, so a card set to send on a later date goes out the next time the
gift card page or the kitchen's Gift cards screen is opened on or after that day
(the live site checks every 15 minutes).

**Cancelling** an order paid with a gift card puts the money back on the card,
and takes its Gift card payment out of Clover (by deleting the Clover order the
website made for it). If Clover won't, the owners' Gift cards tab lists it under
**Void on Clover** until someone voids it there and taps Done. Bringing the
order back puts it back in Clover.

**The nightly email** has a Gift cards line (sold, given, used) and says when
Clover doesn't match: checks closed with External Gift Card vs what was taken
off cards in the kitchen app, and gift cards paid for in Clover vs cards made.
Gift cards sold in Clover aren't counted as sales on the Sales tab (they're
counted when they're spent). The Sales tab has its own Gift cards row for the
dates shown: Sold (and how many cards), Used (dining in with tips, and online),
Given & bonus (and anything refunded), and Still on cards today.

**Refresh** (top right of the kitchen app) reloads everything, including the
tab on screen.

**Bonus offer** (owners, Gift cards → Bonus offer): "a $10 bonus for every $50", every
part of it the owners' to set. The amounts: $100 gets $20, on one bonus card,
a separate card for the buyer (its own email, or its code on the kitchen
screen). The last day of the offer: after it, gift cards sell without a bonus
again. The first and last day the bonus card works: shown in capitals by its
code, and checked online and dining in (the card that was paid for never
expires). The screen shows the page as customers see it while it's typed, and
how the offer did (cards sold, bonuses given and used). Who gets it: everyone
(on /gift-cards and at the counter), or the email list only: online, one per subscriber, by buying with the email address
that's on the list. The page mentions it only with the link in a promo email
(Promos, "Gift card bonus").

Promo emails sent "Right now" from the sandbox go out at once, even during
dinner service (the real site holds them until after), up to 20 emails a day.

Order confirmations (page and email) show what's still on the gift card. When a
card scheduled for a later day goes out, the buyer gets a "your gift card was
delivered" note. The fine print (no expiry, no fees, no cash except as the
law requires) is on the page and in the email.

The email's animation is `site/public/email/gift-card.gif`, made from
`site/scripts/gift-card-gif/envelope.html` by
`node site/scripts/gift-card-gif/make.mjs` (needs ffmpeg).
