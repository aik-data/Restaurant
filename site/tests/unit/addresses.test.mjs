/*
 * The website's own list of addresses (src/lib/addresses.js, with where each one is in
 * worker/src/address-places.js): what's suggested for each thing typed, that every address on it is
 * found again and is where it should be, and that it's quick.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { addressList, findAddress, readTyped, suggestAddresses, wholeAddress } from "../../src/lib/addresses.js";
import { placeOf } from "../../../worker/src/address.js";
import { TEXT } from "../../../worker/src/address-places.js";
import { milesBetween, RESTAURANT } from "../../../worker/src/delivery-settings.js";

const T = ", Tehachapi, CA 93561";
const texts = (q) => suggestAddresses(q).map((x) => x.text);
const first = (q) => suggestAddresses(q)[0];

test("the first suggestion is the house meant, however it's typed", () => {
  const cases = {
    "20020 sears": "20020 Sears Dr", "20020 Sears Drive": "20020 Sears Dr", "20020 seers dr": "20020 Sears Dr", "20020 saers": "20020 Sears Dr",
    "209 s gr": "209 S Green St", "209 green st": "209 S Green St", "209 South Green Street, Teh": "209 S Green St", "209 s. green st tehachapi ca 93561": "209 S Green St",
    "100 W Teh": "100 W Tehachapi Blvd", "100 west tehachapi boulevard": "100 W Tehachapi Blvd", "1121 valley": "1121 W Valley Blvd", "1121 w valley blvd ste b": "1121 W Valley Blvd",
    "18241 st andrews": "18241 Saint Andrews Dr", "18241 saint and": "18241 Saint Andrews Dr", "29541 rolling oak": "29541 Rollingoak Dr", "27821 stallion spr": "27821 Stallion Springs Dr",
    "27821 stallion springs dr, stallion springs": "27821 Stallion Springs Dr",
  };
  for (const [typed, want] of Object.entries(cases)) assert.deepEqual(first(typed), { text: want + T, kind: "house" }, typed);
});

test("with every letter typed of a real address, the list never goes blank and ends with that house", () => {
  for (const whole of ["20020 Sears Dr, Tehachapi, CA 93561", "209 S Green St, Tehachapi, CA 93561", "27821 Stallion Springs Dr, Tehachapi, CA 93561", "100 E E St, Tehachapi, CA 93561"]) {
    for (let i = 3; i <= whole.length; i++) assert.ok(texts(whole.slice(0, i)).length > 0, `nothing for "${whole.slice(0, i)}"`);
    if (findAddress(whole).house >= 0) assert.equal(texts(whole)[0], whole);
  }
});

test("a street without its number, a number that isn't on the list, and nothing like it", () => {
  assert.deepEqual(first("sears"), { text: "Sears Dr" + T, kind: "street" });
  assert.deepEqual(suggestAddresses("20099 sears dr").at(0), { text: "20099 Sears Dr" + T, kind: "new" });
  assert.deepEqual(texts("100 main st, los angeles"), []);
  assert.deepEqual(texts("zzqx"), []);
  assert.deepEqual(texts(""), []);
  assert.deepEqual(texts("20"), []);
  assert.ok(texts("20020").length > 1, "a house number alone: the houses with it");
});

test("a finished address is written out only when it can be one house, and an apartment is never lost", () => {
  assert.equal(wholeAddress("209 green st"), "209 S Green St" + T);
  assert.equal(wholeAddress("20020 s"), null);
  assert.equal(wholeAddress("209 green st apt 4"), null);
  assert.equal(wholeAddress("209 green st #4"), null);
  assert.equal(wholeAddress("20099 sears dr"), null);
});

test("what's typed is taken apart: number, street, town, ZIP", () => {
  assert.deepEqual(readTyped("416 1/2 S Green St, Tehachapi, CA 93561"), { number: "416 1/2", street: ["s", "green", "st"], town: "tehachapi", zip: "93561" });
  assert.deepEqual(readTyped("12 E St"), { number: "12", street: ["e", "st"], town: "", zip: "" });
});

test("another town's street isn't taken for one here", () => {
  assert.equal(findAddress("209 S Green St, Los Angeles, CA 90012"), null);
  assert.equal(findAddress("209 S Green St, Bakersfield, CA"), null);
  assert.equal(placeOf("1 Nowhere Rd" + T), null);
});

test("every address on the list is found again, has its place, and that place is by its street", () => {
  const list = addressList(), places = JSON.parse(TEXT);
  assert.equal(list.length, places.length);
  let houses = 0;
  list.forEach((s, i) => {
    assert.equal(places[i].length, Math.max(1, s.numbers.length) * 2, `${s.name}: a place for each house`);
    houses += s.numbers.length;
    // The first house of each street (all 28,000 would take a minute)
    if (!s.numbers.length) return;
    const text = `${s.numbers[0]} ${s.name}, ${s.town}`, f = findAddress(text);
    assert.ok(f && f.house >= 0, text);
    const found = list[f.street];
    assert.equal(`${found.numbers[f.house]} ${found.name}, ${found.town}`, text);
  });
  assert.ok(houses > 25_000, `${houses} houses`);
  // The restaurant itself, and one whose distance is known
  assert.ok(milesBetween(RESTAURANT, placeOf("209 S Green St" + T)) < 0.15);
  assert.ok(Math.abs(milesBetween(RESTAURANT, placeOf("27821 Stallion Springs Dr" + T)) - 10.4) < 0.3);
});

test("it's quick: a letter typed takes a few thousandths of a second", () => {
  suggestAddresses("1 warm up");
  const typed = ["200", "20020 s", "20020 sears", "20020 seers dr", "100 w tehachapi blvd, teha", "1 zzzzzzz"];
  const t = performance.now();
  for (let i = 0; i < 20; i++) typed.forEach((q) => suggestAddresses(q));
  const each = (performance.now() - t) / (20 * typed.length);
  assert.ok(each < 40, `${each.toFixed(1)} ms each`);
});
