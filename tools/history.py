"""Archive distinct board artwork from Git, with the current checkout served live."""

import hashlib
import json
import re
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

from strip_debug import LAYERS, cut

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / 'history'
BOARD = re.compile(r'<!-- BOARD:BEGIN -->(.*?)<!-- BOARD:END -->', re.DOTALL)
VIEWBOX = re.compile(r'<svg\b[^>]*\bviewBox="([^"]+)"[^>]*>\s*<!-- BOARD:BEGIN -->')
ARTWORK = 'assets/rig.txt'
SERIAL = re.compile(r'\b(REV \d+\s*·\s*)?S/N [0-9A-F]{7,40}\b')
PART = re.compile(r'^P/N [0-9A-F]{7,40}$')
SELECTOR = re.compile(r'[.#][\w-]+')
BOARD_CSS = {token for name in ('style.css', 'server.css')
             for token in SELECTOR.findall((REPO / name).read_text(encoding='utf-8'))}


def git(*args):
    return subprocess.run(('git', '-C', str(REPO)) + args,
                          capture_output=True, text=True, check=True).stdout


def normalize_serial_bars(tag, attrs):
    if tag == 'rect' and attrs.get('fill') == 'rgba(10,20,23,0.72)' and attrs.get('height') == '6.2':
        if attrs.get('width') in ('0.6', '1.1'):
            attrs['width'] = 'bit'
    if attrs.get('fill') == 'rgba(147,161,161,0.22)':
        if tag == 'rect' and attrs.get('width') == '24.0' and attrs.get('height') in ('1.4', '2.8'):
            attrs['height'] = 'bit'
        if tag == 'path' and 'd' in attrs:
            attrs['d'] = re.sub(r'h24v(?:1\.4|2\.8)h-24Z', 'h24vBIT h-24Z', attrs['d'])


def normalize_mask(node, attrs):
    if not len(node) or attrs.get('maskUnits') != 'userSpaceOnUse':
        return
    bounds = {k: v for k, v in attrs.items() if k not in ('id', 'maskUnits')}
    if bounds.keys() != {'x', 'y', 'width', 'height'}:
        return
    if node[0].tag != 'rect' or node[0].attrib != dict(bounds, fill='#fff'):
        return
    if all(c.tag in ('path', 'rect') and c.get('fill') == '#000' and c.get('stroke', 'none') == 'none'
           and not {'style', 'filter', 'transform'} & c.attrib.keys() for c in node[1:]):
        for k in bounds:
            del attrs[k]


def normalize_tag_handle(node):
    if len(node) < 3:
        return
    arrow, label, ridges = node[-3:]
    if (ridges.get('d') == 'M96 179v10m4-10v10m4-10v10m4-10v10'
            and arrow.get('d') == 'M23 179l-6 5 6 5m-6-5h12'
            and label.text == 'ID TAG' and label.get('x') == '64' and label.get('font-size') == '11'
            and not any('transform' in child.attrib for child in node[-3:])):
        node[-3:] = [ridges, arrow, label]


