#!/usr/bin/env node
/**
 * Draws the app icon and splash images from the brand icon (#2070).
 *
 *   pnpm --filter @linkora/mobile icons
 *
 * The source is docs/design/logo/linkora-icon.svg. It is made of rounded
 * squares with a stroke and nothing else, so this draws exactly that shape and
 * needs no image library. Anything else in the file is an error rather than an
 * icon that is quietly missing a part.
 */
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const SOURCE = path.join(__dirname, "../../../docs/design/logo/linkora-icon.svg");
const OUT_DIR = path.join(__dirname, "../assets");
const SIZE = 1024;

/**
 * `art` is the width of the logo's 48-unit canvas, in pixels.
 * `background: null` is transparent; `mark` replaces the brand colours.
 *
 * Android masks an adaptive icon and only guarantees its middle 66 of 108
 * units, so that artwork is smaller than on the full-bleed icon.
 */
const IMAGES = {
  "icon.png": { art: 720, background: "#FFFFFF" },
  // iOS puts its own dark background behind this one.
  "icon-dark.png": { art: 720, background: null },
  // iOS colours this one from its brightness, so it is greyscale.
  "icon-tinted.png": { art: 720, background: "#000000", mark: ["#FFFFFF", "#B3B3B3"] },
  "adaptive-icon.png": { art: 576, background: null },
  "adaptive-icon-monochrome.png": { art: 576, background: null, mark: ["#FFFFFF", "#FFFFFF"] },
  "splash-icon.png": { art: 1024, background: null },
};

function parseLogo(svg) {
  const body = svg.replace(/<!--[\s\S]*?-->/g, "");
  const viewBox = /viewBox="0 0 (\d+) \1"/.exec(body);
  const tags = [...body.matchAll(/<([a-z]+)\b([^>]*)>/gi)].filter(([, tag]) => tag !== "svg");
  if (!viewBox || tags.length === 0 || tags.some(([, tag]) => tag !== "rect")) {
    throw new Error("Expected a square icon made of <rect> outlines only.");
  }
  const rects = tags.map(([, , attributes]) => {
    const read = (name) => {
      const value = new RegExp(`\\s${name}="([^"]+)"`).exec(attributes)?.[1];
      if (value === undefined) throw new Error(`A <rect> in the icon has no ${name}.`);
      return value;
    };
    return {
      x: Number(read("x")),
      y: Number(read("y")),
      width: Number(read("width")),
      height: Number(read("height")),
      radius: Number(read("rx")),
      strokeWidth: Number(read("stroke-width")),
      color: read("stroke"),
    };
  });
  return { units: Number(viewBox[1]), rects };
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** How much of the pixel around (x, y) the outline covers, from 0 to 1. */
function coverage(rect, x, y, scale) {
  const qx = Math.abs(x - rect.x - rect.width / 2) - rect.width / 2 + rect.radius;
  const qy = Math.abs(y - rect.y - rect.height / 2) - rect.height / 2 + rect.radius;
  const toEdge =
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rect.radius;
  const outside = (Math.abs(toEdge) - rect.strokeWidth / 2) * scale;
  return Math.min(1, Math.max(0, 0.5 - outside));
}

/**
 * The image's rows as PNG stores them: a filter byte, then RGB or RGBA.
 *
 * @param {ReturnType<typeof parseLogo>} logo
 * @param {{ art: number, background: string | null, mark?: string[] }} options
 */
function render(logo, { art, background, mark }) {
  const channels = background ? 3 : 4;
  const stride = 1 + SIZE * channels;
  const rows = Buffer.alloc(stride * SIZE);
  const scale = art / logo.units;
  const offset = (SIZE - art) / 2;
  const base = background ? rgb(background) : [0, 0, 0];
  const colors = logo.rects.map((rect, i) => rgb(mark ? mark[i] : rect.color));

  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const x = (px + 0.5 - offset) / scale;
      const y = (py + 0.5 - offset) / scale;
      let color = base;
      let alpha = background ? 1 : 0;
      logo.rects.forEach((rect, i) => {
        const over = coverage(rect, x, y, scale);
        if (over === 0) return;
        const next = over + alpha * (1 - over);
        color = color.map((c, k) => (colors[i][k] * over + c * alpha * (1 - over)) / next);
        alpha = next;
      });
      const at = py * stride + 1 + px * channels;
      color.forEach((c, k) => (rows[at + k] = Math.round(c)));
      if (channels === 4) rows[at + 3] = Math.round(alpha * 255);
    }
  }
  return { rows, channels };
}

function encodePng({ rows, channels }) {
  const chunk = (type, data) => {
    const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(typed));
    return Buffer.concat([length, typed, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8; // bits per channel
  header[9] = channels === 4 ? 6 : 2; // RGBA or RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const loadLogo = () => parseLogo(fs.readFileSync(SOURCE, "utf8"));

if (require.main === module) {
  const logo = loadLogo();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [name, options] of Object.entries(IMAGES)) {
    fs.writeFileSync(path.join(OUT_DIR, name), encodePng(render(logo, options)));
    console.log(`assets/${name}`);
  }
}

module.exports = { IMAGES, OUT_DIR, SIZE, loadLogo, parseLogo, render };
