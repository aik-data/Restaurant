/* A catering job or private event on one page for the kitchen wall: when, how many, what to make. No prices. */
import { timeLabel, toMinutes } from "@/lib/pickup.js";
import type { Request } from "../api";
import type { Paper } from "../print";
import { longDate } from "../ui";
import { Mark, Page } from "./parts";

export const jobPaper = (r: Request): Paper => ({ title: `${r.kind === "event" ? "Private event" : "Catering"} for ${r.name}, ${longDate(r.event_date)}`, pages: <Job r={r} /> });

function Job({ r }: { r: Request }) {
  const said = (r.details.rows ?? []).filter(([k]) => !["Event", "Date", "Preferred date", "Guests", "Budget"].includes(k)), lines = r.details.lines ?? [];
  if (r.details.chafers) said.push(["Chafing dishes", "Yes"]);
  const head = { font: '700 1.12em/1.3 "PF Sans", sans-serif', marginTop: "1.5em" };
  return (
    <Page w={8.5} h={11} name="The sheet for the kitchen" setup={{ look: "classic", ink: "black" }}>
      <div style={{ position: "absolute", inset: ".55in .6in", fontSize: "18px", lineHeight: 1.35 }}>
        <div data-fit="" style={{ height: "100%", overflow: "hidden" }}>
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", borderBottom: "2px solid #000", paddingBottom: ".5em" }}><div style={{ fontSize: "1.7em" }}><Mark /></div><p style={{ fontWeight: 700 }}>{r.kind === "event" ? "Private event" : "Catering"}</p></div>
          <p style={{ font: '700 2em/1.2 "PF Sans", sans-serif', marginTop: ".6em" }}>{longDate(r.event_date)}{r.details.time ? `, ${timeLabel(toMinutes(r.details.time))}` : ""}</p>
          <p style={{ fontSize: "1.35em", marginTop: ".15em" }}>{r.guests} guests · {r.title}</p>
          <p style={{ fontSize: "1.1em", marginTop: ".2em" }}>For {r.name}{r.phone && `, ${r.phone}`}</p>
          {r.status === "new" && <p style={{ display: "inline-block", border: "2px solid #000", padding: ".25em .6em", marginTop: ".7em", fontWeight: 700 }}>Not confirmed yet</p>}
          {lines.length > 0 && (
            <>
              <p style={head}>What to make</p>
              <ul style={{ marginTop: ".4em" }}>
                {lines.map((l, i) => l.sub ? <li key={i} style={{ paddingLeft: "2.2em" }}>{l.label}</li>
                  : <li key={i} style={{ display: "flex", gap: ".8em", borderTop: ".75px solid #888", padding: ".45em 0" }}><span style={{ width: "1.15em", height: "1.15em", flex: "none", border: "1.75px solid #000", boxSizing: "border-box", marginTop: ".1em" }} /><span>{l.label}</span></li>)}
              </ul>
            </>
          )}
          {said.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: ".4em 1.4em", marginTop: "1.5em" }}>{said.map(([k, v]) => <div key={k} style={{ display: "contents" }}><p style={{ fontWeight: 700 }}>{k}</p><p>{v}</p></div>)}</div>}
          {r.notes && <><p style={head}>Notes</p><p style={{ marginTop: ".2em", whiteSpace: "pre-wrap" }}>{r.notes}</p></>}
        </div>
      </div>
    </Page>
  );
}
