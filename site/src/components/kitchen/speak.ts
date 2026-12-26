/* Reading out loud with the voice that's already on the phone or computer: no service, and nothing is sent anywhere. */
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance === "function";

export function hush() {
  if (canSpeak()) window.speechSynthesis.cancel();
}

export function speak(text: string, onEnd: () => void) {
  hush();
  const u = new SpeechSynthesisUtterance(text);
  // Only a voice that lives on the device
  const voices = window.speechSynthesis.getVoices().filter((v) => v.localService && v.lang.startsWith("en"));
  const voice = voices.find((v) => v.default) ?? voices[0];
  if (voice) u.voice = voice;
  u.lang = "en-US";
  u.rate = 0.95;
  u.onend = onEnd;
  u.onerror = onEnd;
  window.speechSynthesis.speak(u);
}
