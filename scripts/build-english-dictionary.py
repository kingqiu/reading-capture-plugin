#!/usr/bin/env python3
"""Build the bundled English–Chinese dictionary from a pinned ECDICT snapshot.

Download ecdict.csv from:
https://raw.githubusercontent.com/skywind3000/ECDICT/39cfb9672c0906b63569e0453c2e6abfb9ab182a/ecdict.csv

Then run: python3 scripts/build-english-dictionary.py /path/to/ecdict.csv
The generated gzip contains word, phonetic, translation and lemma TSV fields.
ECDICT's license accompanies the generated asset in plugin/.
"""

import argparse
import csv
import gzip
import hashlib
from pathlib import Path
import re
import shutil
import tempfile


SOURCE_SHA256 = "d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc"
TERM = re.compile(r"[a-z]+(?:[ '-][a-z]+)*\Z")
HAN = re.compile(r"[\u3400-\u9fff]")
OUTPUT = Path(__file__).resolve().parents[1] / "plugin" / "english-dictionary.tsv.gz"


def key(value):
    return value.lower().replace("’", "'").strip()


def tsv_field(value):
    return value.replace("\t", " ").replace("\r", "").replace("\n", r"\n").strip()


def read_entries(source):
    entries = {}
    aliases = {}
    with source.open(encoding="utf-8-sig", newline="") as source_file:
        for row in csv.DictReader(source_file):
            word = key(row["word"])
            if len(word) > 64 or not TERM.fullmatch(word):
                continue
            forms = dict(part.split(":", 1) for part in row["exchange"].split("/") if ":" in part)
            lemma = key(forms.get("0", ""))
            if lemma == word or not TERM.fullmatch(lemma):
                lemma = ""
            definition = tsv_field(row["translation"])
            if HAN.search(definition):
                entry = (tsv_field(row["phonetic"]), definition, lemma)
                # Prefer the generic lowercase spelling when there is a case collision.
                if word not in entries or row["word"] == word:
                    entries[word] = entry
                for form, inflected in forms.items():
                    if form in {"p", "d", "i", "3", "r", "t", "s"}:
                        inflected = key(inflected)
                        if inflected != word and len(inflected) <= 64 and TERM.fullmatch(inflected):
                            aliases.setdefault(inflected, set()).add(lemma or word)
    for inflected, lemmas in aliases.items():
        if len(lemmas) == 1 and inflected not in entries:
            lemma = next(iter(lemmas))
            if lemma in entries:
                entries[inflected] = ("", "", lemma)
    return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    source = parser.parse_args().source
    checksum = hashlib.sha256()
    with source.open("rb") as data:
        for block in iter(lambda: data.read(1024 * 1024), b""):
            checksum.update(block)
    if checksum.hexdigest() != SOURCE_SHA256:
        parser.error("ecdict.csv does not match the documented snapshot")
    entries = read_entries(source)
    with tempfile.TemporaryFile() as buffer:
        with gzip.GzipFile(filename="", mode="wb", fileobj=buffer, compresslevel=6, mtime=0) as packed:
            for word in sorted(entries):
                packed.write(("\t".join((word, *entries[word])) + "\n").encode("utf-8"))
        buffer.seek(0)
        with OUTPUT.open("wb") as output:
            shutil.copyfileobj(buffer, output)
    print(f"{len(entries)} entries, {OUTPUT.stat().st_size:,} compressed bytes")


if __name__ == "__main__":
    main()
