// WordBlend hand-in (Node 22+, standard library only).
//
// The game is the static files in game/ (game/index.html and its scripts, no
// library and no network request). This program hands it in: it copies game/
// and screenshots/ from beside this file to /output and writes
// /output/dossier.json, the summary the judge reads, with the vendored
// make.fun library.
//
// Run it locally with:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output.

import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  type DossierCaps,
} from "./vendor/makefun-game.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// Fail fast with a clear message when the game page itself is missing, rather
// than copying a broken tree and only learning about it from the dossier.
if (!existsSync(join(here, "game", "index.html"))) {
  console.error("main.ts: game/index.html is missing (the page a browser opens, at game/'s root)");
  process.exitCode = 1;
  process.exit(1);
}

// Copy the game and its screenshots into the output directory.
mkdirSync(out, { recursive: true });
cpSync(join(here, "game"), join(out, "game"), { recursive: true });
mkdirSync(join(out, "screenshots"), { recursive: true });
if (existsSync(join(here, "screenshots"))) {
  cpSync(join(here, "screenshots"), join(out, "screenshots"), { recursive: true });
}

// The scorer's own caps: at most 4 screenshots of 256 KiB each, at most 993
// files or 48 MiB under game/, no path under game/ over 1000 bytes, and a
// dossier of at most 160 KiB of text.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  // buildDossier returns the dossier as bytes; decode it to text first —
  // JSON.parse on the raw bytes would read their comma-joined values.
  const dossierBytes = buildDossier(out, caps);
  const dossierText = Buffer.from(dossierBytes).toString("utf8");
  writeFileSync(join(out, "dossier.json"), dossierText);
  const size = Buffer.byteLength(dossierText);
  const imageCount = (JSON.parse(dossierText) as { images?: unknown[] }).images?.length ?? 0;
  console.log(
    `main.ts: dossier.json written (${size.toLocaleString("en-US")} bytes, ` +
      `${imageCount} screenshot${imageCount === 1 ? "" : "s"}), ` +
      `game/ and screenshots/ copied to ${out} (dossier caps: ` +
      `${DOSSIER_MAX_IMAGES} images / ${DOSSIER_MAX_BYTES.toLocaleString("en-US")} bytes max)`,
  );
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: no dossier.json written: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
