#!/usr/bin/env python3
"""
Builds the list of addresses around Tehachapi the website suggests while a customer types
(site/src/lib/address-list.js) and where each one is (worker/src/address-places.js).

From: Kern County's own address points (public domain, by OpenAddresses), OpenStreetMap's road
names, and the addresses of local businesses (the county's list misses many of those), all as
Overture Maps publishes them, and the Census Bureau's ZIP code areas.
The county's street names are typed by hand ("TEHACHAPI BL", "ALPS"): the road next to the
house gives the missing "E" or "Dr".

Again, once or twice a year (needs internet; about a minute):
  pip install pyarrow shapely
  python3 site/scripts/build-addresses.py <a folder for the downloads>
"""
import collections, json, math, os, re, sys, urllib.request
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
TMP = sys.argv[1] if len(sys.argv) > 1 else "."
HOME = (35.1322, -118.4490)  # downtown Tehachapi
MILES = 25                    # the farthest delivery distance the owners can set
ZIPS = "https://raw.githubusercontent.com/OpenDataDE/State-zip-code-GeoJSON/master/ca_california_zip_codes_geo.min.json"
# The post office's town for each ZIP code out here (Golden Hills, Bear Valley and Stallion Springs are Tehachapi's)
TOWNS = {"93561": "Tehachapi", "93531": "Keene", "93518": "Caliente", "93501": "Mojave", "93203": "Arvin", "93560": "Rosamond",
         "93505": "California City", "93307": "Bakersfield", "93306": "Bakersfield", "93283": "Weldon", "93205": "Bodfish", "93240": "Lake Isabella", "93536": "Lancaster", "93241": "Lamont", "93252": "Maricopa", "93243": "Lebec"}

def fetch(theme, kind, columns, name):
    path = os.path.join(TMP, name)
    if not os.path.exists(path):
        s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"))
        last = sorted(f.path for f in s3.get_file_info(fs.FileSelector("overturemaps-us-west-2/release")))[-1]
        lat, lon = HOME
        box = [("xmin", ">", lon - .5), ("xmin", "<", lon + .5), ("ymin", ">", lat - .42), ("ymin", "<", lat + .42)]
        keep = None
        for side, way, at in box:
            f = pc.field("bbox", side)
            f = f > at if way == ">" else f < at
            keep = f if keep is None else keep & f
        pq.write_table(ds.dataset(f"{last}/theme={theme}/type={kind}/", filesystem=s3).to_table(filter=keep, columns=columns), path)
    return pq.read_table(path).to_pylist()

def miles(lat, lon):
    p = math.pi / 180
    h = math.sin((lat - HOME[0]) * p / 2) ** 2 + math.cos(HOME[0] * p) * math.cos(lat * p) * math.sin((lon - HOME[1]) * p / 2) ** 2
    return 7917.5 * math.asin(math.sqrt(h))

# ---- street names: (direction, name, kind of street), as the post office writes them ----
KINDS = {}
for short, words in {"Dr": "DR DRIVE", "Ct": "CT COURT CRT", "Rd": "RD ROAD", "St": "ST STREET", "Way": "WY WAY", "Ln": "LN LANE", "Ave": "AV AVE AVENUE", "Pl": "PL PLACE",
                     "Blvd": "BL BLVD BOULEVARD", "Cir": "CI CIR CIRCLE", "Trl": "TL TR TRL TRAIL", "Pkwy": "PW PKWY PARKWAY", "Ter": "TER TERRACE TE", "Loop": "LOOP LP", "Hwy": "HW HY HWY HIGHWAY"}.items():
    for w in words.split():
        KINDS[w] = short
WAYS = {"N": "N", "NORTH": "N", "S": "S", "SOUTH": "S", "E": "E", "EAST": "E", "W": "W", "WEST": "W"}

