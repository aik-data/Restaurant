/*
 * What a line of the activity log is about ("Marked Tiramisu sold out for tonight": the menu), for its
 * picture and the filter in Settings > Recent changes. Told from its words, which the order system
 * writes (worker/src: every log(...) and addLog(...)); a line about nothing here counts as settings.
 */
export const CHANGE_KINDS = [
  { value: "menu", label: "The menu and specials" },
  { value: "orders", label: "Orders and delivery" },
  { value: "tables", label: "The dining room" },
  { value: "reservations", label: "Reservations" },
  { value: "catering", label: "Catering" },
  { value: "gifts", label: "Gift cards" },
  { value: "emails", label: "Emails and codes" },
  { value: "hours", label: "Hours" },
  { value: "staff", label: "Employees" },
  { value: "settings", label: "Settings" },
  { value: "signin", label: "Sign-ins" },
];

// The first that fits: words the app always starts with come before ones a name or a note could hold
const RULES = [
  ["signin", /^(Signed in to|Unlocked the owner settings)/],
  ["settings", /^(Set|Removed) the home page notice|sales email|^Changed the staff PIN/],
  ["tables", /^(Turned (on|off) (the dining room|notifications when a table)|Set (food to show late|a paid table to be free|a check named with|kitchen tickets to|checks from every)|Said which Clover device|(Changed|Put) the table layout|(Printed|Held) (Tables? |To go)|Sent Tables? [^"]+'s order to Clover|Set (full salads|soup|desserts) (not )?to print in the kitchen)/],
  ["emails", /^(Sent|Scheduled|Stopped) (a test of )?"|promo code|email list|thank-you offer|welcome code/],
  ["gifts", /gift card/i],
  ["orders", /^(Marked P-|Paused online|Turned online orders|Set pickup times|Limited pickup|Removed the limit on pickup|Set delivery fees|Turned (on|off) delivery|Deliveries are booked)|^(Booked|Changed|Marked) .*delivery/],
  ["staff", /timesheet|'s shift on |hourly rate|accountant|^Emailed the .* hours to |^Gave .* a new PIN|^Renamed /],
  ["catering", /^(Added|Changed|Marked|Nothing to change on) .*(catering|event)|for catering again|payment link|^(Deposit|Payment) of /],
  ["reservations", /reservation|'s request for \d+ guests?|^Allowed \d+ part|^Let guests book/i],
  ["hours", /^(Set special hours|Closed |Removed special hours|Removed the closure|Set online pickup hours)/],
  ["settings", /tender to Clover/],
  ["menu", /menu|special|print setup|off the plan|soup|sold out|out of stock|add-on|upgrade|dressing|gluten-free|not for the website|^(Running|Still running|Planned|Saved|Linked) /i],
];

/** One of CHANGE_KINDS' values */
export const changeKind = (action) => RULES.find(([, words]) => words.test(action))?.[0] || "settings";
