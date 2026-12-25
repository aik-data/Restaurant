/*
 * Perfetto Italian Restaurant — site content
 * ------------------------------------------------------------
 * Shared by the website (Astro/React) and the email Worker.
 * Edit this one file to change the menu, catering packages,
 * tray prices, hours or contact details. Everything on the page
 * is generated from the data below. Once a change is on main
 * (for example, edited and committed on github.com), the site
 * rebuilds and republishes itself in about two minutes.
 *
 * The restaurant menu here has no prices: every menu price comes
 * from Clover (see RESTAURANT MENU below). Menu items come from the
 * restaurant's printed menu (December 2026). All catering prices
 * are SUGGESTED starting points, worked out from the menu prices
 * (see the notes above packages and trays), for the owners to adjust.
 */

export const PERFETTO = {
  info: {
    name: "Perfetto Italian Restaurant",
    address: "209 S Green St",
    city: "Tehachapi, CA 93561",
    phone: "(661) 822-1711",
    phoneHref: "tel:+16618221711",
    // Online pickup ordering: "pickup" = the site's own pickup page (perfettotehachapi.com/pickup),
    // a full web address = an outside ordering page, "" = no online ordering (guests are asked to call).
    orderOnline: "pickup",
    // Where catering orders and private event requests are emailed, and where a
    // customer's reply to their confirmation goes. Several: separate with commas.
    orderEmail: "eatperfetto@gmail.com",
    // The order system that the forms, pickup page and kitchen app talk to (the
    // Cloudflare Worker in worker/), at the site's own /api (site/edge/index.js).
    // Its direct address also works: "https://perfetto-catering.eatperfetto.workers.dev".
    // Empty = the forms show a preview instead of sending.
    cateringEndpoint: "/api",
    mapsQuery: "Perfetto Italian Restaurant, 209 S Green St, Tehachapi, CA 93561",
    hours: [
      { days: "Tuesday – Saturday", time: "4:30 – 8:00 PM" },
      { days: "Sunday & Monday", time: "Closed" },
    ],
    // Same hours, for the live "open now" sign (0 = Sunday … 6 = Saturday, 24-hour times)
    schedule: {
      days: [2, 3, 4, 5, 6], open: "16:30", close: "20:00", timeZone: "America/Los_Angeles",
      // Extra closed dates on normally open days (holidays, vacations), as "YYYY-MM-DD".
      // The live open/closed sign shows these as closed. Example: ["2026-12-24", "2026-12-25"]
      closed: [],
    },
    cateringHours: "Catering available 7 days a week, lunch or dinner, with advance notice.",
    // Google listing, for "Read more reviews on Google" and "Leave a review"
    googleReviews: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("Perfetto Italian Restaurant 209 S Green St Tehachapi CA"),
  },

  /* ---------------- NOTICE ----------------
   * A short line above the headline on the home page, for holiday catering,
   * holiday hours or a special. Set text to "" to hide it. It also hides
   * itself the day after `until` ("YYYY-MM-DD"). `href` is optional: a page
   * of this site ("order", "events", "#menu") or a full web address. */
  notice: {
    text: "Now booking holiday parties and catering",
    href: "order",
    until: "2026-12-31",
  },

  /* ---------------- ONLINE PICKUP ORDERS ----------------
   * The pickup page offers every dish on the menu that has a price in Clover, except
   * alcohol (alcohol: true). Pickup times run every slotMinutes, starting
   * leadMinutes from now (the kitchen app's busy mode can make that longer for a
   * night). `hours` is when online orders are taken until the owners set it in the
   * kitchen app's Hours tab: on these days (the restaurant's open days if left
   * out), pickup from `start`, orders until `until` (so the last pickups are
   * leadMinutes after that). On a day with special hours, pickups follow that day's
   * hours, ending as long before its closing time as they do on a regular night.
   * taxRate: Tehachapi sales tax as a decimal. Check it matches the tax rate
   * set in Clover. */
  pickup: {
    leadMinutes: 30,
    readyText: "about 25 to 30 minutes",
    slotMinutes: 15,
    hours: { start: "16:30", until: "19:30" },
    taxRate: 0.0825,
    tipPercents: [15, 18, 20],
    maxQty: 20,
    // The home page leads with "Order pickup" while online ordering is taking
    // orders, starting this many minutes before opening (so people can order
    // ahead); the rest of the time it leads with catering and private parties.
    focusLeadMinutes: 60,
    // Entrées and pasta come with a house salad or soup (the customer picks one
    // when they add the dish); tonight's special can too (set in the kitchen app).
    servedWith: {
      sections: ["entrees", "pasta"],
      sides: ["House salad", "Soup"],
      // What they also come with, one per dish, at no charge: said on the pickup page
      // (under the section heading and in the "Comes with" box), in the customer's order
      // and emails, and on the menu. Not on the kitchen ticket: the line always adds it.
      // An extra order of it (its own dish, paid) is marked "Extra order" on the ticket.
      included: ["Garlic bread"],
      // A side to trade up to, for more: the Caesar in place of the house salad. Its
      // price comes from its Clover item ("Caesar Upgrade", linked in the kitchen
      // app's Menu tab, under Add-ons); it isn't offered until it has one.
      upgrades: [{ name: "Caesar salad", instead: "House salad", names: ["Caesar Upgrade"] }],
    },
    // Dishes the kitchen can make gluten-free (chosen in the kitchen app's Menu tab)
    // can be ordered that way for more. The price comes from its Clover item
    // ("Gluten Free", linked in the Menu tab under Add-ons); it isn't offered online
    // until it has one. The menu marks those dishes GF either way.
    glutenFree: { name: "Gluten-free", names: ["Gluten Free", "Gluten Free Upcharge", "Gluten Free Upgrade", "Gluten Free Pasta", "GF"] },
    // The extras a dish can have, until the owners choose in the kitchen app's
    // Menu tab (Add-ons): which dishes each goes with, and more add-ons made
    // from Clover items. sections: every dish there; dishes: these dishes.
    // An add-on is only offered once it has a price in Clover.
    addOns: [
      { name: "Chicken", sections: ["entrees", "pasta"] },
      { name: "Shrimp", sections: ["entrees", "pasta"] },
      { name: "Pasta", dishes: ["eggplant-parmesan"] },
    ],
    // Salad dressings (free, so not in Clover): customers choose one with the
    // house salad an entrée comes with (side), and with these salads (dishes).
    // The owners change the list, and which salads, in the kitchen app's Menu
    // tab (Salad dressings); the menu's "Dressings: ..." line follows the list.
    dressings: {
      names: ["Sweet Italian", "Ranch", "Balsamic vinegar", "Caesar", "Blue cheese"],
      side: "House salad",
      dishes: ["spinach-salad", "tuscan-antipasto-salad", "salad-caprese", "warm-chevre-salad", "salad-nicoise", "fig-and-gorgonzola-salad", "house-salad"],
    },
  },

  /* ---------------- RESTAURANT MENU ----------------
   * From the printed menu, without prices: each price comes from the item
   * it's linked to in Clover (the kitchen app's Menu tab links them; see
   * lib/menu-live.js). A dish with no Clover price shows without one and
   * can't be ordered online. Wines list their sizes in `sizes` (each size is
   * its own Clover item: "Glass $9 · Bottle $34"). The Menu tab also changes
   * names, descriptions, sections and tags, which page a dish is on, and adds
   * dishes from Clover. The prices of the extras ("Add chicken $6 or shrimp
   * $8", "Add pasta +$5") are written in by the code from Clover's prices.
   * favorite: true -> "Favorite" tag. veg: true -> vegetarian leaf (no meat
   * or fish, going by the menu descriptions; owners to confirm). clover: the
   * dish's name in Clover when it's spelled differently there ("Grill Salmon"),
   * so the two link by themselves; otherwise a dish links when the names match. */
  menu: [
    {
      id: "appetizers",
      title: "Appetizers",
      subtitle: "Great for sharing",
      items: [
        { name: "Goat Cheese Bruschetta", desc: "Toasted bread topped with goat cheese, sun-dried tomato and basil. Two pieces.", veg: true },
        { name: "Zucchini Sticks", desc: "Fresh zucchini, hand breaded and fried, with marinara sauce.", veg: true },
        { name: "Prosciutto Wrap", desc: "Fresh mozzarella wrapped in prosciutto, then lightly grilled. Served over marinara sauce. Three pieces." },
        { name: "Portabello Mushroom Fries", desc: "Hand breaded and fried to a golden brown.", veg: true },
        { name: "Tempura Cauliflower", desc: "Golden battered cauliflower florets, served with lemon dill sauce.", veg: true },
        { name: "Prosciutto Wrapped Asparagus", desc: "Lightly grilled and seasoned. Three pieces." },
        { name: "Breaded Cheese Ravioli", desc: "Served with marinara sauce. Six pieces.", favorite: true, veg: true },
        { name: "Mozzarella Sticks", desc: "Served with marinara sauce. Six pieces.", veg: true },
        { name: "Shrimp Cocktail", desc: "Large shrimp with fresh lemon and cocktail sauce. Six pieces." },
      ],
    },
    {
      id: "salads",
      title: "Salads",
      // subtitle: "Dressings: ..." is written in by the code, from the dressings (pickup.dressings)
      items: [
        { name: "Caesar Salad", desc: "Chopped romaine tossed with our homemade Caesar dressing, garlic croutons and grated Parmesan." },
        { name: "Spinach Salad", desc: "Baby spinach topped with dried cranberries, toasted pecans and Parmesan.", veg: true },
        { name: "Tuscan Antipasto Salad", desc: "Prosciutto, smoked ham, salami and provolone on a bed of chopped romaine." },
        { name: "Salad Caprese", desc: "Sliced tomato and fresh mozzarella on a bed of mixed greens.", veg: true },
        { name: "Warm Chevre Salad", desc: "Mixed greens topped with sliced pears, toasted pecans and warm goat cheese.", veg: true },
        { name: "Salad Niçoise", desc: "Fresh asparagus, potato and albacore tuna on a bed of mixed greens." },
        { name: "Fig and Gorgonzola Salad", desc: "Mixed greens and figs topped with Gorgonzola.", veg: true },
        { name: "House Salad", desc: "Mixed greens topped with tomato and cucumber.", veg: true },
      ],
    },
    {
      id: "entrees",
      title: "Entrées",
      subtitle: "Served with garlic bread and a house salad or soup",
      items: [
        { name: "Eggplant Parmesan", desc: "Hand-battered, pan-fried eggplant layered with rich marinara sauce, baked with Parmesan and mozzarella.", favorite: true, veg: true },
        { name: "Melanzane a Barchetta", desc: "Two layers of lightly breaded eggplant with your choice of sautéed vegetables or meat, topped with marinara sauce, mozzarella and Parmesan." },
        { name: "Veal Scallopini with Lemon", desc: "Veal cutlets with garlic lemon sauce and capers over pasta." },
        { name: "Lamb Marsala", desc: "Chunks of lamb with fresh mushrooms, onion and Marsala wine." },
        { name: "Lamb Piccata", desc: "Chunks of lamb in a lemony garlic white wine sauce over pasta." },
        { name: "Ravioli", desc: "Homemade meat or four-cheese ravioli with marinara or meat sauce." },
        { name: "Lobster Ravioli", desc: "Homemade, with garlic butter lemon sauce." },
        { name: "Spinach Ravioli", desc: "With creamy pesto sauce and Parmesan.", veg: true },
        { name: "Chicken Marsala", desc: "Lightly breaded chicken breast sautéed with fresh mushrooms, onion and Marsala wine.", favorite: true },
        { name: "Chicken a la Cacciatore", desc: "Chicken breast with tomato, bell pepper and herbs." },
        { name: "Chicken Parmesan", desc: "Lightly breaded chicken cutlet baked with mozzarella, Parmesan and marinara sauce.", favorite: true },
        { name: "Chicken Piccata", desc: "Simmered chicken breast with garlic lemon sauce and capers." },
        { name: "Italian Chicken Gumbo", desc: "Italian sausage and chicken with sautéed bell pepper, onion and herbs, over rice or pasta." },
      ],
    },
    {
      id: "pasta",
      title: "Pasta",
      subtitle: "House-made pasta · Served with garlic bread and a house salad or soup",
      items: [
        { name: "Pasta Bolognese", desc: "Our meat sauce over fresh homemade pasta, with Parmesan." },
        { name: "Spaghetti Meatball", desc: "Homemade spaghetti with a freshly made Angus beef meatball." },
        { name: "Italian Sausage", desc: "Italian sausage sautéed with bell pepper and onion." },
        { name: "Rigatoni", desc: "Rigatoni with your choice of marinara or meat sauce, topped with Parmesan and mozzarella and baked." },
        { name: "Pasta Primavera", desc: "Pasta with seasonal mixed vegetables, sautéed in a white wine sauce.", veg: true },
        { name: "Pesto Pasta", desc: "Homemade pesto, topped with fresh tomato, Parmesan and toasted almonds.", veg: true },
        { name: "Fresh Linguine", desc: "House-made linguine tossed in olive oil and a white wine garlic sauce, topped with shredded Parmesan.", favorite: true, veg: true },
        { name: "Fettuccine Alfredo", desc: "House-made fettuccine in our special creamy Alfredo sauce, topped with shredded Parmesan.", favorite: true, veg: true },
        { name: "Carbonara", desc: "Pancetta and egg cream sauce over pasta, topped with crushed black pepper and Parmesan." },
        { name: "Veggie Lasagna", desc: "House-made pasta layered with ricotta, spinach, zucchini, marinara and béchamel.", veg: true },
        { name: "Bolognese Lasagna", desc: "House-made pasta layered with seasoned Angus beef, tomato sauce and plenty of mozzarella, ricotta, Romano and Parmesan.", favorite: true },
        { name: "Shrimp Scampi", desc: "Garlic butter lemon sauce over pasta.", favorite: true },
      ],
    },
    {
      // Sides, on their own: each priced by its Clover item, which can be the same
      // item an add-on uses ("Sausage" in Clover's Add On category is the extra
      // sausage on the Italian Sausage and the side). A side with no Clover item of
      // its name links to the add-on's modifier of that name by itself; "Side
      // Marinara" and "Marinara Side" match too. (Garlic bread isn't here: the
      // owners added it from Clover in the kitchen app.)
      id: "sides",
      title: "Sides",
      items: [
        { name: "Marinara", desc: "A side of our marinara sauce.", veg: true },
        { name: "Meat Sauce", desc: "A side of our meat sauce." },
        { name: "Alfredo Sauce", desc: "A side of our creamy Alfredo sauce.", veg: true, clover: ["White Sauce"] },
        { name: "Meatballs", desc: "Two meatballs.", clover: ["Meat Balls", "Meat Balls (2)", "Meatballs (2)", "Meatball", "Meat Ball"] },
        { name: "Sausage", desc: "One Italian sausage.", clover: ["Sausage (1)", "Extra Sausage"] },
        { name: "Veggies", desc: "Sautéed vegetables.", veg: true, clover: ["Vegetables", "Veggie", "Sauteed Vegetables"] },
      ],
    },
    {
      id: "desserts",
      title: "Desserts",
      subtitle: "Ask your server what's on tonight",
      items: [
        { name: "Tiramisu", desc: "Espresso-soaked ladyfingers and mascarpone cream.", favorite: true },
        { name: "Homemade Cannoli", desc: "Crisp shells, sweet ricotta filling." },
      ],
    },
    {
      id: "drinks",
      title: "Drinks",
      subtitle: "Bottled wines from France and Italy",
      items: [
        { name: "Mia Dolcea Moscato d'Asti", desc: "Moscato", sizes: ["Glass", "Bottle"], alcohol: true },
        { name: "Campagnola Pinot Grigio", desc: "Pinot Grigio", sizes: ["Glass", "Bottle"], alcohol: true },
        { name: "Campuget Rosé", desc: "Rosé", sizes: ["Glass", "Bottle"], alcohol: true },
        { name: "Poggio Basso Primitivo", desc: "Zinfandel", sizes: ["Glass", "Bottle"], alcohol: true },
        { name: "Da Vinci Chianti", desc: "Chianti", sizes: ["Glass", "Bottle"], alcohol: true },
        { name: "Pinot Noir", desc: "", sizes: ["Bottle"], alcohol: true },
        { name: "Château Reynier", desc: "Bordeaux", sizes: ["Bottle"], alcohol: true },
        { name: "Red Blend", desc: "", sizes: ["Bottle"], alcohol: true },
        { name: "Prosecco", desc: "", alcohol: true },
        { name: "House Wine", desc: "Merlot, Cabernet, Chardonnay or White Zinfandel", sizes: ["Glass"], alcohol: true },
        { name: "Imported Beer", desc: "Ambrata Amber, Peroni, Blonda Lager or Hefeweizen", alcohol: true },
        { name: "Fresh Cinnamon Iced Tea", desc: "Our house specialty.", favorite: true },
        { name: "Fresh Iced Tea", desc: "" },
        { name: "Fresh Squeezed Lemonade", desc: "" },
        { name: "Soda", desc: "Coke, Diet Coke, Dr. Pepper, Sprite, Root Beer or Orange Soda, by the can." },
        { name: "Sparkling Water", desc: "" },
        { name: "Bottled Water", desc: "" },
        { name: "Coffee", desc: "" },
      ],
    },
  ],

  /* ---------------- SPECIALS ----------------
   * The specials the owners keep to pick from in the kitchen app (Menu tab,
   * Tonight's special), until they change the list there: one tap makes one
   * tonight's special. Each comes with a house salad or soup and can have
   * chicken or shrimp added, until the owners change that. Its price comes
   * from the Clover item with its name (clover: its name in Clover when that's
   * spelled differently). These aren't on the regular menu. */
  specials: [
    { name: "Pasta Perfetto", desc: "Homemade pasta tossed with sun-dried tomatoes and garlic sauce, topped with crumbled goat cheese." },
    { name: "Eggplant Pomodoro Pasta", desc: "Eggplant sautéed with garlic, onion and fresh Roma tomatoes, topped with goat cheese and served over pasta." },
    { name: "Tuscan Pasta", desc: "Creamy sun-dried tomato and spinach with pasta, topped with Parmesan." },
    { name: "Vodka Sausage", desc: "Creamy vodka sauce over pasta, topped with Parmesan." },
    { name: "Veal Parmesan", desc: "Lightly breaded veal baked with mozzarella, Parmesan and marinara sauce. Served with pasta." },
    { name: "Veal Marsala", desc: "Pan-seared veal cutlets sautéed with onion and mushrooms in a Marsala wine sauce, over pasta." },
    { name: "Grilled Salmon", desc: "Lightly breaded, grilled wild salmon with our lemon sauce, served with seasonal vegetables and rice.", clover: ["Grill Salmon"] },
    { name: "Beef Bourguignon", desc: "Beef braised in red wine with onion, mushroom and carrots, over pasta or rice." },
    { name: "Aegean Skillet Chicken", desc: "Tender chicken breast with pesto sauce and tomato, topped with crumbled goat cheese and toasted almonds, over pasta." },
    { name: "Chicken Cordon Bleu", desc: "Chicken breast stuffed with provolone and smoked ham, breaded and baked, topped with Alfredo sauce and Parmesan. Served with pasta or vegetables." },
    { name: "Creamy Spinach Artichoke Chicken", desc: "Baked with our homemade rigatoni, topped with mozzarella and Parmesan.", clover: ["Spinach Artichoke"] },
  ],

  /* ---------------- PHOTOS ----------------
   * PLACEHOLDERS: free stock photos from Pexels (pexels.com, free for commercial
   * use). Replace each file in site/src/assets/img with the restaurant's own photo of the
   * same dish before launch, keeping the same file name. Pexels photo numbers
   * are noted so the originals can be found again.
   */
  media: {
    hero: [
      { src: "img/hero-pasta.jpg", alt: "Fresh pasta being cut by hand", pexels: 1398688 },
      { src: "img/hero-lasagna.jpg", alt: "Baked lasagna in a dark bowl", pexels: 31779545 },
      { src: "img/hero-room.jpg", alt: "A warmly lit dining room in the evening", pexels: 776538 },
      { src: "img/hero-penne.jpg", alt: "Penne with tomatoes and basil", pexels: 19805084 },
    ],
    // Dish photos, used by the menu hover preview
    dishes: {
      "Bolognese Lasagna": { src: "img/lasagna.jpg", pexels: 4079522 },
      "Fresh Linguine": { src: "img/fresh-linguine.jpg", pexels: 17749744 },
      "Shrimp Scampi": { src: "img/scampi.jpg", pexels: 37527475 },
      "Fettuccine Alfredo": { src: "img/alfredo.jpg", pexels: 11220208 },
      "Tiramisu": { src: "img/tiramisu.jpg", pexels: 20586637 },
      // The restaurant's own photos
      "Spaghetti Meatball": { src: "img/spaghetti-meatball.jpg" },
      "Homemade Cannoli": { src: "img/cannoli.jpg" },
    },
    kitchen: { src: "img/kitchen-hands.jpg", pexels: 4377175 },
    catering: { src: "img/catering.jpg", pexels: 4007053 },
    cateringTrays: { src: "img/catering-trays.jpg", pexels: 5949889 },
    events: { src: "img/events-table.jpg", pexels: 4992827 },
  },

  menuNote: "Entrées and pastas come with garlic bread and a house salad or soup. Substitutions are extra, and prices are subject to change. An 18% gratuity is added for parties of 8 or more. All major credit cards accepted; sorry, no personal checks.",

  /* ---------------- GUEST REVIEWS ----------------
   * Short excerpts from public reviews. Before launch, check each one
   * against the original review and swap in the owners' favorites.
   */
  reviews: [
    { quote: "Best lasagna I ever had, and I think most will agree.", source: "Guest review" },
    { quote: "I've only done takeout and had the chicken parmesan. It was absolutely amazing.", source: "Google review" },
    { quote: "The tiramisu is to die for!", source: "Guest review" },
  ],

  /* ---------------- CATERING ---------------- */
  // Catering prices on the website.
  //   false: the catering section and the catering page (/order) are a simple request: the event,
  //          the dishes they'd like, pickup or delivery and how to reach them. No prices anywhere,
  //          and the emails carry no quote; the restaurant replies with a menu and a price.
  //   true:  the full price menu: per-person packages, trays and extras with prices, a live
  //          estimate, and a PDF quote with both emails.
  // Everything below stays as it is either way, ready for when the prices are confirmed.
  cateringPrices: false,

  // Per-person packages. Minimum guests applies to each.
  // Suggested prices: set against the December 2026 menu, where an entrée
  // with salad or soup is $25–29 and a pasta $21–28.
  //
  // choices: what the guest picks from the menu in the quote form.
  //   pick:  how many they choose from that list
  //   label / plural: wording, e.g. "Choose 1 pasta" / "Choose 2 entrées"
  //   hot:   true if it's served hot (used to estimate chafing dishes)
  // included: what comes with every order of that package.
  //
  // Reusable dish lists, so the same names show up everywhere:
  packages: (function () {
    var PASTAS = ["Bolognese Lasagna", "Veggie Lasagna", "Fettuccine Alfredo", "Pasta Bolognese", "Spaghetti & Meatballs", "Tuscan Pasta", "Pesto Pasta"];
    var LUNCH_PASTAS = ["Pasta Bolognese", "Fettuccine Alfredo", "Spaghetti & Meatballs", "Tuscan Pasta"];
    var CHICKEN_EGGPLANT = ["Chicken Marsala", "Chicken Parmesan", "Chicken Piccata", "Chicken a la Cacciatore", "Eggplant Parmesan"];
    var PREMIUM_ENTREES = CHICKEN_EGGPLANT.concat(["Lamb Marsala", "Lamb Piccata", "Shrimp Scampi", "Creamy Spinach Artichoke Chicken"]);
    var BASIC_SALADS = ["Caesar Salad", "House Salad", "Spinach Salad"];
    var ALL_SALADS = BASIC_SALADS.concat(["Salad Caprese", "Fig and Gorgonzola Salad"]);

    return [
      {
        id: "lunch",
        name: "Office Lunch",
        tag: "Meetings & trainings",
        perPerson: 21,
        min: 10,
        choices: [
          { id: "pasta", label: "pasta", plural: "pastas", pick: 1, hot: true, options: LUNCH_PASTAS },
          { id: "salad", label: "salad", plural: "salads", pick: 1, options: BASIC_SALADS },
        ],
        upgrades: [
          { id: "entree2", title: "Add an entrée", perPerson: 7, label: "entrée", plural: "entrées", pick: 1, hot: true, options: CHICKEN_EGGPLANT },
        ],
        included: ["Garlic bread", "Plates, napkins & serving utensils"],
      },
      {
        id: "boxed",
        name: "Boxed Lunches",
        tag: "One box per person",
        perPerson: 18,
        min: 8,
        boxed: true,
        // Guests say how many of each box they want
        boxOptions: ["Chicken Parmesan with Pasta", "Chicken Marsala with Pasta", "Fettuccine Alfredo", "Pasta Bolognese", "Bolognese Lasagna", "Veggie Lasagna", "Eggplant Parmesan with Pasta"],
        choices: [],
        included: ["Side Caesar salad and garlic bread in every box", "Labeled with each guest's meal", "Napkin & utensils"],
      },
      {
        id: "dinner",
        name: "Classic Dinner",
        tag: "Team dinners & banquets",
        featured: true, // shown with a "Most popular" badge
        perPerson: 32,
        min: 15,
        choices: [
          { id: "pasta", label: "pasta or lasagna", plural: "pastas", pick: 1, hot: true, options: PASTAS },
          { id: "entree", label: "entrée", plural: "entrées", pick: 1, hot: true, options: CHICKEN_EGGPLANT },
          { id: "salad", label: "salad", plural: "salads", pick: 1, options: BASIC_SALADS },
        ],
        upgrades: [
          // notSameAs: must be different from the dish picked in that slot
          { id: "entree2", title: "Add a second entrée", perPerson: 7, label: "second entrée", plural: "second entrées", pick: 1, hot: true, options: CHICKEN_EGGPLANT, notSameAs: "entree" },
        ],
        included: ["Garlic bread", "Plates, napkins & serving utensils"],
      },
      {
        id: "celebration",
        name: "Celebration",
        tag: "Weddings & big parties",
        perPerson: 44,
        min: 25,
        choices: [
          { id: "starter", label: "starter", plural: "starters", pick: 1, options: ["Breaded Cheese Ravioli", "Mozzarella Sticks", "Zucchini Sticks"] },
          { id: "entree", label: "entrée", plural: "entrées", pick: 2, hot: true, options: PREMIUM_ENTREES },
          { id: "pasta", label: "pasta or lasagna", plural: "pastas", pick: 1, hot: true, options: PASTAS },
          { id: "salad", label: "salad", plural: "salads", pick: 1, options: ALL_SALADS },
          { id: "dessert", label: "dessert", plural: "desserts", pick: 1, options: ["Tiramisu", "Homemade Cannoli"] },
        ],
        included: ["Garlic bread", "Plates, napkins & serving utensils"],
      },
    ];
  })(),

  // Trays: half pan serves ~8–10, full pan ~18–22.
  // Suggested prices follow each dish's menu price: a half pan is about 4.3×
  // the menu price for hot dishes (3.3× for salads), a full pan about 8.2×
  // (6.3× for salads), rounded to the nearest $5.
  trays: [
    {
      group: "Pasta & Lasagna",
      items: [
        { id: "t-lasagna-bol", name: "Bolognese Lasagna", half: 110, full: 215 }, // menu $26
        { id: "t-lasagna-veg", name: "Veggie Lasagna", half: 105, full: 195 }, // menu $24
        { id: "t-tuscan", name: "Tuscan Pasta", half: 110, full: 205 }, // menu $25
        { id: "t-alfredo", name: "Fettuccine Alfredo", half: 105, full: 195 }, // menu $24
        { id: "t-spag", name: "Spaghetti & Meatballs", half: 115, full: 220 }, // menu $27
        { id: "t-bolognese", name: "Pasta Bolognese", half: 100, full: 190 }, // menu $23
        { id: "t-pesto", name: "Pesto Pasta", half: 95, full: 180 }, // menu $22
      ],
    },
    {
      group: "Entrées",
      items: [
        { id: "t-marsala", name: "Chicken Marsala", half: 115, full: 220 }, // menu $27
        { id: "t-chparm", name: "Chicken Parmesan", half: 110, full: 205 }, // menu $25
        { id: "t-piccata", name: "Chicken Piccata", half: 110, full: 215 }, // menu $26
        { id: "t-eggparm", name: "Eggplant Parmesan", half: 110, full: 205 }, // menu $25
        { id: "t-scampi", name: "Shrimp Scampi", half: 120, full: 230 }, // menu $28
      ],
    },
    {
      group: "Salads",
      items: [
        { id: "t-caesar", name: "Caesar Salad", half: 45, full: 90 }, // menu $14
        { id: "t-house", name: "House Salad", half: 45, full: 90 }, // menu $14
        { id: "t-spinach", name: "Spinach Salad", half: 55, full: 100 }, // menu $16
        { id: "t-caprese", name: "Salad Caprese", half: 55, full: 100 }, // menu $16
      ],
    },
  ],

  // Sold by the dozen. Starters: a dozen costs about 10% less than two
  // menu orders of six. Desserts aren't on the printed menu yet: confirm.
  extras: [
    { id: "x-bread", name: "Garlic Bread", unit: "dozen", price: 15 },
    { id: "x-ravioli", name: "Breaded Cheese Ravioli", unit: "dozen", price: 22 }, // menu $12 for 6
    { id: "x-mozz", name: "Mozzarella Sticks", unit: "dozen", price: 22 }, // menu $12 for 6
    { id: "x-shrimp", name: "Shrimp Cocktail", unit: "dozen", price: 29 }, // menu $16 for 6
    { id: "x-cannoli", name: "Homemade Cannoli", unit: "dozen", price: 36 },
    { id: "x-tiramisu", name: "Tiramisu (half pan, serves 12)", unit: "pan", price: 60 },
  ],

  // Drinks for catering orders. A gallon (about 10 servings) is suggested at
  // 4× the menu's glass price; cans and bottles match the menu.
  drinks: [
    { id: "d-tea", name: "Fresh Cinnamon Iced Tea", unit: "gallon", price: 20, note: "Our house specialty. A gallon serves about 10." },
    { id: "d-icedtea", name: "Fresh Iced Tea", unit: "gallon", price: 16, note: "A gallon serves about 10." },
    { id: "d-lemonade", name: "Fresh Squeezed Lemonade", unit: "gallon", price: 20, note: "A gallon serves about 10." },
    { id: "d-soda", name: "Canned Soda", unit: "can", price: 2, note: "Coke, Diet Coke, Sprite, Root Beer or Orange Soda. Tell us your mix in the notes." },
    { id: "d-water", name: "Bottled Water", unit: "bottle", price: 2 },
  ],

  services: {
    deliveryFee: 25, // flat fee within the Tehachapi area
    chafingPerPan: 10, // disposable chafer kit with fuel, per pan
    deliveryArea: "Tehachapi, Golden Hills, Bear Valley Springs, Stallion Springs & Sand Canyon",
  },

  cateringTerms: [
    { title: "Notice", text: "48 hours for most orders. One week for groups over 50." },
    // request: the wording while catering prices are off (cateringPrices above)
    { title: "Pickup or delivery", text: "Free pickup at the restaurant. $25 delivery in the Tehachapi area. Ask us about Mojave, Cal City and Bakersfield.", request: "Pickup at the restaurant, or delivery in the Tehachapi area. Ask us about Mojave, Cal City and Bakersfield." },
    { title: "Changes", text: "Final headcount and menu due 3 days before your event." },
    { title: "Dietary needs", text: "Vegetarian dishes on every package. Vegan and gluten-conscious options on request.", request: "Vegetarian dishes on every menu. Vegan and gluten-conscious options on request." },
  ],

  // How guests pay. Invoices are sent from the Clover dashboard:
  // Virtual Terminal → Send Invoice.
  payment: {
    title: "Paying for your catering",
    steps: [
      { title: "No payment to request a quote", text: "Send your request and we'll call or email to confirm the date, headcount and menu." },
      { title: "Pay by secure email invoice", text: "Once confirmed, we email you an invoice. Pay by credit or debit card from your phone or computer in about a minute." },
      { title: "Deposits for big events", text: "Events of 50+ guests: a 25% deposit holds your date. The balance is invoiced 3 days before the event." },
    ],
    note: "Prefer to pay in person? Stop by the restaurant during dinner hours, Tuesday – Saturday.",
  },
};

export default PERFETTO;
