/* How each state of a table looks, on the map and off it: a color and a picture, always with its word (lib/floor.js STATES) */
import { IconCalendarUser, IconCash, IconCheck, IconGlassFull, IconPrinter, IconUsers, type Icon } from "@tabler/icons-react";

export type StateName = "free" | "held" | "seated" | "print" | "next" | "sent" | "paid";
/** glow: the ring around the table; pill: the words under its number */
export const LOOK: Record<StateName, { glow: string; pill: string; ink: string; Icon: Icon | null }> = {
  free: { glow: "#FFFFFF", pill: "rgb(255 255 255 / .16)", ink: "#F3EADC", Icon: null },
  held: { glow: "#7DB4F2", pill: "#9CC7F7", ink: "#0C2440", Icon: IconCalendarUser },
  seated: { glow: "#EADFCB", pill: "#F3EADC", ink: "#1C1612", Icon: IconUsers },
  print: { glow: "#FF9A3D", pill: "#FFA64F", ink: "#2B1400", Icon: IconPrinter },
  next: { glow: "#B98CFF", pill: "#CBADFF", ink: "#230A4D", Icon: IconGlassFull },
  sent: { glow: "#62C985", pill: "#8ADBA5", ink: "#0B2A16", Icon: IconCheck },
  paid: { glow: "#FFD55C", pill: "#FFD55C", ink: "#2A1E00", Icon: IconCash },
};
