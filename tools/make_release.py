"""Zips the project for handing to someone else, without the maps on this computer.

Whoever gets it is asked to download their first map when they start it (npm install, npm run dev).

Run:  python tools/make_release.py [output.zip]   (default: citymap_release.zip next to the project folder)
"""
import os
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '..', 'citymap_release.zip'))
# downloaded maps and their backups, caches, and things npm and Python make again
SKIP_PATHS = {'public/maps', 'map_backups', 'tools/.cache', 'dist', 'citymap_public', '3dmodel'}
SKIP_NAMES = {'node_modules', '__pycache__', '.venv', '.claude', '.git'}

count = 0
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
    for folder, dirs, files in os.walk(ROOT):
        rel = os.path.relpath(folder, ROOT).replace('\\', '/')
        rel = '' if rel == '.' else rel + '/'
        dirs[:] = [d for d in dirs if d not in SKIP_NAMES and rel + d not in SKIP_PATHS]
        for name in files:
            path = os.path.join(folder, name)
            if path != OUT and not name.startswith('.env'):
                z.write(path, rel + name)
                count += 1
print(f'{OUT}: {count} files, {os.path.getsize(OUT) / 1e6:.1f} MB')
