// Browser-only: turn an event flyer into a 1920×1005 event cover.
// - Already wide (≤5% would be trimmed): used as-is, lightly cropped to fit.
// - Landscape-ish but not wide enough: whole flyer centered over a blurred copy of itself.
// - Square or portrait: a ConXion card — the untouched flyer on the left, event info on the
//   right, with the background and accent colour taken from the flyer itself.

export const COVER_W = 1920;
export const COVER_H = 1005;
const COVER_RATIO = COVER_W / COVER_H;
const MAX_TRIM = 0.05; // flyers often have text right at the edge

export type FlyerCoverInfo = {
  title: string;
  organizer: string | null;
  when: string; // e.g. "Thu 26 Nov · 21:00–00:00"
  where: string; // e.g. "RuddyXL · Tallinn"
  styles: string; // e.g. "Salsa · Bachata · Merengue"
};

type Rgb = [number, number, number];

function toBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode image."))), "image/jpeg", 0.88)
  );
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

/** The flyer's most vivid colour, lifted so it reads on a dark background. */
function accentFrom(bitmap: ImageBitmap): string {
  const c = document.createElement("canvas");
  c.width = 48;
  c.height = 48;
  const ctx = c.getContext("2d");
  if (!ctx) return "hsl(183, 100%, 60%)";
  ctx.drawImage(bitmap, 0, 0, 48, 48);
  const data = ctx.getImageData(0, 0, 48, 48).data;
  let best: { score: number; h: number; s: number } | null = null;
  for (let i = 0; i < data.length; i += 4) {
    const [h, s, l] = rgbToHsl([data[i], data[i + 1], data[i + 2]]);
    if (l < 0.15 || l > 0.9) continue;
    const score = s * (1 - Math.abs(l - 0.55));
    if (!best || score > best.score) best = { score, h, s };
  }
  if (!best || best.s < 0.25) return "hsl(183, 100%, 60%)"; // ConXion cyan for grey flyers
  return `hsl(${Math.round(best.h)}, ${Math.round(Math.max(best.s, 0.7) * 100)}%, 64%)`;
}

function drawBlurredFill(ctx: CanvasRenderingContext2D, bitmap: ImageBitmap, darken: number) {
  const scale = Math.max(COVER_W / bitmap.width, COVER_H / bitmap.height);
  ctx.filter = `blur(60px) brightness(${darken})`;
  ctx.drawImage(bitmap, (COVER_W - bitmap.width * scale) / 2, (COVER_H - bitmap.height * scale) / 2, bitmap.width * scale, bitmap.height * scale);
  ctx.filter = "none";
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !current) current = next;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last.trimEnd()}…`;
    return kept;
  }
  return lines;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  let t = text;
  while (t.length > 1 && ctx.measureText(t).width > maxWidth) t = t.slice(0, -1);
  return t === text ? t : `${t.trimEnd()}…`;
}

const FONT = 'Inter, "Helvetica Neue", Arial, system-ui, sans-serif';

function drawCard(ctx: CanvasRenderingContext2D, bitmap: ImageBitmap, info: FlyerCoverInfo) {
  const accent = accentFrom(bitmap);
  drawBlurredFill(ctx, bitmap, 0.32);
  // Darken the info side a little more for readability.
  const shade = ctx.createLinearGradient(0, 0, COVER_W, 0);
  shade.addColorStop(0, "rgba(5,6,9,0.15)");
  shade.addColorStop(1, "rgba(5,6,9,0.55)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, COVER_W, COVER_H);

  // Flyer, untouched, full height on the left (square flyers get a bit more width).
  const pad = 56;
  const fh = COVER_H - pad * 2;
  const fw = Math.min(Math.round((bitmap.width * fh) / bitmap.height), Math.round(COVER_W * 0.52));
  const drawH = Math.round((bitmap.height * fw) / bitmap.width);
  const fy = pad + Math.round((fh - Math.min(fh, drawH)) / 2);
  const realH = Math.min(fh, drawH);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 16;
  roundedRect(ctx, pad, fy, fw, realH, 22);
  ctx.fillStyle = "#000";
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundedRect(ctx, pad, fy, fw, realH, 22);
  ctx.clip();
  ctx.drawImage(bitmap, pad, fy, fw, realH);
  ctx.restore();

  // Info panel.
  const x = pad + fw + 90;
  const maxW = COVER_W - x - pad - 20;
  let y = pad + 70;
  ctx.textBaseline = "top";
  if (info.organizer) {
    ctx.font = `700 30px ${FONT}`;
    ctx.fillStyle = accent;
    ctx.fillText(fitText(ctx, info.organizer.toUpperCase(), maxW), x, y);
    y += 68;
  }
  ctx.font = `900 84px ${FONT}`;
  ctx.fillStyle = "#FFFFFF";
  for (const line of wrap(ctx, info.title, maxW, 3)) {
    ctx.fillText(line, x, y);
    y += 100;
  }
  y += 28;
  const bar = ctx.createLinearGradient(x, 0, x + 160, 0);
  bar.addColorStop(0, accent);
  bar.addColorStop(1, "#FF00FF");
  ctx.fillStyle = bar;
  ctx.fillRect(x, y, 160, 8);
  y += 50;
  ctx.font = `500 44px ${FONT}`;
  ctx.fillStyle = "rgba(230,235,245,0.95)";
  for (const line of [info.when, info.where].filter(Boolean)) {
    ctx.fillText(fitText(ctx, line, maxW), x, y);
    y += 66;
  }
  if (info.styles) {
    y += 12;
    ctx.font = `400 36px ${FONT}`;
    ctx.fillStyle = "rgba(170,180,200,0.95)";
    ctx.fillText(fitText(ctx, info.styles, maxW), x, y);
  }
}

export async function flyerToCover(file: File, info: FlyerCoverInfo): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = COVER_W;
  canvas.height = COVER_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported.");
  if (document.fonts?.load) await document.fonts.load(`900 84px ${FONT}`).catch(() => undefined);

  const ratio = bitmap.width / bitmap.height;
  const trim = ratio >= COVER_RATIO ? 1 - COVER_RATIO / ratio : 1 - ratio / COVER_RATIO;
  if (trim <= MAX_TRIM) {
    // Already (almost) the right shape: use it as designed, cropping only a thin strip.
    const scale = Math.max(COVER_W / bitmap.width, COVER_H / bitmap.height);
    ctx.drawImage(bitmap, (COVER_W - bitmap.width * scale) / 2, (COVER_H - bitmap.height * scale) / 2, bitmap.width * scale, bitmap.height * scale);
  } else if (ratio >= 1.3) {
    // Landscape but not wide enough: keep it whole, fill the sides with a blurred copy.
    drawBlurredFill(ctx, bitmap, 0.55);
    const scale = Math.min(COVER_W / bitmap.width, COVER_H / bitmap.height);
    ctx.drawImage(bitmap, (COVER_W - bitmap.width * scale) / 2, (COVER_H - bitmap.height * scale) / 2, bitmap.width * scale, bitmap.height * scale);
  } else {
    drawCard(ctx, bitmap, info);
  }
  bitmap.close();
  return await toBlob(canvas);
}
