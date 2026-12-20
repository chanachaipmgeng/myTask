"""Convert ux-audit PNGs into the manual's WebP set (needs Pillow).

    node scripts/ux-audit.mjs --out=tmp/ux --persona=admin,member --viewports=desktop --themes=light --text
    (plus --themes=dark / --viewports=mobile for the dark/ and mobile/ shots)
    python scripts/place-manual-shots.py .

tmp/ux/<persona>/<viewport>-<theme>/<id>.png -> docs/manual-screenshots/[sub/]<id>.webp
  admin/desktop-light -> ./        admin/desktop-dark -> dark/
  admin/mobile-light  -> mobile/   member/desktop-light -> member/
Only files the two screen manuals reference are written.
"""
import re, sys, pathlib
from PIL import Image

root = pathlib.Path(sys.argv[1])
src = root / 'tmp' / 'ux'
dst = root / 'docs' / 'manual-screenshots'
manuals = [root / 'docs' / 'คู่มือหน้าจอ-ฉบับละเอียด.md', root / 'docs' / 'คู่มือการใช้งานหน้าจอ.md']
refs = set()
for m in manuals:
    refs |= set(re.findall(r'manual-screenshots/((?:dark/|mobile/|member/)?[a-z0-9-]+\.webp)', m.read_text(encoding='utf-8')))

folder = {'': 'admin/desktop-light', 'dark/': 'admin/desktop-dark', 'mobile/': 'admin/mobile-light', 'member/': 'member/desktop-light'}
written, missing = [], []
for ref in sorted(refs):
    sub = ref.split('/')[0] + '/' if '/' in ref else ''
    sid = ref.rsplit('/', 1)[-1][:-5]
    png = src / folder[sub] / f'{sid}.png'
    if not png.exists():
        missing.append(ref)
        continue
    out = dst / ref
    out.parent.mkdir(parents=True, exist_ok=True)
    im = Image.open(png).convert('RGB')
    if im.width > 1440:  # mobile shots are 2x; keep them readable but light
        im = im.resize((im.width // 2, im.height // 2), Image.LANCZOS)
    im.save(out, 'WEBP', quality=80, method=6)
    written.append(ref)
print('written', len(written))
print('missing', missing)
