/**
 * render.js — Pure Canvas 2D object renderer, hit-tester, and bounds helper.
 *
 * Supports: pen (with optional pressure + quadratic smoothing), highlighter,
 * line, arrow, rectangle, ellipse (optional deterministic hand-drawn jitter),
 * text, sticky note, image, and legacy decorative art objects.
 */

const ink = "#272636",
  purple = "#8261f1",
  gold = "#ffcf55";
const star = "M0 -20 Q3 -3 16 0 Q3 2 0 20 Q-3 3 -16 0 Q-3 -3 0 -20Z";
const burst = "M0 28 L-17 8 M11 19 L6 -9 M-12 39 L-35 34";

// System-only font stack (zero external webfont requests).
const SYS_FONT =
  'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const SYS_HAND =
  '"Segoe Print", "Bradley Hand", "Marker Felt", ui-sans-serif, -apple-system, sans-serif';

export const art = {
  rocket: [
    ["M-50 41 Q-91 47 -103 88 Q-89 80 -76 84 Q-81 98 -90 111 Q-40 100 -31 61Z", "#ff9a49"],
    ["M-44 52 Q-71 63 -71 78 Q-62 74 -56 75 L-65 89 Q-39 81 -33 59Z", gold, "none"],
    ["M-25 -20 Q-73 -27 -100 24 Q-80 14 -53 25 L-23 16Z", purple],
    ["M21 22 Q29 67 -25 103 Q-15 75 -25 59 L-6 28Z", purple],
    ["M-57 25 C-30 -46 31 -91 100 -91 C99 -23 52 34 -22 61 Q-46 48 -57 25Z", "#fff"],
    ["M37 -78 Q69 -92 100 -91 Q100 -60 88 -29 Q56 -44 37 -78Z", purple],
    ["M-51 11 Q-31 42 -7 54 L-22 61 Q-46 48 -57 25Z", "#b39aff"],
    ["M-48 39 L-76 62 Q-46 57 -20 33 Q-15 22 -25 25 Z", purple],
    ["M7 -20 C7 -51 56 -53 56 -21 C56 11 8 13 7 -20Z", "#ece9ff"],
    ["M16 -21 C16 -41 47 -43 47 -21 C47 0 16 2 16 -21Z", "#85dffa"],
    ["M22 -24 Q23 -31 31 -32", null, "white", 4],
    ["M-14 -37 Q1 -54 21 -63 M73 -21 Q65 -8 59 -2", null, ink, 3],
    ["M-91 51 L-118 68 M-46 106 L-63 127 M-99 107 L-117 125", null, ink, 3],
  ],
  sparkle: [[star, gold, ink, 3]],
  glint: [[star, "#ad92ff", ink, 3]],
  accent: [[burst, null, ink, 4]],
  topLeft: [["M183 104 Q131 5 4 18 M27 1 L3 18 L27 36", null, ink, 4]],
  topRight: [["M4 103 Q63 2 181 17 M157 0 L183 18 L159 36", null, ink, 4]],
  bottomLeft: [["M185 6 Q150 113 5 93 M29 73 L4 93 L26 114", null, ink, 4]],
  bottomRight: [["M4 2 Q48 114 183 93 M161 75 L184 93 L163 114", null, ink, 4]],
  underline: [["M0 12 Q139 -6 318 6 Q150 4 24 22", null, purple, 6]],
  heart: [["M1 14 C-27 -10 -3 -24 4 -9 C15 -25 35 -3 1 14Z", "#ff889a", ink, 3]],
};

export function drawArt(ctx, o, dark = false) {
  ctx.translate(o.x + o.w / 2 + (o.ox || 0), o.y + o.h / 2 + (o.oy || 0));
  for (const [d, fill, stroke = ink, w = 4.5] of art[o.kind] || []) {
    const p = new Path2D(d);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(p);
    }
    if (stroke !== "none") {
      const floatingLine = !fill && (o.kind !== "rocket" || d.startsWith("M-91"));
      ctx.strokeStyle = dark && floatingLine && stroke === ink ? "#eeeef8" : stroke;
      ctx.lineWidth = w;
      ctx.stroke(p);
    }
  }
}