def read_street(text):
    """"E TEHACHAPI BL" -> ("E", "TEHACHAPI", "Blvd", "") ; None when it isn't a street"""
    t = re.sub(r"[^A-Z0-9/' -]", " ", text.upper().replace("’", "'").replace("–", "-"))
    t = re.sub(r"\s+", " ", t.replace("'", "").replace("-", " ")).strip()
    if text.strip().startswith((",", "0,", ".")) or not re.search(r"[A-Z]", t):
        return None
    if re.search(r"\bAKA\b|\bTHRU\b|\bMI NW OF\b", t): return None
    t = re.sub(r"^U (?=\S+ )", "", t)
    t = re.sub(r"^(14|58) (HWY|HW|HIGHWAY)$", r"HWY \1", t)
    m = re.match(r"(?:[NSEW] )?(\d+(?:ST|ND|RD|TH)) (?:STREET |ST )?(WEST|EAST) ST(?:REET)?$", t)
    if m: return ("", m[1], "St", WAYS[m[2]])  # "61ST WEST ST", "15TH STREET WEST ST"
    if re.fullmatch(r"[A-D] AVE?", t): t = "AVENUE " + t[0]
    m = re.search(r"\b(?:STATE )?(?:HIGHWAY|HWY|HW|ROUTE|SR|CA) (\d+)\b", t)
    if m:
        return ("", "HWY " + m[1], "", "")
    w = t.split()
    # The unit at the end of the street's name: "SHANNON CT U 17"
    for i in range(1, len(w) - 1):
        if w[i] in KINDS and re.fullmatch(r"(?:(?:U|UNIT|APT|STE|SP|SPC|NO)\s?)?\d+[A-Z]?|[A-D]", " ".join(w[i + 1:])):
            w = w[:i + 1]
            break
    before = after = kind = ""
    if len(w) > 1 and w[-1] in WAYS and len(w) > 2 and w[-2] in KINDS:
        after = WAYS[w.pop()]
    if len(w) > 1 and w[0] in WAYS and not (len(w) == 2 and w[1] in KINDS):
        before = WAYS[w.pop(0)]
    if len(w) > 1 and w[-1] in KINDS:
        kind = KINDS[w.pop()]
    if len(w) > 1 and w[0] == "MC": w[:2] = [w[0] + w[1]]
    if kind and len(w) > 1 and re.fullmatch(r"\d{2,}", w[-1]): w.pop()  # "BEAR MOUNTAIN 375 BL"
    if w[0] == "TEH": w[0] = "TEHACHAPI"
    if sorted(w) == ["CUMMINGS", "VALLEY"] and kind == "Blvd": w = ["VALLEY"]  # Valley Blvd's old name
    if w[:2] == ["TEHACHAPI", "WILLOW"]:  # "WILLOW SPR", "WILLOW SP GS", "WILLOW SPG"
        w, kind = ["TEHACHAPI", "WILLOW", "SPRINGS"], "Rd"
    w = ["SAINT" if x == "ST" else "MOUNT" if x == "MT" else "MOUNTAIN" if x in ("MTN", "MNT") else x for x in w]
    return (before, " ".join(w), kind, after)

def plain(name):
    return name.replace(" ", "")

def one_off(a, b):
    """The same word but for one letter (a slip of the keyboard)"""
    if min(len(a), len(b)) < 6 or abs(len(a) - len(b)) > 1 or a[0] != b[0] or re.search(r"\d", a + b):
        return False
    i = 0
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    return a[i + 1:] == b[i + 1:] or a[i:] == b[i + 1:] or a[i + 1:] == b[i:]

def written(s):
    before, name, kind, after = s
    words = []
    for w in name.split():
        if re.fullmatch(r"\d+(ST|ND|RD|TH)", w): w = w.lower()
        elif re.fullmatch(r"MC[A-Z]{3,}", w): w = "Mc" + w[2:].capitalize()
        elif w == "SAINT": w = "Saint"
        else: w = w.capitalize()
        words.append(w)
    return " ".join(x for x in [before, *words, kind, after] if x)

# ---- the roads ----
roads, shapes = [], []
for r in fetch("transportation", "segment", ["names", "class", "subtype", "geometry"], "roads.parquet"):
    if r["subtype"] != "road" or r["class"] in ("footway", "path", "cycleway", "steps", "bridleway", "motorway", "sidewalk"): continue
    names = [(r["names"] or {}).get("primary")] + [x["value"] for x in ((r["names"] or {}).get("rules") or [])]
    for n in {n for n in names if n and re.search(r"[A-Za-z]", n) and ";" not in n}:
        s = read_street(n)
        if s and s[1]:
            roads.append(s); shapes.append(wkb.loads(r["geometry"]))
