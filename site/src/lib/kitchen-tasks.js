/*
 * "Find anything" in the kitchen app: what the owners do there, in their words.
 * Each opens its screen (tab, then the section of it) and points out the card
 * with that title. words: other things people call it.
 */
export const TASKS = [
  { do: "Choose what's on Home", tab: "home", section: "setup", words: "customize arrange buttons hide show my dashboard" },

  { do: "See tonight's online orders", tab: "tonight", words: "pickup to go takeout ready" },
  { do: "Pause online orders tonight", tab: "tonight", card: "Online orders", words: "stop turn off busy slammed close" },
  { do: "Give the kitchen more time per order", tab: "tonight", card: "Ready time", words: "slow down busy minutes wait limit" },
  { do: "Set the soup of the day", tab: "tonight", card: "Soup of the day", words: "soup tonight minestrone" },
  { do: "Open the dining room", tab: "tonight", section: "floor", words: "table map tables print ticket kitchen server floor plan flex seat guests" },
  { do: "Open the kitchen board", tab: "tonight", section: "board", words: "full screen tablet wall big orders display" },
  { do: "Mark a dish sold out tonight", tab: "tonight", card: "Sold out tonight", words: "ran out 86 unavailable gone" },

  { do: "Add a reservation", tab: "reservations", section: "add", words: "book table party phone call guest" },
  { do: "See who's coming tonight", tab: "reservations", section: "book", words: "reservations book tables seated no-show" },
  { do: "Check guests in at the door", tab: "reservations", section: "door", words: "door list host arrived here seated no-show tonight" },

  { do: "Answer a catering request", tab: "catering", words: "party event private quote customer" },
  { do: "Send a catering payment link", tab: "catering", words: "deposit invoice pay charge event" },
  { do: "Add a catering job from a phone call", tab: "catering", section: "add", words: "new party event private write down book" },
  { do: "See the catering calendar", tab: "catering", section: "calendar", card: "Catering calendar", words: "month events parties dates" },
  { do: "Mark a day fully booked for catering", tab: "catering", section: "calendar", card: "Catering calendar", words: "block date unavailable full" },

  { do: "See sales", tab: "history", section: "overview", words: "money revenue today week month tips tax report how much" },
  { do: "See the busiest days and hours", tab: "history", section: "busy", card: "When you're busy", words: "when rush peak quiet slow times" },
  { do: "See the whole year, night by night", tab: "history", section: "year", card: "Every night, by how busy it was", words: "calendar best record month compare history" },
  { do: "Find a past online order", tab: "history", section: "orders", words: "search customer refund old receipt number" },

  { do: "Use a customer's gift card", tab: "gifts", section: "use", card: "Look up a gift card", words: "balance code redeem check" },
  { do: "Sell or give a gift card", tab: "gifts", section: "use", card: "Sell a gift card", words: "new comp free counter" },
  { do: "Print a gift card", tab: "gifts", section: "use", card: "Sell a gift card", words: "paper envelope code card" },
  { do: "See every gift card", tab: "gifts", section: "all", card: "All gift cards", words: "list lost code void refund never used owed money left" },
  { do: "Set a gift card bonus offer", tab: "gifts", section: "bonus", card: "Bonus offer", words: "holiday promotion christmas extra" },
  { do: "Reset the gift card bonus offer", tab: "gifts", section: "bonus", card: "Bonus offer", words: "clear start over new holiday promotion" },

  { do: "Send an email to customers", tab: "promos", section: "emails", card: "New promo email", words: "coupon discount marketing newsletter promotion" },
  { do: "Change the welcome or thank-you code", tab: "promos", section: "offer", words: "coupon first order offer sign up" },
  { do: "Look up a promo code", tab: "promos", section: "codes", card: "Promo codes", words: "coupon customer lost used" },
  { do: "See customers and the email list", tab: "promos", section: "people", words: "guest regulars phone address subscribers" },

  { do: "Change the salad dressings", tab: "menu", section: "pad", card: "Order pad", words: "ranch house salad dressing list add" },
  { do: "Change the beers, sodas or house wines", tab: "menu", section: "pad", card: "Order pad", words: "beer soda wine which one options brands servers pick drinks" },
  { do: "Change the quick notes on the order pad", tab: "menu", section: "pad", card: "Order pad", words: "no onions notes servers preset options choices sauce filling" },
  { do: "See what's selling", tab: "menu", section: "working", words: "popular best dishes top seller favorites slipping map how many sold" },
  { do: "Change a dish: name, description or price", tab: "menu", section: "dishes", card: "Menu", words: "edit menu photo add-ons cost" },
  { do: "Take a dish off the menu", tab: "menu", section: "dishes", card: "Menu", words: "remove hide out of stock delete" },
  { do: "Set tonight's specials", tab: "menu", section: "specials", card: "Tonight's specials", words: "special osso buco fish of the day" },
  { do: "Plan a special for another night", tab: "menu", section: "specials", words: "specials later ahead weekend friday saturday tomorrow" },
  { do: "See how each special sold", tab: "menu", section: "specials", card: "Your specials", words: "specials last time ran how many popular" },
  { do: "Show the specials on a screen", tab: "menu", section: "board", words: "specials board chalkboard tv display tablet window" },
  { do: "Print the menu", tab: "menu", section: "print", card: "What would you like to print?", words: "paper 8.5x11 8x11 11x17 letter legal tabloid pdf dining room to go folded" },
  { do: "Print the specials", tab: "menu", section: "print", card: "What would you like to print?", words: "specials paper table cards tent page" },
  { do: "Print cards or a sign", tab: "menu", section: "print", card: "What would you like to print?", words: "paper table desserts drinks wine closed notice poster qr code scan" },
  { do: "Email the specials to customers", tab: "menu", section: "specials", card: "Tonight's specials", words: "specials send newsletter tonight" },
  { do: "Switch to the limited menu", tab: "menu", section: "limited", card: "Limited menu", words: "short staff small few dishes" },
  { do: "Plan a limited menu for certain days", tab: "menu", section: "limited", card: "Limited menu", words: "short holiday new year's eve christmas valentine's print ahead" },
  { do: "Get the latest prices from Clover", tab: "menu", section: "clover", card: "Prices from Clover", words: "update sync refresh price register" },
  { do: "Add a new dish from Clover", tab: "menu", section: "clover", card: "In Clover, not on the website", words: "new item menu" },

  { do: "Close for a holiday or vacation", tab: "hours", card: "Holidays and special hours", words: "closed christmas thanksgiving day off special hours" },
  { do: "Change when customers can order online", tab: "hours", card: "Online pickup orders", words: "hours time days first last pickup" },

  { do: "See employees' hours and pay", tab: "employees", card: "Hours", words: "timesheet payroll shift worked wages" },
  { do: "Fix a clock-in or clock-out", tab: "employees", card: "Hours", words: "forgot shift time wrong timesheet" },
  { do: "Add an employee or change their PIN", tab: "employees", card: "Employees", words: "new hire staff rate raise remove quit" },
  { do: "Email the hours to the accountant", tab: "employees", card: "Your accountant", words: "payroll bookkeeper spreadsheet" },

  { do: "Turn on notifications on this phone", tab: "website", section: "device", card: "On this device", words: "alerts sound ring" },
  { do: "Make the words bigger", tab: "website", section: "device", card: "On this device", words: "text size large font read small" },
  { do: "Keep the screen on", tab: "website", section: "device", card: "On this device", words: "awake sleep lock dim" },
  { do: "Turn the table map on or off", tab: "website", section: "floor", card: "Dining room", words: "floor plan tables servers print kitchen" },
  { do: "Arrange the tables", tab: "website", section: "floor", card: "Where the tables are", words: "move layout floor plan map booth seats number add dining room" },
  { do: "Choose what prints for the kitchen", tab: "website", section: "floor", card: "Tickets and tables", words: "ticket whole check late minutes notify ready" },
  { do: "Say which device is the Flex", tab: "website", section: "floor", card: "Which one is your Flex?", words: "clover register station handheld print twice" },
  { do: "Turn online reservations on or off", tab: "website", section: "reservations", card: "Online booking", words: "website booking stop reserve" },
  { do: "Change how many tables can be reserved", tab: "website", section: "reservations", card: "The usual limits", words: "limit party size days ahead arrive" },
  { do: "Change the tables for one night", tab: "website", section: "reservations", card: "Nights that are different", words: "reservations special big party limit short staff" },
  { do: "Change the notice on the home page", tab: "website", section: "notice", card: "Home page notice", words: "website message banner announcement" },
  { do: "Turn delivery on or off, or change its fees", tab: "website", section: "delivery", card: "Delivery", words: "doordash uber driver miles" },
  { do: "Change the staff PIN", tab: "website", section: "access", card: "Staff access", words: "password code sign in login fired" },
  { do: "Sign out", tab: "website", section: "device", card: "Signed in", words: "log out lock leave" },
  { do: "Get each day's sales by email", tab: "website", section: "payments", card: "Nightly sales email", words: "nightly report 10 pm" },
  { do: "Check that Clover is connected", tab: "website", section: "payments", card: "Card payments (Clover)", words: "credit card payments broken working" },
  { do: "See who changed what", tab: "website", section: "log", card: "Recent changes", words: "history log activity" },
];

const words = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f’']/g, "").split(/[^a-z0-9]+/).filter(Boolean);
/** Words that don't narrow anything down */
const SMALL = new Set(["a", "an", "the", "to", "of", "for", "in", "on", "my", "i", "do", "how", "is", "and", "or", "can", "we", "our", "want", "need"]);

/** The tasks for what's typed, best first: every word has to start some word of the task; its own name counts most */
export function findTasks(q, list = TASKS) {
  const typed = words(q);
  const asked = typed.filter((w) => !SMALL.has(w));
  if (!asked.length) return typed.length ? [] : list;
  const scored = [];
  for (const t of list) {
    const name = words(t.do), more = words(t.words + " " + (t.card || ""));
    let score = 0;
    const all = asked.every((w) => {
      if (name.some((x) => x.startsWith(w))) { score += 2; return true; }
      if (more.some((x) => x.startsWith(w))) { score += 1; return true; }
      return false;
    });
    if (all) scored.push({ t, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((x) => x.t);
}
