import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ChangeEvent, type ElementType, type FocusEvent, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

type List = typeof import("@/lib/addresses.js");

type Props = Omit<ComponentProps<"input">, "value" | "onChange" | "list" | "role"> & {
  value: string;
  onValueChange: (value: string) => void;
  /** The field itself: a plain <input>, or the site's Input */
  as?: ElementType;
  /** The address is finished: picked from the list, Enter pressed, or the field left */
  onDone?: (value: string) => void;
};

/**
 * An address field that suggests addresses with every letter typed, in a list right under it (a
 * <datalist> hardly shows on iPhones). They come from the website's own list (lib/addresses.js),
 * loaded with the field, so there's nothing to wait for. Tapping one fills the field; arrow keys,
 * Enter and Escape work as in any search box. onDone says when the address is finished (picked,
 * Enter, or the field left), so a delivery price is asked for then, not halfway through typing.
 */
export function AddressInput({ value, onValueChange, onDone, as: Field = "input", className, onFocus, onBlur, onKeyDown, ...props }: Props) {
  const listId = useId();
  const [list, setList] = useState<List | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // The address just picked isn't looked up again
  const [picked, setPicked] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const now = useRef({ value, onDone, list });
  now.current = { value, onDone, list };
  // Leaving the field closes the list a moment later, so a tap on an address still counts
  const leaving = useRef(0);
  const load = () => { if (!now.current.list) import("@/lib/addresses.js").then((l) => { l.addressList(); setList(l); }).catch(() => { /* tried again when the field is tapped; typing it all still works */ }); };
  useEffect(() => { load(); return () => window.clearTimeout(leaving.current); }, []);

  const found = useMemo(() => (list && value !== picked ? list.suggestAddresses(value) : []), [list, value, picked]);
  // Typed in full: nothing left to choose, and it's finished once the typing stops
  const whole = found[0]?.kind === "house" && found[0].text === value.trim();
  const ideas = whole ? [] : found;
  useEffect(() => {
    if (!whole) return;
    const t = window.setTimeout(() => now.current.onDone?.(value), 500);
    return () => window.clearTimeout(t);
  }, [whole, value]);

  const shown = open && ideas.length > 0;
  // A street picked: the cursor goes in front of it at once, where the house number belongs
  const toStart = useRef(false);
  useLayoutEffect(() => {
    if (!toStart.current) return;
    toStart.current = false;
    input.current?.focus();
    input.current?.setSelectionRange(0, 0);
  }, [value]);
  // Finished: "209 green st" can only be one house, so it's written out in full
  const finish = () => {
    const { value: typed, onDone: done, list: l } = now.current;
    const whole = done && typed !== picked ? l?.wholeAddress(typed) : null;
    if (whole && whole !== typed) { setPicked(whole); onValueChange(whole); }
    setOpen(false);
    done?.(whole || typed);
  };
  /** Returns whether the address is whole (a street alone still needs its house number: typed in front of it) */
  const pick = ({ text, kind }: (typeof ideas)[number]) => {
    window.clearTimeout(leaving.current);
    setActive(-1);
    if (kind === "street") {
      onValueChange(" " + text);
      setPicked(" " + text);
      toStart.current = true;
      return false;
    }
    setPicked(text);
    onValueChange(text);
    setOpen(false);
    onDone?.(text);
    return true;
  };
  // On a phone the keyboard covers the bottom half: the field moves up so the list shows
  useEffect(() => {
    const el = input.current, view = window.visualViewport;
    if (!shown || !el || !view || !matchMedia("(pointer: coarse)").matches) return;
    const at = el.getBoundingClientRect(), short = 310 - (view.offsetTop + view.height - at.bottom);
    if (short > 0) window.scrollBy({ top: Math.min(short, at.top - view.offsetTop - 110), behavior: "smooth" });
  }, [shown]);
  function keys(e: KeyboardEvent<HTMLInputElement>) {
    // Enter with no address chosen in the list: what's typed is the address (and it doesn't send the form)
    if (e.key === "Enter" && (!shown || active < 0) && onDone) { e.preventDefault(); finish(); return; }
    if (!shown) {
      if (e.key === "ArrowDown" && ideas.length) { e.preventDefault(); setOpen(true); setActive(0); }
      return;
    }
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % ideas.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i <= 0 ? ideas.length - 1 : i - 1)); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(ideas[active]); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
  }

  return (
    <div className="relative">
      <Field
        {...props}
        ref={input}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={listId}
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        autoCorrect="off"
        spellCheck={false}
        onChange={(e: ChangeEvent<HTMLInputElement>) => { setPicked(""); setActive(-1); onValueChange(e.target.value); setOpen(true); }}
        onFocus={(e: FocusEvent<HTMLInputElement>) => { window.clearTimeout(leaving.current); load(); setOpen(true); onFocus?.(e); }}
        onBlur={(e: FocusEvent<HTMLInputElement>) => {
          window.clearTimeout(leaving.current);
          leaving.current = window.setTimeout(finish, 200);
          onBlur?.(e);
        }}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { keys(e); onKeyDown?.(e); }}
        className={className}
      />
      {shown && (
        // Above the page's bottom bar (z-30); a press here keeps the keyboard up (no blur)
        <div className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-md border border-ink/15 bg-white shadow-[0_12px_28px_-10px_rgb(0_0_0/0.35)]" onMouseDown={(e) => e.preventDefault()}>
          <ul id={listId} role="listbox" aria-label="Suggested addresses" className="m-0 max-h-72 list-none overflow-auto p-0 py-1">
            {ideas.map((a, i) => (
              <li
                key={a.text}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // A tap: the address is chosen and the keyboard goes away, so the price shows
                onClick={() => { if (pick(a)) input.current?.blur(); }}
                onMouseEnter={() => setActive(i)}
                className={cn("m-0 cursor-pointer px-4 py-2.5 text-left text-[0.95rem] leading-snug text-ink", i === active && "bg-paper")}
              >
                {a.text}
                {a.kind !== "house" && <span className="block text-[0.82rem] text-ink-soft">{a.kind === "street" ? "Tap, then add the house number" : "This house number isn't on our list: please check it"}</span>}
              </li>
            ))}
          </ul>
          <p className="m-0 border-t border-ink/10 px-4 py-1.5 text-[0.72rem] text-ink-soft">Addresses from Kern County and OpenStreetMap</p>
        </div>
      )}
    </div>
  );
}
