/*
 * Settings for the phone, tablet or computer in hand: notifications, the screen staying on, text
 * size, putting the app on the home screen, and who's signed in. The owners find it in Settings
 * under "This device"; for kitchen staff it's all there is in Settings (the gear at the top).
 */
import { IconDeviceMobile, IconLock, IconLogout } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { Btn, Card, Toggle } from "./ui";
import { ask } from "./confirm";
import { TEXT_SIZES, usePush, useTextSize, useWakeLock } from "./device";

/** token: the device's own sign-in (not an owner view unlocked on it), so notifications stay with the device */
export default function DeviceSettings({ token, who, role, unlocked, onSignOut, onDone }: { token: string; who: string; role: "owner" | "kitchen"; unlocked: boolean; onSignOut: () => void; onDone: (text: string) => void }) {
  const awake = useWakeLock();
  const push = usePush(token, onDone);
  const pushText: Record<string, string> = {
    checking: "Checking this device…",
    unsupported: "This browser can't show notifications from the kitchen app.",
    install: "On iPhone, add the kitchen app to your home screen first (see below), and open it from there.",
    blocked: "Notifications are blocked for the kitchen app. Turn them on in the phone's Settings, under Notifications.",
    off: "A notification for each new order, catering request and reservation, even when the app is closed.",
    on: "On. A notification comes for each new order, catering request and reservation, even when the app is closed.",
  };
  const signOut = async () => {
    if (await ask({ title: "Sign out on this device?", body: `You'll need the ${role === "owner" ? "owner" : "staff"} PIN to get back in, and notifications stop here.`, yes: "Yes, sign out" })) onSignOut();
  };
  return (
    <>
      <Card title="On this device" hint="These are set on each phone, tablet and computer separately.">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1 divide-y divide-ink/10">
          <div className="pb-2">
            {push.state === "on" || push.state === "off" ? (
              <Toggle label="Notifications" detail={pushText[push.state]} on={push.state === "on"} disabled={push.working} onChange={(v) => (v ? push.turnOn() : push.turnOff())} />
            ) : (
              <div className="py-2">
                <p className="m-0 text-[1rem] font-medium text-ink">Notifications</p>
                <p className="m-0 text-[0.9rem] leading-snug text-ink-soft">{pushText[push.state]}</p>
              </div>
            )}
            {push.state === "on" && <Btn kind="light" disabled={push.working} onClick={push.test} className="mt-2">Send a test notification</Btn>}
            {push.error && <p role="alert" className="mt-2 mb-0 rounded-lg bg-tomato/12 px-3.5 py-2.5 text-[0.9rem] text-tomato-ink">{push.error}</p>}
          </div>
          <div className="py-2">
            {awake.supported ? (
              <Toggle
                label="Keep the screen on"
                detail={awake.on ? (awake.held ? "The screen stays on while the app is open." : "On. The screen stays on whenever the app is open (not in low power mode).") : "Handy during service, so new orders are always in view."}
                on={awake.on} onChange={awake.set}
              />
            ) : (
              <p className="m-0 py-2 text-[0.9rem] text-ink-soft">Keeping the screen on needs a newer phone update.</p>
            )}
          </div>
          <TextSizes />
        </div>
      </Card>
      {unlocked ? (
        <Card title="Owner view">
          <p className="mt-0 mb-4 text-ink">Unlocked by <strong>{who}</strong> on this tablet. It locks by itself after 10 minutes without a tap.</p>
          <Btn kind="dark" onClick={onSignOut}><IconLock size={18} stroke={1.6} aria-hidden="true" /> Lock now</Btn>
        </Card>
      ) : (
        <Card title="Signed in">
          <p className="mt-0 mb-4 text-ink">You're <strong>{who}</strong> ({role === "owner" ? "owner" : "kitchen staff"}). Your name goes next to each change you make.</p>
          <details className="mb-4 rounded-xl bg-paper px-4 py-3 text-[0.98rem] text-ink">
            <summary className="flex cursor-pointer items-center gap-2 font-semibold"><IconDeviceMobile size={20} stroke={1.6} aria-hidden="true" /> Put this app on the home screen</summary>
            <p className="mt-3 mb-1"><strong>iPhone (Safari):</strong> tap the Share button, then “Add to Home Screen”.</p>
            <p className="m-0"><strong>Android (Chrome):</strong> tap ⋮ at the top right, then “Add to Home screen” or “Install app”.</p>
          </details>
          <Btn kind="light" onClick={signOut}><IconLogout size={18} stroke={1.6} aria-hidden="true" /> Sign out</Btn>
        </Card>
      )}
    </>
  );
}

/** Bigger words, on this device */
function TextSizes() {
  const [size, setSize] = useTextSize();
  return (
    <div className="pt-4">
      <p id="text-size" className="m-0 mb-2.5 text-[1rem] font-medium text-ink">Text size</p>
      <div role="radiogroup" aria-labelledby="text-size" className="flex flex-wrap gap-2">
        {TEXT_SIZES.map((t, i) => (
          <button key={t.value} type="button" role="radio" aria-checked={size === t.value} onClick={() => setSize(t.value)}
            className={cn("min-h-12 flex-1 cursor-pointer rounded-xl border border-ink/20 bg-white px-2 font-semibold text-ink focus-visible:outline-3 focus-visible:outline-gold-ink", size === t.value && "border-ink bg-ink text-cream")}
            style={{ fontSize: ["16px", "19px", "22px"][i] }}>
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}