tree = STRtree(shapes)
NEAR = .008  # about half a mile

def road_name(s, at):
    """The name of the road next to the house, when it's plainly the county's street"""
    close = sorted((shapes[i].distance(at), i) for i in tree.query(at.buffer(NEAR)))
    close = [(d, roads[i]) for d, i in close if d < NEAR]
    same = [(d, r) for d, r in close if plain(r[1]) == plain(s[1])]
    if not same:
        same = [(d, r) for d, r in close if d < .003 and one_off(plain(r[1]), plain(s[1])) and (r[2] == s[2] or not s[2])]
    fits = [(d, r) for d, r in same if r[2] == s[2] and (not s[0] or r[0] in ("", s[0]))]
    # Another kind of street only when there's no road of the county's kind, and it's right by the house
    pick = fits or [(d, r) for d, r in same if (not s[2] or d < .002) and (not s[0] or r[0] in ("", s[0]))]
    if not pick: return None
    r = pick[0][1]
    # Everyone there writes it "W Valley Blvd"; the map leaves out the W
    if (r[0], r[1], r[2]) == ("", "VALLEY", "Blvd") and -118.6 < at.x < -118.449 and at.y < 35.14: r = ("W", *r[1:])
    return (r[0] or s[0], r[1], r[2] or s[2], r[3] or s[3])

# ---- ZIP codes ----
path = os.path.join(TMP, "cazip.json")
if not os.path.exists(path): urllib.request.urlretrieve(ZIPS, path)
zips = [(f["properties"]["ZCTA5CE10"], shape(f["geometry"])) for f in json.load(open(path))["features"]]
zips = [(z, s) for z, s in zips if s.distance(Point(HOME[1], HOME[0])) < .6]
ziptree = STRtree([s for _, s in zips])
def zip_at(p):
    return zips[int(ziptree.nearest(p))][0]

# ---- the houses ----
count, found, left = collections.Counter(), collections.defaultdict(lambda: collections.defaultdict(list)), []
for r in fetch("addresses", "address", ["number", "street", "bbox", "sources"], "addresses.parquet"):
    lat, lon = (r["bbox"]["ymin"] + r["bbox"]["ymax"]) / 2, (r["bbox"]["xmin"] + r["bbox"]["xmax"]) / 2
    if miles(lat, lon) > MILES: continue
    number = re.sub(r"\s+", " ", (r["number"] or "").upper()).strip()
    number = re.sub(r" U$", "", number)  # "50253 U"
    s = read_street(r["street"] or "")
    if not s or not s[1] or not re.fullmatch(r"[1-9]\d{0,5}(?: ?[A-Z]| 1/2)?", number):
        count["not an address"] += 1; continue
    at = Point(lon, lat)
    road = road_name(s, at)
    count["the road's name" if road and road != s else "as it was" if road else "no such road near"] += 1
    if not road and not s[2] and not re.match(r"HWY |AVENUE [A-Z]\b|AVENUE OF |(?:\w+ )+(?:EAST|WEST)$", s[1]): left.append((number, r["street"])); continue
    found[(road or s, zip_at(at))][number].append((lat, lon))

print(dict(count), "left out:", len(left), collections.Counter(x[1] for x in left).most_common(30))

# Streets with no houses on the county's list: the road alone (a house number typed goes in front of it)
known = {(plain(s[1]), z) for s, z in found}
bare = collections.defaultdict(list)
for s, g in zip(roads, shapes):
    p = g.interpolate(.5, normalized=True)
    if miles(p.y, p.x) > MILES or s[2] in ("", "Trl", "Hwy") or len(s[1].split()) > 3 or re.match(r"\d+$", s[1]): continue
    z = zip_at(p)
    if (plain(s[1]), z) not in known: bare[(s, z)].append((p.y, p.x))
for k, pts in bare.items(): found[k]; found[k][""] = pts