export function bounds(o) {
  if (o.type === "text" || o.type === "note") {
    return { x: o.x, y: o.y, w: o.w || 220, h: o.h || (o.type === "note" ? 160 : 48) };
  }
  const p = o.points || [
    { x: o.x || 0, y: o.y || 0 },
    { x: (o.x || 0) + (o.w || 0), y: (o.y || 0) + (o.h || 0) },
  ];
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity;
  for (const pt of p) {
    x = Math.min(x, pt.x);
    y = Math.min(y, pt.y);
    r = Math.max(r, pt.x);
    b = Math.max(b, pt.y);
  }
  return { x, y, w: r - x, h: b - y };
}

const distanceSegment = (p, a, b) => {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

export function hit(o, p, tolerance = 10) {
  if (o.points && o.points.length) {
    const a = o.points;
    return a.some(
      (v, i) => distanceSegment(p, v, a[Math.max(0, i - 1)]) <= tolerance + (o.width || 2) / 2
    );
  }
  const b = bounds(o);
  return (
    p.x >= b.x - tolerance &&
    p.x <= b.x + b.w + tolerance &&
    p.y >= b.y - tolerance &&
    p.y <= b.y + b.h + tolerance
  );
}

function strokeWidth(o, point) {
  return o.pressure ? o.width * (0.3 + 0.7 * (point.pressure ?? 0.5)) : o.width;
}

/** Deterministic PRNG seeded from an object's ID so hand-drawn jitter never flickers. */
function makeRng(seedStr = "") {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
}

/** Straight polyline path. */
function path(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
}

/** Smooth freehand path using midpoint quadratic Bezier curves. */
function smoothPath(ctx, points) {
  if (points.length < 3) {
    path(ctx, points);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i].x + points[i + 1].x) / 2;
    const my = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, mx, my);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
}

/** Draws a slightly jittered line segment for the optional hand-drawn style. */
function jitterLine(ctx, x1, y1, x2, y2, rng, amt) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(2, Math.min(8, Math.round(len / 48)));
  const nx = len ? -(y2 - y1) / len : 0;
  const ny = len ? (x2 - x1) / len : 0;
  ctx.moveTo(x1 + rng() * amt * 0.5, y1 + rng() * amt * 0.5);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = x1 + (x2 - x1) * t + nx * rng() * amt;
    const py = y1 + (y2 - y1) * t + ny * rng() * amt;
    if (i < steps) {
      const mt = (i - 0.5) / steps;
      const cx = x1 + (x2 - x1) * mt + nx * rng() * amt * 1.1;
      const cy = y1 + (y2 - y1) * mt + ny * rng() * amt * 1.1;
      ctx.quadraticCurveTo(cx, cy, px, py);
    } else {
      ctx.lineTo(x2 + rng() * amt * 0.4, y2 + rng() * amt * 0.4);
    }
  }
}