def visual_nodes(node, selectors, stamp=False):
    classes = node.get('class', '').split()
    if (node.tag in ('title', 'desc', 'metadata') or 'stamp-alt' in classes
            or node.get('id') == 'service-tag-card'):
        return
    tag = 'g' if node.tag == 'a' else node.tag
    attrs = {k: v for k, v in node.items() if not k.startswith(('data-', 'aria-'))
             and k not in ('role', 'tabindex', 'target', 'rel', 'pointer-events')}
    if node.tag == 'a':
        attrs.pop('href', None)
    if 'id' in attrs and '#' + attrs['id'] not in selectors:
        del attrs['id']
    if classes:
        attrs.pop('class')
        styled = sorted(c for c in classes if '.' + c in selectors and c != 'blk' and not c.startswith('blk-'))
        if styled and node.get('class') not in ('decor psu-bay', 'pick psu', 'pick-body'):
            attrs['class'] = ' '.join(styled)
    if tag == 'mask':
        normalize_mask(node, attrs)
    if node.get('id') == 'service-tag':
        normalize_tag_handle(node)
    normalize_serial_bars(tag, attrs)
    if 'style' in attrs:
        style = [s.strip() for s in attrs.pop('style').split(';') if s.strip() and
                 not s.strip().startswith(('animation-', '--seat:', '--tag-order:'))]
        if style:
            attrs['style'] = ';'.join(style)
    grouped = tag != 'g' or bool(attrs)
    if grouped:
        text = ' '.join((node.text or '').split())
        if text:
            text = SERIAL.sub(lambda m: 'REV · S/N' if m[1] else 'S/N', text)
            if stamp:
                text = PART.sub('P/N', text)
        yield tag, sorted(attrs.items()), text
    for child in node:
        yield from visual_nodes(child, selectors, stamp or 'stamp' in classes)
        if child.tail and child.tail.strip():
            yield child.tail.strip()
    if grouped:
        yield '/'


def visual_key(body, view_box):
    digest = hashlib.sha256(view_box.encode())
    try:
        root = ET.fromstring(f'<svg>{body}</svg>')
    except ET.ParseError:
        digest.update(body.encode())
        return digest.digest()
    selectors = BOARD_CSS.union(re.findall(r'#[\w-]+', body))
    for style in root.iter('style'):
        selectors.update(SELECTOR.findall(style.text or ''))
    for item in visual_nodes(root, selectors):
        digest.update(repr(item).encode())
    return digest.digest()


def artwork_blob(sha):
    files = git('ls-tree', '--format=%(path)%x09%(objectname)', sha, '--', 'index.html', ARTWORK)
    blobs = dict(row.split('\t') for row in files.splitlines())
    return blobs.get(ARTWORK) or blobs.get('index.html')


def snapshot(blob):
    html = git('cat-file', 'blob', blob)
    match = BOARD.search(html)
    if not match:
        return None
    body = match[1].strip()
    for layer in LAYERS:
        body, _ = cut(body, layer)
    vb = VIEWBOX.search(html)
    view_box = vb[1] if vb else '-158 -12 1478 887'
    return body.strip(), view_box


def main():
    OUT.mkdir(exist_ok=True)
    log = git('log', '--topo-order', '--reverse', '--date=short', '--abbrev=7',
              '--format=%h%x09%ad%x09%s', 'HEAD').splitlines()
    commits = []
    for ordinal, line in enumerate(log, 1):
        sha, date, subject = line.split('\t', 2)
        commits.append(dict(sha=sha, date=date, subject=subject, ordinal=ordinal))

    live = commits.pop()
    live_board = snapshot(artwork_blob(live['sha']))
    if not live_board:
        raise ValueError('Missing live board')
    seen = {visual_key(*live_board)}
    blobs = set()
    archives = []
    for version in commits:
        blob = artwork_blob(version['sha'])
        if not blob or blob in blobs:
            continue
        blobs.add(blob)
        board = snapshot(blob)
        if not board:
            continue
        key = visual_key(*board)
        if archives and key in seen:
            continue
        seen.add(key)
        body, view_box = board
        name = f"{version['ordinal']}-{version['sha']}.svg"
        size = (OUT / name).write_bytes(body.encode())
        archives.append(dict(version, file=name, viewBox=view_box, size=size))

    versions = [*archives, live]
    keep = {v['file'] for v in archives}
    for old in OUT.glob('*.svg*'):
        if old.suffix in ('.svg', '.svgz') and old.name not in keep:
            old.unlink()
    (OUT / 'index.json').write_text(json.dumps(versions, ensure_ascii=False, indent=1), encoding='utf-8')
    total = sum(v['size'] for v in archives)
    print(f'{len(versions)} versions from {len(log)} commits, {total / 1024 / 1024:.1f} MiB archived')


if __name__ == '__main__':
    main()
