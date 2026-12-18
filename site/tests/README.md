# Automated tests

GitHub runs these on every change to main (see `.github/workflows/test-site.yml`);
if one fails, the run's page on the Actions tab has a `test-report` download
showing what broke. Cloudflare runs the unit tests again before it publishes
the site, and publishes nothing if one fails.

| Folder | What it checks |
| --- | --- |
| `unit/worker.test.mjs` | The email Worker: who may send, every check on an order, server-side prices, what the emails say |
| `unit/status.test.mjs` | The "Open now / Closed" line, including holiday closures |
| `unit/pickup.test.mjs` | Pickup times, salad or soup and extras, totals, tax and tip, when the site leads with pickup |
| `unit/kitchen.test.mjs` | Pickup orders and the kitchen app's backend: sign-in, statuses, sold out tonight and out of stock, hours (and the reservations already booked on a day that's closed or given special hours), history, the soup list |
| `unit/inbox.test.mjs` | Catering and event requests saved for the kitchen app, email warnings |
| `unit/push.test.mjs` | Kitchen notifications: encryption, sign-up, sending, cleanup |
| `unit/edge.test.mjs` | The website's /api address handing requests to the order system |
| `unit/promos.test.mjs` | Customers, the email list and personal promo codes: the welcome code for joining (on confirming, first online order only, one per email, the owners' settings, a retry when the email doesn't go out), the thank-you code, promo emails, sending limits, unsubscribing, the codes list by used / not used / expired and where they came from |
| `unit/menu.test.mjs` | One menu with Clover: laying Clover's prices and the owners' changes over the menu, matching names, linking, adding and hiding dishes, the menu page vs the pickup page, stock, the price-changed check at checkout |
| `unit/sales.test.mjs` | The Sales tab with a fake Clover: in store and online together, the stretch compared with, card and cash, busiest times, dishes, Clover days read once, a week at a time (fewer after a run Cloudflare cut off), "Too Many Requests" waited out, a day Clover can't send narrowed down; the schedule taking turns (menu at the top of the hour, sales the other quarter hours); the nightly sales email; online orders labeled "Online pickup" in Clover; the busy suggestion; catering payment links (made by the owners, emailed, paid through Clover's notice, turned off, counted as catering) |
| `unit/clover.test.mjs` | Card payments through Clover (with a fake Clover): the payment page, Clover's signed payment notice, printing, refunds, unpaid checkouts running out, the owners' Clover check; with delivery (and a fake DoorDash): the delivery line untaxed and booked once paid, cancel cancelling DoorDash and refunding, a missed DoorDash notice caught by the every-minute check, a free-delivery code leaving no delivery line |
| `unit/doordash.test.mjs` | DoorDash delivery quotes (with a fake DoorDash): the signed token (spaces or quotes pasted around a key ignored; a key in the wrong box named without showing it), the restaurant as pickup and the address as drop-off, DoorDash's answers in words, the owners' "Test a DoorDash delivery" in Settings (owners only, and only where the DoorDash keys are saved: the sandbox), address suggestions while typing (with a fake Photon) |
| `unit/delivery.test.mjs` | Delivery on online orders (with a fake DoorDash): the owners' switch (owners only, only with the DoorDash keys), the price (DoorDash's fee rounded up to the dollar, after tax, the tip the driver's), the order and its quote, an old quote asked again (same price goes ahead, a new price goes back to the customer), booking after payment (up to $2 more covered by the restaurant, more waits for the owners' "Book anyway"), the ticket, the emails, and what kitchen staff see; DoorDash's status notices (the key, never going backwards, deliveries that aren't ours, a cancel or return by DoorDash telling the owners, booking again), the status check when a notice is missed (no more than every 2 minutes, an owner's Undo left alone), cancelling an order cancelling the delivery (DoorDash refusing named), free-delivery codes (the minimum set on each code, pickup orders refused, a new price under a free code going ahead, off while delivery is off), delivery costs in History and Sales |
| `unit/manual-delivery.test.mjs` | Delivery booked by hand on DoorDash's website (with a fake Photon for distances): straight-line miles and the owners' fees by distance (checked: up to 5, each farther, sensible dollars), owners choosing how deliveries are booked (by hand without the DoorDash keys; Automatically refused without them), the fee for an address, too far, an address not found, Photon down, the too-far "let me know" list, the order waiting to be booked (book by 25 minutes before it's ready), the emails and what staff see, Booked with DoorDash's charge and the tracking link emailed once, DoorDash cancelled it, no DoorDash calls or checks, free-delivery codes and Sales |
| `unit/uber.test.mjs` | Delivery by Uber Direct (with a fake Uber): addresses as Uber wants them, Uber's statuses in DoorDash's words, the sign-in token (kept, asked again when Uber says no), the owners choosing Uber (only with its keys), Uber's price, too far / no drivers / wrong keys in words, the order booked with the quote, the tip, the dishes and the sandbox's pretend courier, a quote Uber let go (asked again, up to $2 covered, more for Book anyway), Uber's signed notices (both header names, wrong or no signing key refused), DoorDash's notices leaving Uber's alone, the status check, cancelling, Clover's lines, the owners' test quote |
| `unit/reservations.test.mjs` | Reservations: off until the owners turn them on, booking and its emails, the tables limit (tables released as parties finish), big parties sent as requests, the date and cutoff checks, phone bookings over the limit, seated / no-show / cancel (seated and no-show only once the night comes), the morning reminder and the nightly count, cancelling with the email's link, too many bookings from one connection, the owners' reservation log (each new one stays new until they say Got it, cancellations online come in too, two weeks kept) |
| `unit/timesheet.test.mjs` | The timesheet: pay periods (the 1st–15th and the 16th–month end), hours to the minute (daylight saving too), 4-digit PINs (one per employee, too many wrong ones), clocking in and out, a forgotten clock-out and fixing it, changing and adding shifts, the report and its spreadsheet, hourly rates and pay (a rate for each pay period, a raise leaving earlier ones alone), emailing the accountant, My hours (an employee's own shifts, no pay), no removing someone on the clock, the nightly email's notes |
| `unit/giftcards.test.mjs` | Gift cards: the codes (typed any way), splitting an order between a card and Clover, buying one in test mode and live (Clover's notice, or found on Clover when the notice never comes), the emails and a later send date, checks and limits, the balance check, paying for pickup orders (all, part, a balance that changed, cancelling puts it back), the kitchen's use / undo / sell / give / cash out / void; Clover's Gift card item made non-revenue; a cancelled order's Gift card payment taken out of Clover (or listed to void by hand), and put back when the order is; the bonus offer (online and at the counter, its last day); the nightly check against Clover; gift cards sold on Clover not counted as sales; the delivered note to the buyer |
| `e2e/pickup.spec.ts` | Pickup ordering: menu, choices, times, remembered details, the confirmation and emails |
| `e2e/kitchen.spec.ts` | The kitchen app: orders, history, catering requests, notifications, the soup card (its photo, the list, Edit the list), and changes showing on the website |
| `e2e/promos.spec.ts` | Promo codes at checkout, joining and leaving the email list (the welcome code on the confirm page and by email, prefilled on the pickup page), and the owners' Promos tab: the welcome and thank-you offers, codes filtered by used or not with the order a code was used on |
| `e2e/clover.spec.ts` | Live ordering: paying on (fake) Clover's page and coming back, leaving without paying, cancel and refund, the whole restaurant's sales on the Sales tab, the Clover check, a catering payment link made and emailed from the Catering tab and paid on the /pay page |
| `e2e/menu.spec.ts` | The owners' Menu tab: reading the (fake) Clover menu, linking a dish in its editor (no unlinking: every price comes from Clover), the editor beside the list on a computer, putting a Clover item on the website, changing a dish's name, description, section, pages and stock, the pickup page and home menu following, and the printed menu (one 11 × 17 page) |
| `e2e/reservations.spec.ts` | Reservations: off until the owners turn them on, a guest booking a table and cancelling it, the kitchen adding phone bookings and the tables limit, Seated and No-show only on the night itself, closing a night that has reservations, a new reservation reaching the owners (a note, the number on the tab, the banner on Orders, the log and Got it) |
| `e2e/timesheet.spec.ts` | The timesheet: the owners adding employees and PINs, clocking in and out on the keypad and a keyboard, the owners' hours by day with running totals, fixing a forgotten clock-out, emailing the pay period to the accountant with the spreadsheet, hourly rates and pay, My hours, the Timesheet tab in the kitchen view only |
| `e2e/delivery.spec.ts` | Delivery by (fake) DoorDash: the owners' switch, the price on the pickup page and a delivery order, a free-delivery code at checkout, the kitchen following the driver (notices, the status check, Done, Undo, cancelling the order cancels DoorDash), the Promos tab's Free delivery codes and gifts |
| `e2e/manual-delivery.spec.ts` | Booking by hand: the owners choosing it and setting fees by distance (a non-DoorDash booking link refused), the fee on the pickup page, too far (pickup offered instead; no sign-up list), the kitchen card's Copy buttons and Open DoorDash, Booked it with the cost and tracking link (emailed to the customer), DoorDash cancelled it |
| `e2e/uber.spec.ts` | Uber Direct: the owners choosing it (webhook address, test quote), Uber's price and wording on the pickup page, the order booked with Uber, the kitchen card, cancelling the order cancelling Uber's delivery |
| `e2e/giftcards.spec.ts` | Gift cards: the header link (phone menu too) and the home page section; buying one for someone (test mode) and the envelope email, the balance check, buying live on (fake) Clover's page, the kitchen selling one at the counter, a pickup order paid in full with it, a dine-in check taken off the rest; the owners' bonus offer on the page and its bonus card |
| `e2e/order.spec.ts` | Catering order page: a full order from start to emailed, the saved draft, too-soon dates, boxed lunches capped at the guest count |
| `e2e/events.spec.ts` | Private event inquiry: checks, emails, the saved draft |
| `e2e/home.spec.ts` | Hero, pickup-or-catering buttons by time of day, dish band, menu, structured data, phone action bar and menu, packages, magnetic buttons |
| `e2e/list-popup.spec.ts` | The home page's email list pop-up, "$5 off your first order" ("Coupons by email" with the welcome code off): waits until the visitor has looked around, signs them up (link to confirm), closed it stays away two weeks, joined for good, sits above the phone bar, home page only, accessibility. The other tests keep it away (`listPopup` in helpers.ts) |
| `e2e/preview.spec.ts` | Password screen, intro, preview mode, reduced motion, 404 page, sitemap |
| `e2e/a11y.spec.ts` | Accessibility (WCAG 2.2 AA) on every page |

Browser tests run on a desktop and a phone-sized screen.

## Running them on a computer

From the `site` folder:

```sh
npm ci
npx playwright install chromium   # first time only
npm test                          # unit tests, the builds, browser tests
```

`npm run test:unit` runs only the fast unit tests. The browser tests use
`tests/server.mjs`, which serves the built site (with the same security headers
as Cloudflare) and runs the real order system with a fake email service and an
in-memory database, so no real emails are sent, and a fake Clover, so no card is
ever charged, and a fake DoorDash, so no driver is ever booked.