function handRect(ctx, b, rng, amt, fill) {
  if (fill) {
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.beginPath();
  jitterLine(ctx, b.x, b.y, b.x + b.w, b.y, rng, amt);
  jitterLine(ctx, b.x + b.w, b.y, b.x + b.w, b.y + b.h, rng, amt);
  jitterLine(ctx, b.x + b.w, b.y + b.h, b.x, b.y + b.h, rng, amt);
  jitterLine(ctx, b.x, b.y + b.h, b.x, b.y, rng, amt);
  ctx.stroke();
}

function handEllipse(ctx, b, rng, amt, fill) {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const rx = Math.max(0.5, b.w / 2);
  const ry = Math.max(0.5, b.h / 2);
  const segs = 24;
  ctx.beginPath();
  for (let i = 0; i <= segs + 1; i++) {
    const a = (i / segs) * Math.PI * 2;
    const jx = rng() * amt;
    const jy = rng() * amt;
    const x = cx + Math.cos(a) * rx + jx;
    const y = cy + Math.sin(a) * ry + jy;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.stroke();
}

export function arrowHead(points, width) {
  const b = points.at(-1),
    a = points.length >= 2 ? points[0] : b,
    angle = Math.atan2(b.y - a.y, b.x - a.x),
    s = Math.max(13, (width || 3) * 3);
  return [
    { x: b.x - s * Math.cos(angle - Math.PI / 6), y: b.y - s * Math.sin(angle - Math.PI / 6) },
    b,
    { x: b.x - s * Math.cos(angle + Math.PI / 6), y: b.y - s * Math.sin(angle + Math.PI / 6) },
  ];
}

export function wrappedLines(ctx, text, width) {
  const rows = [];
  for (const paragraph of String(text || "").split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const next = line ? line + " " + word : word;
      if (line && ctx.measureText(next).width > width) {
        rows.push(line);
        line = word;
      } else line = next;
    }
    rows.push(line);
  }
  return rows;
}

function pressurePath(ctx, o) {
  const p = o.points;
  ctx.beginPath();
  let previous;
  for (const pt of p) {
    const r = strokeWidth(o, pt) / 2;
    ctx.moveTo(pt.x + r, pt.y);
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    if (previous) {
      const dx = pt.x - previous.x,
        dy = pt.y - previous.y;
      const distance = Math.hypot(dx, dy);
      if (distance > 0) {
        const nx = -dy / distance,
          ny = dx / distance;
        const r0 = strokeWidth(o, previous) / 2;
        ctx.moveTo(previous.x + nx * r0, previous.y + ny * r0);
        ctx.lineTo(previous.x - nx * r0, previous.y - ny * r0);
        ctx.lineTo(pt.x - nx * r, pt.y - ny * r);
        ctx.lineTo(pt.x + nx * r, pt.y + ny * r);
        ctx.closePath();
      }
    }
    previous = pt;
  }
  ctx.fill();
}

// Older boards saved the resolved theme colour without an explicit Auto flag.
const legacyInk = new Set(["#1e2028", "#282835", "#272636", "#000000", "#000", "#f2f3f7"]);
export function automatic(o) {
  return o.autoInk ?? legacyInk.has(String(o.color).toLowerCase());
}

export function darkSurface(hex) {
  const rgb = parseInt(hex.slice(1),16);
  return (rgb >> 16)*299 + ((rgb >> 8)&255)*587 + (rgb&255)*114 < 140000;
}

export function displayColor(o, dark) {
  if (!automatic(o)) return o.color;
  const onDark = o.type === "note" ? darkSurface(o.fill || "#FEF08A") : dark;
  return onDark ? "#F2F3F7" : "#1E2028";
}

// Grow the text box for larger letters, including wrapped lines and sticky notes.
export function fitText(ctx, obj) {
  const size = obj.fontSize || (obj.type === "note" ? 18 : 22);
  const pad = obj.type === "note" ? 16 : 4;
  const hand = obj.hand && obj.type === "text";
  ctx.save();
  ctx.font = hand ? "600 " + size + "px " + SYS_HAND : "500 " + size + "px " + SYS_FONT;
  const words = hand ? [obj.text] : obj.text.split(/\s+/);
  const width = Math.max(obj.w, ...words.map(word => Math.ceil(ctx.measureText(word).width) + 2*pad));
  const rows = hand ? 1 : wrappedLines(ctx, obj.text, width - 2*pad).length;
  ctx.restore();
  return { ...obj, w: Math.min(100000,width), h: Math.min(100000,Math.max(obj.h, Math.ceil(rows * size * 1.38) + 2*pad)) };
}

export function paintObject(ctx, o, dark = false, images) {
  ctx.save();
  const drawColor = displayColor(o, dark);
  ctx.strokeStyle = drawColor;
  ctx.fillStyle = drawColor;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = o.width || 3;
  ctx.globalAlpha = o.opacity ?? 1;

  if (o.rotation) {
    const b = bounds(o);
    const cx = b.x + b.w / 2,
      cy = b.y + b.h / 2;
    ctx.translate(cx, cy);
    ctx.rotate((o.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  if (o.type === "image") {
    const image = images?.get(o.src);
    if (image) ctx.drawImage(image, o.x, o.y, o.w, o.h);
  } else if (o.type === "art") {
    drawArt(ctx, o, dark);
  } else if (o.type === "pen" || o.type === "highlighter") {
    const p = o.points;
    if (!p?.length) {
      ctx.restore();
      return;
    }
    if (o.type === "highlighter") {
      ctx.globalAlpha = Math.min(o.opacity ?? 0.35, 0.45);
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (!o.pressure || o.type === "highlighter") {
      if (p.length === 1) {
        ctx.beginPath();
        ctx.arc(p[0].x, p[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        smoothPath(ctx, p);
        ctx.stroke();
      }
    } else {
      pressurePath(ctx, o);
    }
  } else if (o.type === "line" || o.type === "arrow") {
    if (!o.points?.length) {
      ctx.restore();
      return;
    }
    if (o.hand && o.points.length >= 2) {
      const rng = makeRng(o.id || "line");
      ctx.beginPath();
      jitterLine(ctx, o.points[0].x, o.points[0].y, o.points.at(-1).x, o.points.at(-1).y, rng, 2.2);
      ctx.stroke();
    } else {
      path(ctx, o.points);
      ctx.stroke();
    }
    if (o.type === "arrow" && o.points.length >= 2) {
      path(ctx, arrowHead(o.points, o.width));
      ctx.stroke();
    }
  } else if (o.type === "rectangle" || o.type === "ellipse") {
    const b = bounds(o);
    if (o.hand) {
      const rng = makeRng(o.id || o.type);
      if (o.type === "rectangle") handRect(ctx, b, rng, 2.4, o.fill);
      else handEllipse(ctx, b, rng, 2.0, o.fill);
    } else {
      ctx.beginPath();
      if (o.type === "rectangle") {
        if (ctx.roundRect) ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(8, b.w / 6, b.h / 6));
        else ctx.rect(b.x, b.y, b.w, b.h);
      } else {
        ctx.ellipse(
          b.x + b.w / 2,
          b.y + b.h / 2,
          Math.max(0.5, b.w / 2),
          Math.max(0.5, b.h / 2),
          0,
          0,
          Math.PI * 2
        );
      }
      if (o.fill) {
        ctx.fillStyle = o.fill;
        ctx.fill();
      }
      ctx.stroke();
    }
  } else if (o.type === "text" || o.type === "note") {
    const { x, y } = o;
    const w = o.w || (o.type === "note" ? 220 : 240);
    const h = o.h || (o.type === "note" ? 160 : 48);
    if (o.type === "note") {
      ctx.save();
      ctx.shadowOffsetY = 3;
      ctx.shadowBlur = 4;
      ctx.shadowColor = "rgba(17, 24, 39, 0.12)";
      ctx.fillStyle = o.fill || "#FEF08A";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, 8);
      else ctx.rect(x, y, w, h);
      ctx.fill();
      ctx.restore();
      if (o.tape) {
        ctx.fillStyle = "#e2ddd2ae";
        ctx.fillRect(x + w / 2 - 57, y - 14, 114, 31);
      }
    }
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = drawColor;
    if (o.type === "note" && o.tape) {
      const [title, ...items] = String(o.text || "").split("\n");
      ctx.textBaseline = "middle";
      ctx.font = `700 40px ${SYS_HAND}`;
      ctx.fillText(title, x + 24, y + 48, w - 48);
      ctx.strokeStyle = drawColor;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x + 24, y + 76);
      ctx.lineTo(x + Math.min(w - 24, 28 + ctx.measureText(title).width), y + 76);
      ctx.stroke();
      ctx.font = `26px ${SYS_HAND}`;
      items.forEach((row, i) => {
        const by = y + 114 + i * 42;
        ctx.beginPath();
        ctx.arc(x + 28, by, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(row, x + 44, by, w - 62);
      });
    } else if (o.hand && o.type === "text") {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `600 ${o.fontSize || 24}px ${SYS_HAND}`;
      ctx.fillText(o.text || "", x + w / 2, y + h / 2, w - 6);
    } else {
      const pad = o.type === "note" ? 16 : 4;
      const size = o.fontSize || (o.type === "note" ? 18 : 22);
      ctx.font = `${o.type === "note" ? 500 : 500} ${size}px ${SYS_FONT}`;
      ctx.textBaseline = "top";
      wrappedLines(ctx, o.text || "", Math.max(40, w - pad * 2)).forEach((line, i) =>
        ctx.fillText(line, x + pad, y + pad + i * size * 1.38, Math.max(40, w - pad * 2))
      );
    }
  }
  ctx.restore();
}
