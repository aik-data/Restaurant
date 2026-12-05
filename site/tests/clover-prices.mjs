/*
 * The menu prices the tests start from, as if read from Clover and linked
 * (the website takes every price from Clover: worker/src/menu.js). fakeD1()
 * saves them as the "menuOverlay" setting, the way the Worker does after
 * reading Clover; pure tests pass them as live.menu.
 * Tiramisu, Homemade Cannoli and Prosecco have no price here, like dishes
 * not linked to Clover yet. The add-ons are menu-data.js's, with the dishes
 * it gives them (chicken and shrimp with the entrées and pasta, pasta with
 * Eggplant Parmesan), and so are the salad dressings. The Caesar salad
 * upgrade (in place of the house salad side) is $4, as in Clover.
 */
import { PERFETTO } from "../src/lib/menu-data.js";
import { builtInAddOns, builtInDressings } from "../src/lib/menu-live.js";

const ADD_ON_PRICES = { chicken: 6, shrimp: 8, pasta: 5 };

export const CLOVER_PRICES = {
  v: 5, // worker/src/menu.js OVERLAY_VERSION
  dishes: {
    "zucchini-sticks": {price: 13},
    "breaded-cheese-ravioli": {price: 12},
    "mozzarella-sticks": {price: 12},
    "shrimp-cocktail": {price: 16},
    "caesar-salad": {price: 14},
    "spinach-salad": {price: 16},
    "salad-caprese": {price: 16},
    "fig-and-gorgonzola-salad": {price: 17},
    "house-salad": {price: 14},
    "eggplant-parmesan": {price: 25},
    "lamb-marsala": {price: 28},
    "lamb-piccata": {price: 28},
    "ravioli": {price: 24},
    "lobster-ravioli": {price: 28},
    "spinach-ravioli": {price: 27},
    "chicken-marsala": {price: 27},
    "chicken-a-la-cacciatore": {price: 26},
    "chicken-parmesan": {price: 25},
    "chicken-piccata": {price: 26},
    "creamy-spinach-artichoke-chicken": {price: 29},
    "tuscan-pasta": {price: 25},
    "pasta-bolognese": {price: 23},
    "spaghetti-meatball": {price: 27},
    "italian-sausage": {price: 27},
    "vodka-sausage": {price: 28},
    "pesto-pasta": {price: 22},
    "fresh-linguine": {price: 21},
    "fettuccine-alfredo": {price: 24},
    "veggie-lasagna": {price: 24},
    "bolognese-lasagna": {price: 26},
    "shrimp-scampi": {price: 28},
    "mia-dolcea-moscato-d-asti": {prices: {Glass: 9, Bottle: 34}},
    "campagnola-pinot-grigio": {prices: {Glass: 9, Bottle: 32}},
    "campuget-rose": {prices: {Glass: 9, Bottle: 32}},
    "poggio-basso-primitivo": {prices: {Glass: 9, Bottle: 34}},
    "da-vinci-chianti": {prices: {Glass: 9, Bottle: 34}},
    "pinot-noir": {prices: {Bottle: 35}},
    "chateau-reynier": {prices: {Bottle: 35}},
    "red-blend": {prices: {Bottle: 34}},
    "house-wine": {prices: {Glass: 8}},
    "imported-beer": {price: 8},
    "fresh-cinnamon-iced-tea": {price: 5},
    "fresh-iced-tea": {price: 4},
    "fresh-squeezed-lemonade": {price: 5},
    "soda": {price: 2},
    "sparkling-water": {price: 5},
    "bottled-water": {price: 2},
    "coffee": {price: 4},
  },
  addOns: builtInAddOns(PERFETTO).map((a) => ({ ...a, price: ADD_ON_PRICES[a.id] })),
  added: [],
  dressings: (({ names, dishes }) => ({ names, dishes }))(builtInDressings(PERFETTO)),
  upgrades: [{ id: "caesar-salad", price: 4 }],
};

/** live.menu with the test prices, for tests that call the menu functions directly */
export const PRICED = { menu: CLOVER_PRICES };
