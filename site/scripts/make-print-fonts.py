"""
Makes the fonts the kitchen app prints with (src/assets/print-fonts): the website's own typefaces, one
plain TrueType file for each style, so the page on the screen and the PDF use the very same letters.
Only needed again if the website's fonts change:

    pip install fonttools brotli
    python scripts/make-print-fonts.py
"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools import subset

ROOT = Path(__file__).resolve().parent.parent / "src" / "assets"
# file: (from, settings); "display" is drawn finer, for big words
FONTS = {
    "display": ("newsreader-roman", {"wght": 320, "opsz": 60}),
    "display-italic": ("newsreader-italic", {"wght": 320, "opsz": 60}),
    "serif": ("newsreader-roman", {"wght": 400, "opsz": 11}),
    "serif-italic": ("newsreader-italic", {"wght": 400, "opsz": 13}),
    "sans": ("hanken-grotesk", {"wght": 450}),
    "sans-bold": ("hanken-grotesk", {"wght": 650}),
}
out = ROOT / "print-fonts"
out.mkdir(exist_ok=True)
for name, (source, at) in FONTS.items():
    font = instantiateVariableFont(TTFont(ROOT / "fonts" / f"{source}.woff2"), at, inplace=False)
    font.flavor = None
    opts = subset.Options(layout_features=["kern"], hinting=False, name_IDs=[0, 1, 2, 3, 4, 5, 6, 13, 14], notdef_outline=True)
    s = subset.Subsetter(opts)
    s.populate(unicodes=font.getBestCmap().keys())
    s.subset(font)
    # One height and depth for every program that reads it: the browser and the PDF set each line in the same place
    os2, hhea = font["OS/2"], font["hhea"]
    os2.sTypoAscender = os2.usWinAscent = hhea.ascent
    os2.sTypoDescender, os2.usWinDescent = hhea.descent, -hhea.descent
    os2.sTypoLineGap = hhea.lineGap = 0
    ps = "Perfetto" + "".join(w.title() for w in name.split("-"))
    for rec in font["name"].names:
        if rec.nameID in (1, 4, 6, 3):
            rec.string = ps
    font.save(out / f"{name}.ttf")
    print(name, (out / f"{name}.ttf").stat().st_size, hhea.ascent / font["head"].unitsPerEm, hhea.descent / font["head"].unitsPerEm, sorted(font.keys()))
