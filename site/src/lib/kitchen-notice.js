/*
 * The kitchen app's confirmation pop-up: its title, from what the server says it did
 * ("Emailed gift card PF-…-W4HT to ana@example.com", "Set tonight's soup to Minestrone").
 * An email's pop-up stays until it's closed, and never says "sent" for one that's
 * waiting or didn't go out.
 */

/** { title, text, email: about an email (stays until closed), warn: something still needs doing } */
export function savedNotice(done) {
  const text = String(done || "");
  // What the owners typed (a subject, a notice) is in quotes: it doesn't say what happened
  const t = text.replace(/"[^"]*"/g, "");
  if (/email didn't go out/i.test(t)) return { title: "Saved, but the email didn't go out", text, email: true, warn: true };
  if (/^Scheduled\b/.test(t)) return { title: "Email scheduled", text, email: true, warn: false };
  if (/\bgo out (after|as)\b|\bemails (after|as)\b|sent so far/.test(t)) return { title: "Email waiting to go out", text, email: true, warn: true };
  if (/^Sent\b/.test(t) || (/\bemailed\b/i.test(t) && !/\bnot emailed\b/i.test(t))) return { title: "Email sent", text, email: true, warn: false };
  // A table's order (kitchen/floor): one line, so it doesn't cover the table
  if (/: sent to the kitchen$/.test(t)) return { title: text, text: "", email: false, warn: false };
  return { title: "Saved", text, email: false, warn: false };
}
