import { useEffect, useId, useRef, useState, type ComponentProps, type ChangeEvent, type ElementType, type FocusEvent, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

type Props = Omit<ComponentProps<"input">, "value" | "onChange" | "list" | "role"> & {
  value: string;
  onValueChange: (value: string) => void;
  /** Addresses matching what's typed (asked a moment after the last key, once 4 or more characters are typed) */
  find: (typed: string) => Promise<string[]>;
  /** The field itself: a plain <input>, or the site's Input */
  as?: ElementType;
  /** The address is finished: picked from the list, Enter pressed, or the field left */
  onDone?: (value: string) => void;
};

/**
 * An address field that suggests addresses while typing, in a list right under it (a
 * <datalist> hardly shows on iPhones). Tapping one fills the field; arrow keys, Enter and
 * Escape work as in any search box. onDone says when the address is finished (picked, Enter,
 * or the field left), so a delivery price is asked for then, not halfway through typing. The suggestions are OpenStreetMap's (worker/src/address.js),
 * so the list credits it.
 */
export function AddressInput({ value, onValueChange, find, onDone, as: Field = "input", className, onFocus, onBlur, onKeyDown, ...props }: Props) {
  const listId = useId();
  const [ideas, setIdeas] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // The address just picked isn't looked up again
  const picked = useRef("");
  const findRef = useRef(find);
  findRef.current = find;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const valueRef = useRef(value);
  valueRef.current = value;
  const input = useRef<HTMLInputElement>(null);
  // Leaving the field closes the list a moment later, so a tap on an address still counts
  const leaving = useRef(0);
  useEffect(() => () => window.clearTimeout(leaving.current), []);

  useEffect(() => {
    const q = value.trim();
    if (q.length < 4) { setIdeas([]); return; }
    if (value === picked.current) return;
    let gone = false;
    const timer = window.setTimeout(async () => {
      try {
        const found = await findRef.current(q);
        if (gone) return;
        setIdeas(found);
        setActive(-1);
      } catch { /* no suggestions: typing still works */ }
    }, 250);
    return () => { gone = true; window.clearTimeout(timer); };
  }, [value]);

  const shown = open && ideas.length > 0;
  const pick = (a: string) => {
    window.clearTimeout(leaving.current);
    picked.current = a;
    onValueChange(a);
    setIdeas([]);
    setOpen(false);
    setActive(-1);
    doneRef.current?.(a);
  };
  function keys(e: KeyboardEvent<HTMLInputElement>) {
    // Enter with no address chosen in the list: what's typed is the address (and it doesn't send the form)
    if (e.key === "Enter" && (!shown || active < 0) && doneRef.current) { e.preventDefault(); setOpen(false); doneRef.current(value); return; }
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
        onChange={(e: ChangeEvent<HTMLInputElement>) => { picked.current = ""; onValueChange(e.target.value); setOpen(true); }}
        onFocus={(e: FocusEvent<HTMLInputElement>) => { window.clearTimeout(leaving.current); setOpen(true); onFocus?.(e); }}
        onBlur={(e: FocusEvent<HTMLInputElement>) => {
          window.clearTimeout(leaving.current);
          leaving.current = window.setTimeout(() => { setOpen(false); doneRef.current?.(valueRef.current); }, 200);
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
                key={a}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // A tap: the address is chosen and the keyboard goes away, so the price shows
                onClick={() => { pick(a); input.current?.blur(); }}
                onMouseEnter={() => setActive(i)}
                className={cn("m-0 cursor-pointer px-4 py-2.5 text-left text-[0.95rem] leading-snug text-ink", i === active && "bg-paper")}
              >
                {a}
              </li>
            ))}
          </ul>
          <p className="m-0 border-t border-ink/10 px-4 py-1.5 text-[0.72rem] text-ink-soft">Addresses from OpenStreetMap</p>
        </div>
      )}
    </div>
  );
}
