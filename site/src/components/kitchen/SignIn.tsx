/*
 * Signing in to the kitchen app, and the owner PIN on the kitchen tablet. Made to be easy
 * with wet hands and without glasses: tap your name (the ones used on this device), then the
 * PIN on big number keys. A keyboard works too.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { IconBackspace, IconLoader2, IconUser } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { login, type Pass } from "./api";
import { rememberedNames, rememberName } from "./device";
import { Btn, fieldClass, holdPage, Label } from "./ui";

const saved = (key: string) => { try { return localStorage.getItem(key) || ""; } catch { return ""; } };
const save = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* private mode */ } };

/** The name and the PIN. id: the fields' ids; nameKey: where this form's last name is kept */
function PinForm<T>({ id, nameKey, pinLabel, button, working, send, onDone, onCancel, children }: {
  id: string; nameKey: string; pinLabel: string; button: string; working: string;
  send: (pin: string, name: string) => Promise<T & Pass>; onDone: (p: T & Pass) => void; onCancel?: () => void; children?: ReactNode;
}) {
  const [name, setName] = useState(() => saved(nameKey));
  const [names] = useState(rememberedNames);
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const pinBox = useRef<HTMLInputElement>(null);
  // On a touch screen the number keys below are the keyboard, so the phone's own stays down
  const [touch] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  useEffect(() => { if (name && !touch) pinBox.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!name.trim()) return setErr("Enter your name, so changes show who made them.");
    if (!pin.trim()) return setErr(`Enter ${pinLabel === "PIN" ? "your PIN" : "the owner PIN"}.`);
    setSending(true);
    try {
      const p = await send(pin.trim(), name.trim());
      save(nameKey, p.name);
      rememberName(p.name);
      onDone(p);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Couldn't sign in.");
      setPin("");
      setSending(false);
    }
  }
  const press = (k: string) => { setErr(""); setPin((p) => (k === "back" ? p.slice(0, -1) : p.length < 20 ? p + k : p)); };
  const key = "grid h-15 cursor-pointer place-items-center rounded-2xl border border-ink/12 bg-paper text-[1.6rem] font-semibold text-ink tabular-nums transition-colors select-none hover:bg-paper-2 active:bg-ink active:text-cream focus-visible:outline-3 focus-visible:outline-gold-ink";
  const others = names.filter((n) => n.toLowerCase() !== name.trim().toLowerCase());

  return (
    <form onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)] gap-4" noValidate>
      {children}
      <div>
        <Label htmlFor={`${id}-name`}>Your name</Label>
        <input id={`${id}-name`} className={fieldClass} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mom" maxLength={30} />
        {others.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label="Names used on this device">
            {others.map((n) => (
              <button key={n} type="button" onClick={() => { setName(n); if (!touch) pinBox.current?.focus(); }} className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border border-ink/20 bg-white px-4 text-[1rem] font-semibold text-ink hover:border-ink">
                <IconUser size={19} stroke={1.8} className="text-gold-ink" aria-hidden="true" /> {n}
              </button>
            ))}
          </div>
        )}
      </div>
      <div>
        <Label htmlFor={`${id}-pin`}>{pinLabel}</Label>
        <input
          ref={pinBox} id={`${id}-pin`} type="password" inputMode={touch ? "none" : "numeric"} autoComplete={onCancel ? "off" : "current-password"} maxLength={20}
          className={cn(fieldClass, "h-14 text-center text-[1.6rem] tracking-[0.35em]")} value={pin} onChange={(e) => setPin(e.target.value)}
        />
      </div>
      {err && <p role="alert" className="m-0 rounded-xl bg-tomato/12 px-3.5 py-2.5 text-[1rem] font-medium text-tomato-ink">{err}</p>}
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Number keys">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <button key={d} type="button" className={key} onClick={() => press(d)}>{d}</button>)}
        <button type="button" className={cn(key, "text-[1rem]")} onClick={() => setPin("")}>Clear</button>
        <button type="button" className={key} onClick={() => press("0")}>0</button>
        <button type="button" className={key} onClick={() => press("back")} aria-label="Delete the last number"><IconBackspace size={27} stroke={1.6} aria-hidden="true" /></button>
      </div>
      <div className="flex gap-2">
        {onCancel && <Btn kind="light" onClick={onCancel} className="h-14 flex-1 text-[1.05rem]">Cancel</Btn>}
        <Btn type="submit" kind="dark" disabled={sending} className="h-14 flex-1 text-[1.1rem]">
          {sending ? <><IconLoader2 className="animate-spin" size={20} aria-hidden="true" /> {working}</> : button}
        </Btn>
      </div>
    </form>
  );
}

export function SignIn({ onIn, children }: { onIn: (p: Pass) => void; children?: ReactNode }) {
  return (
    <main className="kitchen-screen mx-auto grid min-h-svh max-w-[440px] content-center px-4 py-8">
      <h1 className="m-0 mb-6 text-center font-display text-[2.8rem] leading-none text-ink italic">
        Perfetto <span className="mt-2 block font-sans text-[0.84rem] font-semibold tracking-[0.24em] text-gold-ink uppercase not-italic">Kitchen</span>
      </h1>
      <div className="rounded-3xl border border-ink/10 bg-white p-5 shadow-[var(--k-shadow)] room-sm:p-6">
        <PinForm id="k" nameKey="perfetto-kitchen-name" pinLabel="PIN" button="Sign in" working="Signing in…" send={(pin, name) => login(pin, name)} onDone={onIn} />
      </div>
      <p className="mt-5 text-center text-[0.94rem] leading-relaxed text-ink-soft">Kitchen staff: the staff PIN. Owners: the owner PIN.<br />This device stays signed in for six months.</p>
      {children}
    </main>
  );
}

/** The owner PIN on the kitchen tablet: opens the owner view for a while */
export function OwnerUnlock({ onClose, onIn }: { onClose: () => void; onIn: (p: Pass & { expires: number }) => void }) {
  useEffect(holdPage, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto overscroll-contain bg-ink/55 px-4 py-6 backdrop-blur-[2px]" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="unlock-title" className="w-full max-w-[420px] rounded-3xl bg-white p-5 shadow-[0_30px_60px_-30px_rgb(0_0_0/.6)] room-sm:p-6">
        <PinForm id="u" nameKey="perfetto-owner-name" pinLabel="Owner PIN" button="Unlock" working="Unlocking…" send={(pin, name) => login(pin, name, true)} onDone={onIn} onCancel={onClose}>
          <div>
            <h2 id="unlock-title" className="m-0 font-sans text-[1.3rem] font-semibold text-ink">Owner view</h2>
            <p className="m-0 mt-1 text-[0.94rem] text-ink-soft">Sales, the menu, hours, promotions and settings. Locks again after 10 minutes without a tap.</p>
          </div>
        </PinForm>
      </div>
    </div>
  );
}
