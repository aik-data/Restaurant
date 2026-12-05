/*
 * A photo picked or taken on the tablet, made smaller before it's sent: a JPEG at most `max`
 * pixels across (about 100 KB instead of several MB), as a data URL. The browser turns the
 * picture the right way up (its camera notes) as it draws it.
 */
export async function shrinkPhoto(file: File, max = 800): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't a photo.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error("That photo couldn't be opened. Try another one."));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This device can't make the photo smaller. Try another one.");
    ctx.fillStyle = "#fff"; // a see-through picture gets a white background, as a JPEG has none
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}
