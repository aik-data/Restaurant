/*
 * Gift cards on paper, each on its own 8½ × 11 page that folds in three to fit an envelope: the card, the
 * note, and the code with how to use it.
 */
import { D } from "@/lib/data";
import { cash } from "@/lib/format";
import { BONUS_TERMS, GIFT_TERMS } from "@/lib/giftcards.js";
import type { GiftCard } from "../api";
import { GiftArt } from "../gift-ui";
import type { Paper } from "../print";
import { longDate } from "../ui";
import { Page } from "./parts";

/** What a gift card on paper needs to know */
export type PaperCard = Pick<GiftCard, "code" | "balance" | "source"> & Partial<GiftCard>;

export const giftPaper = (cards: PaperCard[]): Paper => ({ title: `Gift card${cards.length > 1 ? "s" : ""}${cards[0]?.to_name ? ` for ${cards[0].to_name}` : ""}`, pages: cards.map((c) => <Gift key={c.code} c={c} />) });

const third = 11 / 3;

function Gift({ c }: { c: PaperCard }) {
  const bonus = c.source === "bonus", given = c.source === "comp";
  const host = window.location.host.replace(/^www\./, "");
  // A free card's last day in capitals, by its code (California: at least 10 point)
  const dates = [c.from && `GOOD STARTING ${longDate(c.from)}, ${c.from.slice(0, 4)}`, c.through && `EXPIRES ${longDate(c.through)}, ${c.through.slice(0, 4)}`].filter(Boolean) as string[];
  const to = c.to_name || c.buyer_name || "";
  const from = bonus ? "" : given ? "all of us at Perfetto" : c.to_name && c.buyer_name !== c.to_name ? c.buyer_name : "";
  const title = bonus ? (to ? `Thank you, ${to}` : "A bonus card, just for you") : given || c.to_name ? `A gift for you${to ? `, ${to}` : ""}` : to ? `Your gift card, ${to}` : "A gift card for Perfetto";
  return (
    <Page w={8.5} h={11} name="The gift card's page" setup={{ look: "classic", ink: "color" }}>
      {[third, 2 * third].map((y) => [0.3, 7.95].map((x) => <div key={`${x}${y}`} style={{ position: "absolute", left: `${x}in`, top: `${y}in`, width: ".25in", borderTop: ".75px solid #999" }} />))}
      <div className="pf-gift" style={{ height: `${third}in`, paddingTop: ".25in" }}><div style={{ width: "4.25in" }}><GiftArt amount={c.balance} bonus={bonus} to={to} from={from} /></div></div>
      <div className="pf-gift" style={{ height: `${third}in`, gap: ".16in", padding: "0 1.1in" }}>
        {c.test && <p style={{ border: "2px solid #000", padding: ".04in .16in", font: '700 12pt/1.3 "PF Sans", sans-serif' }}>TEST CARD: not paid for</p>}
        <p style={{ font: '400 25pt/1.2 "PF Display", serif' }}>{title}</p>
        {c.message && <p style={{ font: 'italic 400 15pt/1.4 "PF Serif", serif', whiteSpace: "pre-line" }}>“{c.message}”</p>}
        {from && <p style={{ fontSize: "12pt" }}>From {from}</p>}
      </div>
      <div className="pf-gift" style={{ height: `${third}in`, gap: ".11in", paddingBottom: ".3in", fontSize: "11pt", lineHeight: 1.4 }}>
        <p style={{ border: "2px solid #000", borderRadius: "11px", padding: ".12in .28in", font: '700 20pt/1 "PF Sans", sans-serif', letterSpacing: ".06em" }}>{c.code}</p>
        {dates.map((t) => <p key={t} style={{ font: '700 13pt/1.3 "PF Sans", sans-serif' }}>{t.toUpperCase()}</p>)}
        <p style={{ maxWidth: "5.9in" }}><b>{cash(c.balance)}</b> to spend at Perfetto. Dining in, show this page when you pay. For pickup, enter the code when you order at {host}.</p>
        <p style={{ maxWidth: "5.9in", fontSize: "9pt", color: "#333" }}>{`See what’s left on it at ${host}/gift-cards. ${c.through ? BONUS_TERMS : GIFT_TERMS}`}</p>
        <p style={{ fontSize: "9pt", color: "#333" }}>{`${D.info.name} · ${D.info.address}, ${D.info.city} · ${D.info.phone}`}</p>
      </div>
    </Page>
  );
}
