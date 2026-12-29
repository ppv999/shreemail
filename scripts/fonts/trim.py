"""Makes the small Archivo and Newsreader files in artifacts/mail-app/src/fonts.

They keep every letter, but only the weights and widths the app uses, and the
characters of plain English come in a file of their own that loads first.
Both fonts are under the OFL and reserve no name, so a changed copy may keep it.

  pip install fonttools brotli
  python trim.py <folder with the Fontsource originals> <folder for the result>
"""
import os
import sys
import tempfile

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

BASIC = {*range(0x20, 0x7F), 0xA0, 0xA9, 0xB7, 0xD7, 0x2013, 0x2014, 0x2018,
         0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x20AC, 0x2191, 0x2193, 0x2212}
FONTS = {
    "archivo-latin-standard-normal": {"wght": (400, 800), "wdth": (100, 125)},
    "newsreader-latin-standard-normal": {"wght": (400, 700)},
}

source, target = sys.argv[1:]
for name, limits in FONTS.items():
    with tempfile.TemporaryDirectory() as work:
        whole = os.path.join(work, "font.ttf")
        font = TTFont(os.path.join(source, name + ".woff2"))
        font = instancer.instantiateVariableFont(font, limits)
        font.flavor = None
        font.save(whole)
        for part, wanted in {"basic": BASIC, "more": None}.items():
            font = TTFont(whole)
            options = subset.Options(layout_features=["*"], name_IDs=["*"], notdef_outline=True)
            job = subset.Subsetter(options)
            job.populate(unicodes=wanted or font.getBestCmap())
            job.subset(font)
            font.flavor = "woff2"
            path = os.path.join(target, name.replace("latin", "latin-" + part) + ".woff2")
            font.save(path)
            print(os.path.basename(path), os.path.getsize(path))