# Businesses whose address isn't on the county's list: on a street that is, and by that street
homes = {(n, plain(s[1]), z) for (s, z), h in found.items() for n in h}
unknown = collections.defaultdict(dict)
for b in fetch("places", "place", ["addresses", "bbox", "confidence"], "places.parquet"):
    a = (b["addresses"] or [{}])[0]
    m = re.match(r"([1-9]\d{0,5}) ([^,#]+)", a.get("freeform") or "")
    if not m or (b["confidence"] or 0) < .6: continue
    w = re.split(r"\b(?:ste|suite|unit|apt|bldg|building|spc|space|pmb|po box)\b", m[2], flags=re.I)[0].replace(".", " ").split()
    while w and len(w) > 2 and w[-1].upper() not in KINDS and w[-2].upper() in KINDS and not re.match(r"(?i)h(igh)?wa?y$|ave(nue)?$", w[-2]): w.pop()
    s = read_street(" ".join(w))
    lat, lon = (b["bbox"]["ymin"] + b["bbox"]["ymax"]) / 2, (b["bbox"]["xmin"] + b["bbox"]["xmax"]) / 2
    if not s or not s[1] or miles(lat, lon) > MILES: continue
    at = Point(lon, lat)
    z, road = zip_at(at), road_name(s, at)
    if not road and s[2] and (a.get("postcode") or "")[:5] == z: unknown[(s, z)][m[1]] = (lat, lon)
    if not road or (a.get("postcode") or z)[:5] != z or (m[1], plain(road[1]), z) in homes: continue
    found[(road, z)].pop("", None)
    found[(road, z)][m[1]].append((lat, lon)); count["businesses"] += 1
# A street neither the county nor the map has, when more than one business gives it ("Enterprise Way")
for k, h in unknown.items():
    if len(h) > 1 and len(k[0][1]) > 1 and k not in found:
        for n, p in h.items(): found[k][n].append(p); count["businesses"] += 1
        print("a street of their own:", written(k[0]), k[1], sorted(h))
print(count["businesses"], "businesses added")

# "E TUCKER RD" twice among fifty "TUCKER RD": the same street, written another way
def close_to(h, p):
    return min((math.hypot((a - p[0]) * 69, (b - p[1]) * 56.5) for v in h.values() for a, b in v), default=9)
for (s, z), h in sorted(found.items(), key=lambda x: len(x[1])):
    if len(h) > 3 or "" in h: continue
    twins = [k for k in found if k != (s, z) and k[1] == z and k[0][1:3] == s[1:3] and len(found[k]) >= 8 and not (k[0][0] and s[0])]
    for n, pts in list(h.items()):
        k = min(twins, key=lambda k: close_to(found[k], pts[0]), default=None)
        if k and close_to(found[k], pts[0]) < .25: found[k].setdefault(n, []).extend(h.pop(n)); count["twins"] += 1
    if not h: del found[(s, z)]

def middle(pts):
    m = sorted(pts)[len(pts) // 2]
    return [round((m[0] - 35) * 1e4), round((m[1] + 118) * 1e4)]  # to about 30 feet

def by_number(n):
    return (int(re.match(r"\d+", n)[0]) if n else 0, n)

streets, places, towns = [], [], []
for (s, z) in sorted(found, key=lambda k: (written(k[0]), k[1])):
    town = f"{TOWNS[z]}, CA {z}" if z in TOWNS else None
    if not town: print("no town for", z, len(found[(s, z)])); continue
    if town not in towns: towns.append(town)
    houses = found[(s, z)]
    numbers = sorted(houses, key=by_number)
    # How far the street is (tenths of a mile): nearer ones are suggested first
    lat, lon = sorted(p for h in houses.values() for p in h)[sum(map(len, houses.values())) // 2]
    streets.append([written(s), towns.index(town), round(miles(lat, lon) * 10), " ".join(n.replace(" ", "_") for n in numbers)])
    places.append([v for n in numbers for v in middle(houses[n])])
print(len(streets), "streets,", sum(len(x[3].split()) for x in streets), "houses,", towns)

def save(path, what, data):
    text = json.dumps(data, separators=(",", ":"))
    assert "'" not in text and "\\" not in text
    open(os.path.join(ROOT, path), "w").write(f"/* {what} Made by site/scripts/build-addresses.py: don't edit it by hand. */\nexport const TEXT = '{text}';\n")

save("site/src/lib/address-list.js", "Addresses around Tehachapi: the towns, and each street as [name, town, tenths of a mile away, house numbers].", {"towns": towns, "streets": streets})
save("worker/src/address-places.js", "Where each address in site/src/lib/address-list.js is, in the same order: latitude - 35 and longitude + 118, times 10,000.", places)
