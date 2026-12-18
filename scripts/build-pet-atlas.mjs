// Rebuilds the pet motion atlases from the hand-drawn concept sheets. Run after
// touching the concept art: `npm run build:pets`.
//
//   assets/pets/src/<pet>-motion-sprites.png  (concept sheet, build input only)
//     -> assets/pets/src/<pet>-motion-atlas.png  (exact PNG master, checked by the tests)
//     -> assets/pets/<pet>-motion-atlas.webp     (what the app loads; scripts/convert-pet-images.py)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { encodePNG } from './lib/png.mjs';
import { buildPetAtlas, PET_SOURCE_LAYOUT } from './lib/pet-sprite-slicer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const masters = path.join(root, 'assets', 'pets', 'src');

for (const [pet, layout] of Object.entries(PET_SOURCE_LAYOUT)) {
  const source = path.join(masters, `${pet}-motion-sprites.png`);
  const target = path.join(masters, `${pet}-motion-atlas.png`);
  const { atlas, cellWidth, cellHeight } = buildPetAtlas(source, layout);
  fs.writeFileSync(target, encodePNG(atlas));
  console.log(`${pet}: ${atlas.width}x${atlas.height} atlas, cell ${cellWidth}x${cellHeight}`);
}

// The browser gets WebP. Node has no WebP encoder, so Pillow does it (python3 -m pip install Pillow).
const webp = spawnSync('python3', [path.join(root, 'scripts', 'convert-pet-images.py')], { stdio: 'inherit' });
if (webp.status !== 0) {
  console.error('WebP encoding failed: run `python3 scripts/convert-pet-images.py` (needs Pillow).');
  process.exit(webp.status || 1);
}
