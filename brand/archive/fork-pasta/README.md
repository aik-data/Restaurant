# Perfetto brand kit

The fork-and-pasta "P" logo, final version (Dec 2026).

- `perfetto-brand-guide.pdf`: the 2-page usage guide (colours, fonts, clear space, sizes, don'ts). PNG copies: `brand-guide-p1.png`, `brand-guide-p2.png`.
- `mockups.png`: the logo on a sign, bag, box, cup, social profile and business cards.

## Files

| Folder | What | Use for |
|---|---|---|
| `logo/svg/` | Vector masters (20 files) | Print, signs, menus. Any size. |
| `logo/png/` | Transparent PNGs, 2 sizes each | Email, Word, Canva, slides |
| `web-icons/` | favicon.ico, 16/32/48, apple-touch-icon, 192/512, maskable, `site.webmanifest` | Website |
| `social/` | Profile 1080 (dark and light), cover 1640×624 | Facebook, Instagram |
| `clover/` | Receipt logo (pure black and white, 576 px wide), business logo 512 | Clover dashboard |

File names say the version: `symbol`, `logo` (with tagline), `wordmark` (no tagline), `stacked`;
then the background it's made for: `light-bg`, `dark-bg`, `black`, `white`, `gold`.
`small` files are a bolder cut of the symbol for 16–48 px.

## Colours

| Name | HEX | RGB |
|---|---|---|
| Ink | #0F0C0A | 15 12 10 |
| Cream | #F3EADC | 243 234 220 |
| Paper | #F5EEE3 | 245 238 227 |
| Gold | #D3AE6B | 211 174 107 |
| Gold ink | #87652A | 135 101 42 |
| Tomato | #A63A22 | 166 58 34 |

Fonts: Newsreader Italic (headlines, wordmark) and Hanken Grotesk (labels, tagline). Both free on Google Fonts.

## Website head tags (when the logo goes on the site)

```html
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#0F0C0A">
```

## Notes

- The forward lean is on purpose (it matches the italic).
- Do a trademark search before printing signs or registering the mark.
- SVG curves are finely sampled lines. A designer can redraw them as smooth Bézier curves in Illustrator if a printer asks.
