# /// script
# dependencies = ["brotli==1.2.1", "fonttools==4.69.1"]
# ///
"""Create the font resources of the native Android interface.

The WebView interface uses the WOFF2 files of the @fontsource-variable packages,
which split each family by script. Android reads neither WOFF2 nor several files
as one family, so this takes the same families from the Google Fonts repository
that Fontsource builds from, and keeps the characters of those packages.

Usage: uv run _scripts/android/fonts.py [file name ...]
"""

import hashlib
import io
from pathlib import Path
import re
import sys
import urllib.parse
import urllib.request

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "android/app/src/nativeUi/res/font"
# Update the commit together with the checksums.
REVISION = "ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9"
SOURCE = f"https://raw.githubusercontent.com/google/fonts/{REVISION}/ofl/"
# The scripts of the interface's languages that these families cover, and "extra",
# which has punctuation and symbols of no script. Android draws the rest, such as
# the many scripts of Google Sans, with its own fonts.
SCRIPTS = ("latin", "latin-ext", "vietnamese", "cyrillic", "cyrillic-ext", "greek", "greek-ext", "extra")
# What browsers apply by default, and tabular figures for values that change in place.
FEATURES = ("calt", "ccmp", "clig", "kern", "liga", "locl", "mark", "mkmk", "rlig", "tnum")
# Weights below regular are never used. Bold Text asks for up to 900.
MIN_WEIGHT = 400

# Resource name: Fontsource package, path in the repository, SHA-256, fixed axes
VARIABLE_FONTS = {
    "geist": ("geist", "geist/Geist[wght].ttf", "73894e0448cae90a92b6c2f8732b7bb9acb7b94c418bff559dad4a18e1de9659", {}),
    "figtree": ("figtree", "figtree/Figtree[wght].ttf", "26ad3db9b31ff7dde67a91ff515d022d2f495cd506590699cf264f0bfe6fb714", {}),
    "source_sans_3": ("source-sans-3", "sourcesans3/SourceSans3[wght].ttf", "042fe2cc0b933e328410d7acbd0aa6a1873dca5aef81875f4bc214b08825c7b9", {}),
    "ibm_plex_sans": ("ibm-plex-sans", "ibmplexsans/IBMPlexSans[wdth,wght].ttf", "3b031aa4216174205bd8471f88a49b91f093169e9e87bd5262242bc5967fe2e3", {"wdth": 100}),
    "inter": ("inter", "inter/Inter[opsz,wght].ttf", "29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031", {"opsz": 14}),
    "manrope": ("manrope", "manrope/Manrope[wght].ttf", "3ae11c49db0455a3cc33e37d380f20fdb8c7f8b41dc07625c177e3d87a9d6ae6", {}),
    "plus_jakarta_sans": ("plus-jakarta-sans", "plusjakartasans/PlusJakartaSans[wght].ttf", "89b3fb38aa0d275d7a731d0d817a4f1622b316b4d7fbdedcf02ee9099ff68bc8", {}),
    "google_sans": ("google-sans", "googlesans/GoogleSans[GRAD,opsz,wght].ttf", "d0a87d835a944b8b40d0e82a5651bb59ab97b936a2aeed5946eb57e7b2a3a90a", {"GRAD": 0, "opsz": 18}),
}
# Files of the WebView interface that only need another container.
STATIC_FONTS = {
    "roboto": "Roboto-Regular.ttf",
    "libron": "libron/Libron-Regular.woff2",
    "libron_italic": "libron/Libron-Italic.woff2",
    "libron_bold": "libron/Libron-Bold.woff2",
    "libron_bold_italic": "libron/Libron-BoldItalic.woff2",
}


def download(path, checksum):
    with urllib.request.urlopen(SOURCE + urllib.parse.quote(path), timeout=60) as response:
        data = response.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != checksum:
        raise SystemExit(f"{path} has SHA-256 {digest}, expected {checksum}")
    return TTFont(io.BytesIO(data))


def characters(package):
    css = (ROOT / f"node_modules/@fontsource-variable/{package}/index.css").read_text()
    ranges = dict(re.findall(rf"/{package}-([a-z-]+)-wght-normal\.woff2.*?unicode-range: ([^;]+);", css, re.DOTALL))
    # General punctuation, which some packages list only for other scripts, such as Arabic.
    result = set(range(0x2000, 0x2070))
    for script in SCRIPTS:
        for part in ranges.get(script, "").replace("U+", "").split(","):
            if part:
                start, _, end = part.partition("-")
                result.update(range(int(start, 16), int(end or start, 16) + 1))
    return result


def limit_axes(font, fixed):
    weight = next(axis for axis in font["fvar"].axes if axis.axisTag == "wght")
    return instancer.instantiateVariableFont(font, {**fixed, "wght": (MIN_WEIGHT, MIN_WEIGHT, weight.maxValue)})


def keep(font, unicodes):
    options = subset.Options(
        layout_features=list(FEATURES), hinting=False, notdef_outline=True, glyph_names=False,
        # Copyright, names, version, license and its address
        name_IDs=[0, 1, 2, 3, 4, 5, 6, 13, 14, 25], name_languages=[0x409], drop_tables=["DSIG", "meta"],
    )
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)


def write(font, name):
    font.flavor = None
    # Keeps the output the same on each run.
    font.recalcTimestamp = False
    target = OUTPUT / f"{name}.ttf"
    font.save(target)
    print(f"{target.relative_to(ROOT)}: {len(font.getBestCmap())} characters, {target.stat().st_size // 1024} KiB")


def main(names):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, (package, path, checksum, fixed) in VARIABLE_FONTS.items():
        if not names or name in names:
            font = download(path, checksum)
            # The subsetter needs the variations of every glyph, which limiting the axes drops where they are empty.
            keep(font, characters(package))
            write(limit_axes(font, fixed), name)
    for name, path in STATIC_FONTS.items():
        if not names or name in names:
            font = TTFont(ROOT / "src/renderer/assets/font" / path)
            keep(font, font.getBestCmap().keys())
            write(font, name)


if __name__ == "__main__":
    main(sys.argv[1:])
