// Piece art with the same alpha-bounds crop the love build used: scan every
// sprite, take the union of non-transparent pixels, crop all pieces to it so
// they share one optical size on the board.
const PAD = 0.045;
const SCAN = 4;
const ALPHA = 0.02;

const NAMES = { p: "pawn", r: "rook", n: "knight", b: "bishop", q: "queen", k: "king" };

const images = {};
let crop = null;
let ready = false;

function scanBounds(img) {
  const cv = document.createElement("canvas");
  cv.width = img.naturalWidth;
  cv.height = img.naturalHeight;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  cx.drawImage(img, 0, 0);
  const { data } = cx.getImageData(0, 0, cv.width, cv.height);
  const b = { w: cv.width, h: cv.height, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (let y = 0; y < cv.height; y += SCAN) {
    for (let x = 0; x < cv.width; x += SCAN) {
      const a = data[(y * cv.width + x) * 4 + 3];
      if (a / 255 > ALPHA) {
        if (x < b.minX) b.minX = x;
        if (x > b.maxX) b.maxX = x;
        if (y < b.minY) b.minY = y;
        if (y > b.maxY) b.maxY = y;
      }
    }
  }
  return b;
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function loadPieces(base = "assets/pieces/") {
  const jobs = [];
  for (const c of ["w", "b"]) {
    for (const [t, name] of Object.entries(NAMES)) {
      jobs.push(loadImage(base + c + name + ".png").then((img) => {
        if (img) images[c + t] = img;
      }));
    }
  }
  await Promise.all(jobs);

  let union = null;
  for (const img of Object.values(images)) {
    const b = scanBounds(img);
    if (!union) union = b;
    else {
      union.minX = Math.min(union.minX, b.minX);
      union.maxX = Math.max(union.maxX, b.maxX);
      union.minY = Math.min(union.minY, b.minY);
      union.maxY = Math.max(union.maxY, b.maxY);
    }
  }
  if (union && Number.isFinite(union.minX)) {
    const x = Math.max(0, union.minX - SCAN);
    const y = Math.max(0, union.minY - SCAN);
    const w = Math.min(union.w - x, union.maxX - union.minX + SCAN * 2);
    const h = Math.min(union.h - y, union.maxY - union.minY + SCAN * 2);
    if (w > 0 && h > 0 && (w < union.w * 0.99 || h < union.h * 0.99)) {
      crop = { x, y, w, h };
    }
  }
  ready = true;
}

export function drawPiece(ctx, t, c, x, y, size, alpha = 1) {
  if (!ready) return;
  const img = images[c + t];
  if (!img) return;
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const sx = crop ? crop.x : 0;
  const sy = crop ? crop.y : 0;
  const sw = crop ? crop.w : iw;
  const sh = crop ? crop.h : ih;
  const avail = size * (1 - PAD * 2);
  const s = Math.min(avail / sw, avail / sh);
  const ox = x + (size - sw * s) / 2;
  const oy = y + (size - sh * s) / 2;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.drawImage(img, sx, sy, sw, sh, ox, oy, sw * s, sh * s);
  ctx.globalAlpha = prev;
}
