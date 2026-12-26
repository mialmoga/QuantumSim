#!/usr/bin/env python3
"""
06-offline_list.py
Genera offline-files.json: la lista de archivos que QSim guarda para
funcionar sin internet.

Uso (desde cualquier carpeta):
    python DOCS/tools/06-offline_list.py

Correrlo antes de subir cambios. Si se olvida, con internet todo sigue
funcionando y actualizado; solo la copia sin internet puede quedar atrasada.
"""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# En orden de descarga: primero lo indispensable
INCLUDE = [
    'index.html', 'app.js', 'QuantumView.html', 'site.webmanifest',
    'Sala.html', 'css', 'lib/three', 'lib/qr', 'lib/inter', 'js', 'data', 'clases', 'src', 'ShaderLab',
]
# Fuera: solo desarrollo, formatos de fuente repetidos.
# MediaPipe (18 MB) tampoco va: se guarda al usar los gestos por primera vez.
SKIP_DIRS = {'materials_ml', 'material_params', 'exports', '_mo_atlas'}
SKIP_EXT  = {'.zip', '.ttf', '.woff', '.md', '.py', '.txt'}
HEAVY_EXT = {'.bin', '.woff2', '.svg'}

files = []
for item in INCLUDE:
    p = ROOT / item
    for f in ([p] if p.is_file() else sorted(p.rglob('*'))):
        rel = f.relative_to(ROOT)
        if not f.is_file() or f.suffix in SKIP_EXT or SKIP_DIRS & set(rel.parts) \
           or any(x.startswith('.') for x in rel.parts):
            continue
        data = f.read_bytes()
        files.append([rel.as_posix(), len(data), hashlib.sha1(data).hexdigest()[:8]])

files.sort(key=lambda f: Path(f[0]).suffix in HEAVY_EXT)   # estable: lo pesado al final

out = ROOT / 'offline-files.json'
body = ',\n'.join(json.dumps(f, ensure_ascii=False) for f in files)
out.write_text('{"files":[\n' + body + '\n]}\n', encoding='utf-8')
print(f'{out.name}: {len(files)} archivos, {sum(f[1] for f in files)/1e6:.1f} MB')
