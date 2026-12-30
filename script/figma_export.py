#!/usr/bin/env python3
"""Figma to Excel + XML. Needs only Python 3, nothing to install.
Run:  python3 figma_export.py

X / Y / Width / Height follow Figma's Design panel:
  - measured from the nearest parent frame (groups are skipped)
  - rotated layers: X / Y of the outer box, Width / Height of the layer itself
  - a top-level screen is the starting corner, so it shows 0, 0
"""
import getpass
import json
import os
import re
import urllib.error
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

COLS = ["Page", "Screen", "Parent frame", "Layer name", "Type",
        "X", "Y", "Width", "Height", "Node ID"]
WIDTHS = [18, 26, 26, 30, 16, 11, 11, 11, 11, 18]
FRAMES = {"FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE", "SECTION"}
API = "https://api.figma.com/v1/files/"


def file_key(link):
    m = re.search(r"figma\.com/(?:design|file|proto|board)/([A-Za-z0-9]+)"
                  r"(?:/branch/([A-Za-z0-9]+))?", link)
    return (m.group(2) or m.group(1)) if m else link


def get(url, token):
    req = urllib.request.Request(url, headers={"X-Figma-Token": token})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.load(r)


def fetch(key, token):
    """geometry=paths adds rotation data. Very big files can refuse it."""
    try:
        return get(API + key + "?geometry=paths", token)
    except urllib.error.HTTPError as e:
        if e.code not in (400, 413, 500, 502, 503, 504):
            raise
        print("File is large, retrying without rotation data "
              "(rotated layers may differ slightly from Figma)...")
        return get(API + key, token)


def measure(node):
    """Canvas position and size of a layer, or None."""
    box = node.get("absoluteBoundingBox")
    if not box:
        return None
    size = node.get("size") or {"x": box["width"], "y": box["height"]}
    return box["x"], box["y"], size["x"] or 0, size["y"] or 0


def num(v):
    v = round(v, 2)
    return int(v) if v == int(v) else v


def collect(doc, nested):
    rows = []

    def walk(node, page, screen, parent, depth):
        if node.get("visible") is False:
            return
        m = measure(node)
        is_frame = node["type"] in FRAMES
        if depth == 1:
            screen = node["name"]
        if m:
            x, y, w, h = m
            if parent:
                x, y = x - parent[1], y - parent[2]
            elif is_frame:
                x = y = 0
            rows.append([page, screen, parent[0] if parent else "(canvas)",
                         node["name"], node["type"],
                         num(x), num(y), num(w), num(h), node["id"]])
            if is_frame:
                parent = (node["name"], m[0], m[1])
        if nested or depth < 2:
            for c in node.get("children", []):
                walk(c, page, screen, parent, depth + 1)

    for page in doc["children"]:
        for child in page.get("children", []):
            walk(child, page["name"], None, None, 1)
    return rows


def clean(s):
    return re.sub("[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]", "", str(s))


def write_xlsx(rows, path):
    def cell(c, r, v, style):
        ref = "%s%d" % (chr(65 + c), r)
        if isinstance(v, (int, float)):
            return '<c r="%s"><v>%s</v></c>' % (ref, v)
        return ('<c r="%s" s="%d" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>'
                % (ref, style, escape(clean(v))))

    body = "".join('<row r="%d">%s</row>' % (
        r, "".join(cell(c, r, v, 1 if r == 1 else 0) for c, v in enumerate(row)))
        for r, row in enumerate([COLS] + rows, 1))
    cols = "".join('<col min="%d" max="%d" width="%d" customWidth="1"/>' % (i, i, w)
                   for i, w in enumerate(WIDTHS, 1))
    ref = "A1:%s%d" % (chr(64 + len(COLS)), len(rows) + 1)
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    pkg = "http://schemas.openxmlformats.org/package/2006/"
    ct = "application/vnd.openxmlformats-officedocument.spreadsheetml."
    files = {
        "[Content_Types].xml": head + '<Types xmlns="%scontent-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="%ssheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="%sworksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="%sstyles+xml"/></Types>' % (pkg, ct, ct, ct),
        "_rels/.rels": head + '<Relationships xmlns="%srelationships"><Relationship Id="rId1" '
        'Type="%s/officeDocument" Target="xl/workbook.xml"/></Relationships>' % (pkg, rel),
        "xl/workbook.xml": head + '<workbook xmlns="%s" xmlns:r="%s"><sheets>'
        '<sheet name="Figma shapes" sheetId="1" r:id="rId1"/></sheets></workbook>' % (main, rel),
        "xl/_rels/workbook.xml.rels": head + '<Relationships xmlns="%srelationships">'
        '<Relationship Id="rId1" Type="%s/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="%s/styles" Target="styles.xml"/></Relationships>' % (pkg, rel, rel),
        "xl/styles.xml": head + '<styleSheet xmlns="%s"><fonts count="2">'
        '<font><sz val="11"/><name val="Calibri"/></font>'
        '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
        '<fills count="3"><fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FF217346"/></patternFill></fill></fills>'
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
        '</cellXfs></styleSheet>' % main,
        "xl/worksheets/sheet1.xml": head + '<worksheet xmlns="%s"><sheetViews>'
        '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" '
        'state="frozen"/></sheetView></sheetViews><cols>%s</cols><sheetData>%s</sheetData>'
        '<autoFilter ref="%s"/></worksheet>' % (main, cols, body, ref),
    }
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in files.items():
            z.writestr(name, text)


def write_xml(rows, path):
    root = ET.Element("figma")
    for row in rows:
        s = ET.SubElement(root, "shape")
        for col, v in zip(COLS, row):
            ET.SubElement(s, col.replace(" ", "_").lower()).text = clean(v)
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)


def main():
    link = input("Paste Figma file link: ").strip()
    token = getpass.getpass("Paste Figma token (it stays invisible): ").strip()
    nested = input("Include all nested layers? (y/n): ").strip().lower().startswith("y")
    print("Reading the design...")
    try:
        data = fetch(file_key(link), token)
    except urllib.error.HTTPError as e:
        why = {403: "Token is wrong, expired, or has no File content: Read-only access.",
               404: "File not found. Check the link and that you can open the file.",
               429: "Too many requests. Wait a few minutes and try again."}
        raise SystemExit("Error %d: %s" % (e.code, why.get(e.code, e.reason)))
    except OSError as e:
        raise SystemExit("Cannot reach api.figma.com (network blocked?): %s" % e)

    rows = collect(data["document"], nested)
    home = os.path.expanduser("~")
    xlsx = os.path.join(home, "figma_export.xlsx")
    xml = os.path.join(home, "figma_export.xml")
    try:
        write_xlsx(rows, xlsx)
        write_xml(rows, xml)
    except PermissionError:
        raise SystemExit("Close figma_export.xlsx first, then run this again.")
    print("Done! %d shapes from '%s'\n  %s\n  %s" % (len(rows), data.get("name", ""), xlsx, xml))


if __name__ == "__main__":
    main()
