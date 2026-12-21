/**
 * canvas.js — Infinite whiteboard engine (Phases 2–4).
 *
 * Uses the existing backend contracts unchanged (/save, /ops/patch,
 * /ops/restore, SSE room stream via collaboration.js) and strictly conforms
 * to backend Check.java object validation:
 *  - pen, highlighter, line, arrow -> { id, type, color, width, opacity, points[] }
 *  - rectangle, ellipse            -> { id, type, color, width, opacity, x, y, w, h, fill? } (NO points!)
 *  - text, note                    -> { id, type, color, width, opacity, x, y, w, h, text, fontSize, fill? }
 */

import { request, startRoom, uid } from "./collaboration.js?v=live3";
import { paintObject, bounds, hit, automatic, displayColor, darkSurface, fitText } from "./render.js?v=live3";
import { initExplainer } from "./explainer.js?v=dzai1";
import { openDialog } from "./ui.js";

const byId = (id) => document.getElementById(id);
const room = byId("workspace");
const stage = byId("stage");
const canvas = byId("canvas");
const ctx = canvas.getContext("2d");
// Keep finished strokes on the base canvas while the pointer moves.
const overlay = document.createElement("canvas");
overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;width:100%;height:100%";
overlay.setAttribute("aria-hidden","true");
canvas.after(overlay);
const inkLayer = overlay.getContext("2d");
// Remote previews are display-only. They never enter history, exports or POST bodies.
const remoteCanvas = overlay.cloneNode(false);
canvas.after(remoteCanvas);
const remoteInk = remoteCanvas.getContext("2d");
const previews = new Map();
let remoteKey = "";
let remoteDirty = false;

function showPreview(frame) {
  const key = frame.tab + "/" + frame.id;
  const previous = previews.get(key);
  if (previous && previous.sequence >= frame.sequence) return;
  if (state.objects.some(o => o.id === frame.id)) return;
  if (previews.size >= 80 && !previous) previews.delete(previews.keys().next().value);
  previews.set(key, { ...frame, expires: performance.now() + 5000 });
  remoteDirty = true;
  scheduleRender();
}

function clearPreviews() {
  previews.clear();
  remoteDirty = true;
  scheduleRender();
}

setInterval(() => {
  for (const [key, frame] of previews) {
    if (performance.now() >= frame.expires) {
      previews.delete(key);
      remoteDirty = true;
    }
  }
  if (remoteDirty) scheduleRender();
}, 500);

function paintRemote(key, scale, dpr, dark) {
  if (painted?.state !== state && previews.size) {
    const committed = new Set(state.objects.map(o => o.id));
    for (const frame of previews.values()) {
      if (frame.object && committed.has(frame.id)) {
        frame.object = null;
        remoteDirty = true;
      }
    }
  }
  if (!remoteDirty && (remoteKey === key || !previews.size)) return;
  remoteDirty = false;
  remoteKey = key;
  remoteInk.resetTransform();
  remoteInk.clearRect(0,0,remoteCanvas.width,remoteCanvas.height);
  remoteInk.setTransform(scale,0,0,scale,cam.x*dpr,cam.y*dpr);
  for (const {object} of previews.values()) {
    if (object) paintObject(remoteInk,object,dark,images);
  }
}
let painted = null;
let previewCache = null;

let editable = room.dataset.editable === "true";
let revision = Number(room.dataset.revision);
let state = {
  objects: JSON.parse(byId("drawing").value || "[]"),
  background: byId("bg").value || "#ffffff",
};
let saved = state;
let pending = null;
let sending = false;
let stale = false;
let gesture = null;

const undo = [];
const redo = [];
const images = new Map();

// Active tool & style settings (auto ink & clean style default)
let activeTool = "pen";
let drawStyle = "clean";
let inkMode = "auto"; // "auto" or explicit #RRGGBB
let strokeWidthVal = 4;
let connState = "connecting"; // "connecting" | "connected" | "reconnecting" | "revoked"
let propsOpen = false;
let saveTimer;
let selectedIds = new Set();
let spaceHeld = false;
let editingId = null;

const sizes = { text: 22, note: 18 };
const isText = obj => obj?.type === "text" || obj?.type === "note";
function inkSettings() {
  const autoInk = inkMode === "auto";
  return { autoInk, color: autoInk ? "#1E2028" : inkMode };
}



/** Trims a tiny reversal hook at the end of a freehand stroke on pointer release. */
function trimStrokeHook(points) {
  if (!points || points.length < 4) return points;
  const out = points.slice();
  const n = out.length;
  const pEnd = out[n - 1];
  const pPrev = out[n - 2];
  const pBack = out[n - 3];
  const segLen = Math.hypot(pEnd.x - pPrev.x, pEnd.y - pPrev.y);
  if (segLen > 0 && segLen < 6) {
    const v1x = pPrev.x - pBack.x;
    const v1y = pPrev.y - pBack.y;
    const v2x = pEnd.x - pPrev.x;
    const v2y = pEnd.y - pPrev.y;
    const l1 = Math.hypot(v1x, v1y);
    if (l1 > 0) {
      const cosAngle = (v1x * v2x + v1y * v2y) / (l1 * segLen);
      if (cosAngle < -0.25) out.pop();
    }
  }
  return out;
}

const shapeTools = new Set(["rectangle", "ellipse", "line", "arrow"]);
const boxShapes = new Set(["rectangle", "ellipse"]);
const propTools = new Set([
  "pen",
  "highlighter",
  "rectangle",
  "ellipse",
  "line",
  "arrow",
  "text",
  "note",
]);

// Infinite canvas camera (screen = world * zoom + pan)
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4.0;
let cam = { x: 0, y: 0, zoom: 1 };
let viewW = 1280;
let viewH = 720;

// Touch pinch tracking
const activeTouches = new Map();
let lastPinchDist = null;

// Coalesce high-frequency pointer redraws to one paint per animation frame.
let renderRaf = null;
function scheduleRender() {
  if (renderRaf !== null) return;
  renderRaf = requestAnimationFrame(() => {
    renderRaf = null;
    render();
  });
}

// --- Helpers ---
function selectedObjects() {
  if (!selectedIds.size) return [];
  return state.objects.filter((o) => selectedIds.has(o.id));
}

function primarySelected() {
  if (selectedIds.size !== 1) return null;
  const [onlyId] = selectedIds;
  return state.objects.find((o) => o.id === onlyId) || null;
}

function selectionBounds() {
  const list = selectedObjects();
  if (!list.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const o of list) {
    const b = bounds(o);
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function isDark() {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

function effectiveCanvasBg() {
  const bg = (state.background || "#ffffff").toLowerCase();
  if (isDark() && (bg === "#ffffff" || bg === "#fff")) return "#16171B";
  return state.background || "#F7F6F2";
}

function screenToWorld(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (clientX - rect.left - cam.x) / cam.zoom,
    y: (clientY - rect.top - cam.y) / cam.zoom,
  };
}

function worldToScreen(pt) {
  return { x: pt.x * cam.zoom + cam.x, y: pt.y * cam.zoom + cam.y };
}

function rectFromPoints(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

function rectsOverlap(a, b) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

function setStatus(message, kind = "saved") {
  const out = byId("status");
  const txt = byId("statusText");
  if (txt) txt.textContent = message;
  else if (out) out.textContent = message;
  if (out) out.setAttribute("data-state", kind);
}

function toast(message) {
  const out = byId("activity");
  if (!out) return;
  out.textContent = message;
  out.setAttribute("data-show", "true");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => out.setAttribute("data-show", "false"), 3200);
}

function remember(previous) {
  undo.push(previous);
  if (undo.length > 40) undo.shift();
  redo.length = 0;
}

function changed() {
  if (state !== saved && !sending && !pending && !stale && editable) queuePatch();
  if (stale) {
    setStatus("Conflict — reload", "error");
    showBanner("Another save changed this board. Export PNG before reloading.", "error");
  } else if (connState === "reconnecting") {
    setStatus("Offline", "dirty");
  } else if (connState === "revoked") {
    setStatus("Offline", "error");
  } else if (sending) {
    setStatus("Saving…", "saving");
  } else if (pending) {
    setStatus("Save unconfirmed", "error");
  } else if (state !== saved) {
    setStatus("Unsaved", "dirty");
  } else {
    setStatus(editable ? "Saved" : "View only", "saved");
  }
  updateControls();
  scheduleRender();
}

function queuePatch() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushPatchQueue, 35);
}

// Diff immutable objects against the last confirmed drawing. Coalesce quick
// strokes and erases, using a revision-checked save for edits and reordering.
function flushPatchQueue() {
  if (!editable || sending || pending || stale || gesture || editingId || state === saved) return;
  const old = new Set(saved.objects.map(o => o.id));
  const ids = new Set(state.objects.map(o => o.id));
  const kept = saved.objects.filter(o => ids.has(o.id));
  const add = state.objects.filter(o => !old.has(o.id));
  if (saved.background !== state.background || kept.some((o,i) => o !== state.objects[i])) {
    send("/save", state);
    return;
  }
  const remove = [...old].filter(id => !ids.has(id));
  if (add.length || remove.length) send("/ops/patch", { add, remove, compact: true });
  else {
    saved = state;
    changed();
    drain();
  }
}

function commit(next) {
  remember(state);
  state = next;
  changed();
}

function showBanner(text, kind = "warn") {
  const banner = byId("connBanner");
  const span = byId("connBannerText");
  if (!banner || !span) return;
  if (!text) {
    banner.hidden = true;
    return;
  }
  span.textContent = text;
  banner.setAttribute("data-kind", kind);
  banner.hidden = false;
}

// --- Sizing & HiDPI ---
function resizeCanvas() {
  const rect = stage.getBoundingClientRect();
  viewW = Math.max(1, rect.width);
  viewH = Math.max(1, rect.height);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  previewCache = null;
  overlay.width = canvas.width;
  overlay.height = canvas.height;
  remoteCanvas.width = canvas.width;
  remoteCanvas.height = canvas.height;
  remoteDirty = true;
  painted = null;
  canvas.style.width = `${viewW}px`;
  canvas.style.height = `${viewH}px`;
  render();
}

function fitToScreen() {
  if (!state.objects.length) {
    cam = { x: 0, y: 0, zoom: 1 };
    updateZoomUI();
    scheduleRender();
    return;
  }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const obj of state.objects) {
    const b = bounds(obj);
    const pad = Math.max(obj.width || 4, 24);
    left = Math.min(left, b.x - pad);
    top = Math.min(top, b.y - pad);
    right = Math.max(right, b.x + b.w + pad);
    bottom = Math.max(bottom, b.y + b.h + pad);
  }
  const contentW = Math.max(100, right - left);
  const contentH = Math.max(100, bottom - top);
  const zoom = Math.max(
    MIN_ZOOM,
    Math.min(1.5, Math.min((viewW - 160) / contentW, (viewH - 120) / contentH))
  );
  cam.zoom = zoom;
  cam.x = (viewW - contentW * zoom) / 2 - left * zoom;
  cam.y = (viewH - contentH * zoom) / 2 - top * zoom;
  updateZoomUI();
  scheduleRender();
}

function zoomAt(factor, cx = viewW / 2, cy = viewH / 2) {
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * factor));
  const worldX = (cx - cam.x) / cam.zoom;
  const worldY = (cy - cam.y) / cam.zoom;
  cam.zoom = next;
  cam.x = cx - worldX * next;
  cam.y = cy - worldY * next;
  updateZoomUI();
  scheduleRender();
}

function updateZoomUI() {
  const readout = byId("zoomReset");
  if (readout) readout.textContent = `${Math.round(cam.zoom * 100)}%`;
}

// --- Selection Handles (single selection) ---
function handlesFor(b) {
  const mx = b.x + b.w / 2;
  const my = b.y + b.h / 2;
  return [
    { id: "nw", x: b.x, y: b.y, cursor: "nwse-resize" },
    { id: "n", x: mx, y: b.y, cursor: "ns-resize" },
    { id: "ne", x: b.x + b.w, y: b.y, cursor: "nesw-resize" },
    { id: "e", x: b.x + b.w, y: my, cursor: "ew-resize" },
    { id: "se", x: b.x + b.w, y: b.y + b.h, cursor: "nwse-resize" },
    { id: "s", x: mx, y: b.y + b.h, cursor: "ns-resize" },
    { id: "sw", x: b.x, y: b.y + b.h, cursor: "nesw-resize" },
    { id: "w", x: b.x, y: my, cursor: "ew-resize" },
  ];
}

function hitHandle(obj, pt) {
  if (!obj || obj.locked) return null;
  const b = bounds(obj);
  const tol = 9 / cam.zoom;
  for (const h of handlesFor(b)) {
    if (Math.hypot(pt.x - h.x, pt.y - h.y) <= tol) return h;
  }
  return null;
}

// --- Dot-grid background (GPU-accelerated CSS pattern — zero fillRect loop!) ---
function syncStageBackground() {
  stage.style.backgroundColor = effectiveCanvasBg();
  const step = Math.max(8, 24 * cam.zoom);
  const ox = ((cam.x % step) + step) % step;
  const oy = ((cam.y % step) + step) % step;
  const dot = isDark() ? "rgba(255,255,255,0.12)" : "rgba(30,32,40,0.13)";
  stage.style.backgroundImage = `radial-gradient(${dot} 1.15px, transparent 1.15px)`;
  stage.style.backgroundSize = `${step}px ${step}px`;
  stage.style.backgroundPosition = `${ox}px ${oy}px`;
}

// The temporary ink layer holds just the current gesture. Composite opacity once
// so overlapping preview segments never darken a translucent highlighter.
function renderPreview(key, scale, dpr, dark) {
  const obj = gesture?.preview;
  const drawing = gesture?.mode === "draw";
  const extend = drawing && previewCache?.object === obj && previewCache.key === key;
  if (!extend && previewCache) {
    inkLayer.resetTransform();
    inkLayer.clearRect(0, 0, overlay.width, overlay.height);
    previewCache = null;
    overlay.style.opacity = "";
  }
  if (!obj) return;
  inkLayer.setTransform(scale, 0, 0, scale, cam.x*dpr, cam.y*dpr);
  if (drawing) {
    const start = previewCache?.count || 0;
    if (start === obj.points.length) return;
    if (!start) overlay.style.opacity = String(obj.opacity ?? 1);
    // Join to the last visible point. The final pass uses the original smooth path.
    const points = obj.points.slice(Math.max(0, start - 1));
    paintObject(inkLayer, { ...obj, type: "pen", opacity: 1, points }, dark, images);
  } else {
    paintObject(inkLayer, obj, dark, images);
  }
  previewCache = { object: obj, key, count: obj.points?.length || 0 };
}

// --- Main render ---
function render() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const dark = darkSurface(effectiveCanvasBg());
  const key = [cam.x,cam.y,cam.zoom,dpr,dark,editingId,...selectedIds].join("/");
  const scale = cam.zoom * dpr;
  paintRemote(key, scale, dpr, dark);
  renderPreview(key, scale, dpr, dark);
  const sameView = painted?.key === key && gesture?.mode !== "marquee";
  if (sameView && painted.state === state) {
    updateEmptyHint();
    return;
  }
  // Objects are immutable. Reuse their pixels only for a strict append.
  const old = painted?.state.objects;
  const append = sameView && !editingId && !selectedIds.size &&
    painted.state.background === state.background && old.length < state.objects.length &&
    old.every((obj, i) => obj === state.objects[i]);
  painted = gesture?.mode === "marquee" ? null : { state, key };
  if (!append) {
    syncStageBackground();
    ctx.resetTransform();
    ctx.clearRect(0,0,canvas.width,canvas.height);
  }
  ctx.save();
  ctx.setTransform(scale,0,0,scale,cam.x*dpr,cam.y*dpr);
  for (let i = append ? old.length : 0; i < state.objects.length; i++) {
    const obj = state.objects[i];
    if (obj.id !== editingId) paintObject(ctx, obj, dark, images);
  }

  // Selection outlines & handles
  const selList = selectedObjects();
  const accent = dark ? "#818CF8" : "#4F46E5";
  if (selList.length === 1 && selList[0].id !== editingId) {
    const sel = selList[0];
    const b = bounds(sel);
    const pad = 6 / cam.zoom;
    ctx.save();
    ctx.strokeStyle = sel.locked ? "#D55E00" : accent;
    ctx.lineWidth = 1.5 / cam.zoom;
    if (sel.locked) ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom]);
    ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    ctx.setLineDash([]);
    if (!sel.locked && editable) {
      const hs = 8 / cam.zoom;
      ctx.fillStyle = dark ? "#1C1E24" : "#FFFFFF";
      for (const h of handlesFor(b)) {
        ctx.beginPath();
        ctx.rect(h.x - hs / 2, h.y - hs / 2, hs, hs);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  } else if (selList.length > 1) {
    const groupB = selectionBounds();
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1 / cam.zoom;
    ctx.setLineDash([4 / cam.zoom, 3 / cam.zoom]);
    for (const sel of selList) {
      const b = bounds(sel);
      ctx.strokeRect(b.x - 3 / cam.zoom, b.y - 3 / cam.zoom, b.w + 6 / cam.zoom, b.h + 6 / cam.zoom);
    }
    ctx.setLineDash([]);
    ctx.lineWidth = 1.5 / cam.zoom;
    ctx.strokeRect(
      groupB.x - 8 / cam.zoom,
      groupB.y - 8 / cam.zoom,
      groupB.w + 16 / cam.zoom,
      groupB.h + 16 / cam.zoom
    );
    ctx.restore();
  }

  // Marquee drag-selection box
  if (gesture?.mode === "marquee" && gesture.box) {
    const b = gesture.box;
    ctx.save();
    ctx.fillStyle = dark ? "rgba(129, 140, 248, 0.14)" : "rgba(79, 70, 229, 0.10)";
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5 / cam.zoom;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    ctx.restore();
  }

  ctx.restore();

  updateMiniToolbar();
  updateEmptyHint();
}

function updateEmptyHint() {
  const hint = byId("emptyHint");
  if (!hint) return;
  const hide = state.objects.length > 0 || !editable || Boolean(gesture?.preview) || [...previews.values()].some(p => p.object);
  if (hint.hidden !== hide) hint.hidden = hide;
}

function updateMiniToolbar() {
  const bar = byId("miniBar");
  if (!bar) return;
  const b = selectionBounds();
  if (!b || !editable || editingId || gesture?.mode === "marquee") {
    bar.hidden = true;
    return;
  }
  const topCenter = worldToScreen({ x: b.x + b.w / 2, y: b.y });
  const one = primarySelected();
  const margin = isText(one) ? Math.min(viewW / 2, 150) : 96;
  const x = Math.max(margin, Math.min(viewW - margin, topCenter.x));
  const y = Math.max(58, topCenter.y - 16);
  bar.style.left = `${x}px`;
  bar.style.top = `${y}px`;
  bar.hidden = false;
  byId("miniAuto").setAttribute("aria-pressed", String(!!one && automatic(one)));
  byId("miniSizeGroup").hidden = !isText(one) || !!one.locked;
  if (isText(one) && document.activeElement !== byId("miniSize")) {
    byId("miniSize").value = one.fontSize || sizes[one.type];
  }
  const miniColor = byId("miniColor");
  if (miniColor && one?.color) miniColor.value = displayColor(one, darkSurface(effectiveCanvasBg()));
  const lockBtn = byId("miniLock");
  if (lockBtn) lockBtn.title = one?.locked ? "Unlock" : "Lock / Unlock";
}

function updateControls() {
  const undoBtn = byId("undo");
  const redoBtn = byId("redo");
  if (undoBtn) undoBtn.disabled = !undo.length || !editable;
  if (redoBtn) redoBtn.disabled = !redo.length || !editable;
  const saveBtn = byId("save");
  if (saveBtn) saveBtn.disabled = sending || stale || !editable;
  const bgInput = byId("bg");
  if (bgInput) bgInput.value = state.background;

  const props = byId("propsPanel");
  if (props) {
    const show = editable && propsOpen && (propTools.has(activeTool) || selectedIds.size > 0);
    props.hidden = !show;
  }

  const textTool = activeTool === "text" || activeTool === "note";
  byId("fontGroup").hidden = !textTool;
  byId("widthGroup").hidden = textTool;
  if (textTool && document.activeElement !== byId("fontSize")) {
    byId("fontSize").value = sizes[activeTool];
  }

  // Show Fill only when a box shape or sticky note tool is active or selected.
  const fillGroup = byId("fillGroup");
  if (fillGroup) {
    const hasFillableSel = selectedObjects().some(
      (o) => o.type === "rectangle" || o.type === "ellipse" || o.type === "note"
    );
    fillGroup.hidden = !(boxShapes.has(activeTool) || activeTool === "note" || hasFillableSel);
  }

  let cursor = "crosshair";
  if (spaceHeld || activeTool === "hand") cursor = gesture?.mode === "pan" ? "grabbing" : "grab";
  else if (activeTool === "select") cursor = "default";
  else if (activeTool === "text" || activeTool === "note") cursor = "text";
  else if (activeTool === "eraser") cursor = "eraser";
  canvas.setAttribute("data-cursor", cursor);
}

// --- Image loading ---
function loadImages() {
  for (const obj of state.objects) {
    if (obj.type !== "image" || images.has(obj.src)) continue;
    const img = new Image();
    images.set(obj.src, null);
    img.onload = () => {
      images.set(obj.src, img);
      painted = null;
      scheduleRender();
    };
    img.onerror = () => toast("An image could not be displayed.");
    img.src = obj.src;
  }
}

// --- Tool switching & Properties sync ---
function selectTool(tool, toggleProps = false) {
  const sameTool = tool === activeTool;
  activeTool = tool;
  if (tool !== "select") selectedIds.clear();

  propsOpen = toggleProps && propTools.has(tool) && (!sameTool || !propsOpen);

  for (const btn of document.querySelectorAll("[data-tool]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.tool === tool));
  }
  const shapesToggle = byId("shapesToggle");
  if (shapesToggle) shapesToggle.setAttribute("data-active", String(shapeTools.has(tool)));
  byId("shapesFlyout")?.setAttribute("data-open", "false");
  shapesToggle?.setAttribute("aria-expanded", "false");
  updateControls();
  scheduleRender();
}

function syncPropsFromObject(obj) {
  if (!obj) return;
  if (obj.color) {
    inkMode = automatic(obj) ? "auto" : obj.color;
    byId("ink").value = displayColor(obj, darkSurface(effectiveCanvasBg()));
    markSwatch(inkMode);
  }
  if (obj.width) {
    strokeWidthVal = Number(obj.width);
    markWidth(strokeWidthVal);
  }
  const op = Math.round((obj.opacity ?? 1) * 100);
  byId("opacity").value = String(op);
  byId("opacityValue").textContent = `${op}%`;
  const fillEnabled = byId("fillEnabled");
  const fillColor = byId("fillColor");
  if (fillEnabled && fillColor) {
    fillEnabled.checked = Boolean(obj.fill);
    if (obj.fill) fillColor.value = obj.fill;
  }
  setStyleToggle(obj.hand ? "hand" : "clean");
}

function markSwatch(hexOrAuto) {
  const norm = (hexOrAuto || "auto").toLowerCase();
  for (const sw of document.querySelectorAll("#strokeSwatches .wb-swatch")) {
    sw.setAttribute("aria-pressed", String(sw.dataset.color.toLowerCase() === norm));
  }
}

function markWidth(w) {
  for (const btn of document.querySelectorAll(".wb-width-btn")) {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.width) === Number(w)));
  }
}

function setStyleToggle(style) {
  drawStyle = style;
  for (const btn of document.querySelectorAll("[data-style]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.style === style));
  }
}

function applyPropToSelection(patch) {
  if (!selectedIds.size || !editable) return;
  let changedAny = false;
  const nextObjects = state.objects.map((o) => {
    if (!selectedIds.has(o.id) || o.locked) return o;
    changedAny = true;
    const merged = { ...o, ...patch };
    if ("fill" in patch && patch.fill === undefined) delete merged.fill;
    return merged;
  });
  if (changedAny) commit({ ...state, objects: nextObjects });
}

function setSize(input, step = 0) {
  const obj = input.id === "miniSize" ? primarySelected() : null;
  const type = obj?.type || activeTool;
  if (!editable || !(type in sizes) || obj?.locked) return;
  const value = input.valueAsNumber || sizes[type];
  const fontSize = Math.min(120, Math.max(8, Math.round(value) + step));
  input.value = sizes[type] = fontSize;
  if (obj && obj.fontSize !== fontSize) {
    const resized = fitText(ctx, { ...obj, fontSize });
    commit({ ...state, objects: state.objects.map(o => o.id === obj.id ? resized : o) });
  }
}

for (const id of ["fontSize", "miniSize"]) {
  const input = byId(id);
  input.addEventListener("change", () => setSize(input));
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") input.blur();
  });
  for (const button of input.parentElement.querySelectorAll("[data-step]")) {
    button.addEventListener("click", () => setSize(input, Number(button.dataset.step)));
  }
}

// --- Inline Text / Sticky Note Editor ---
const inlineEditorEl = byId("inlineEditor");
if (inlineEditorEl) {
  for (const evt of ["pointerdown", "mousedown", "click", "dblclick"]) {
    inlineEditorEl.addEventListener(evt, (e) => e.stopPropagation());
  }
}

function openInlineEditor(obj, isNew = false) {
  const editor = byId("inlineEditor");
  if (!editor) return;
  editingId = obj.id;
  const openedAt = Date.now();
  const isNote = obj.type === "note";
  const pos = worldToScreen({ x: obj.x, y: obj.y });
  const wPx = Math.max(isNote ? 200 : 180, (obj.w || 220) * cam.zoom);
  const hPx = Math.max(isNote ? 140 : 48, (obj.h || (isNote ? 160 : 44)) * cam.zoom);
  editor.style.left = `${Math.max(12, Math.min(viewW - wPx - 12, pos.x))}px`;
  editor.style.top = `${Math.max(12, Math.min(viewH - hPx - 12, pos.y))}px`;
  editor.style.width = `${wPx}px`;
  editor.style.height = `${hPx}px`;
  editor.style.background = isNote ? obj.fill || "#FEF08A" : effectiveCanvasBg();
  editor.style.color = displayColor(obj, darkSurface(effectiveCanvasBg()));
  editor.style.fontSize = `${Math.max(8, (obj.fontSize || sizes[obj.type]) * cam.zoom)}px`;
  editor.placeholder = isNote ? "Write a note…" : "Type text…";
  editor.value = obj.text || "";
  editor.hidden = false;
  render();

  // Focus after the current pointer event finishes so click-release cannot blur it.
  requestAnimationFrame(() => {
    editor.focus();
    const len = editor.value.length;
    editor.setSelectionRange(len, len);
  });

  let closed = false;
  const finish = (cancel = false) => {
    if (closed) return;
    closed = true;
    editor.removeEventListener("blur", onBlur);
    editor.removeEventListener("keydown", onKey);
    editor.removeEventListener("input", onInput);
    const text = editor.value.trim();
    const finalW = Math.max(120, Math.round(editor.offsetWidth / cam.zoom));
    const finalH = Math.max(isNote ? 100 : 36, Math.round(editor.offsetHeight / cam.zoom));
    editor.hidden = true;
    editingId = null;
    queueMicrotask(resumeSync);

    if (cancel || !text) {
      if (isNew) {
        state = { ...state, objects: state.objects.filter((o) => o.id !== obj.id) };
      }
      scheduleRender();
      return;
    }

    const updated = fitText(ctx, { ...obj, text, w: finalW, h: finalH, width: obj.width || 2 });
    if (isNew) {
      const base = { ...state, objects: state.objects.filter((o) => o.id !== obj.id) };
      remember(base);
      state = { ...base, objects: [...base.objects, updated] };
      selectedIds = new Set([updated.id]);
      selectTool("select");
      changed();

    } else {
      commit({ ...state, objects: state.objects.map((o) => (o.id === obj.id ? updated : o)) });
    }
  };

  const onInput = () => {
    if (!isNote) {
      editor.style.height = "auto";
      editor.style.height = `${Math.max(48, editor.scrollHeight + 4)}px`;
    }
  };

  const onBlur = () => {
    // Guard against immediate blur triggered by the originating click gesture.
    if (Date.now() - openedAt < 200) {
      requestAnimationFrame(() => {
        if (!closed) editor.focus();
      });
      return;
    }
    finish(false);
  };

  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      finish(true);
    } else if (
      e.key === "Enter" &&
      ((!isNote && !e.shiftKey) || (isNote && (e.ctrlKey || e.metaKey)))
    ) {
      e.preventDefault();
      finish(false);
    }
  };

  editor.addEventListener("input", onInput);
  editor.addEventListener("blur", onBlur);
  editor.addEventListener("keydown", onKey);
}

// --- Object Mutations ---
function duplicateSelected() {
  const list = selectedObjects();
  if (!list.length || !editable) return;
  const clones = list.map((sel) => {
    const clone = structuredClone(sel);
    clone.id = uid();
    clone.locked = false;
    return moveObj(clone, 24, 24);
  });
  selectedIds = new Set(clones.map((c) => c.id));
  commit({ ...state, objects: [...state.objects, ...clones] });
}

function deleteSelected() {
  const removable = selectedObjects().filter((o) => !o.locked).map((o) => o.id);
  if (!removable.length || !editable) return;
  const removeSet = new Set(removable);
  selectedIds.clear();
  commit({ ...state, objects: state.objects.filter((o) => !removeSet.has(o.id)) });
}

function toggleLockSelected() {
  const list = selectedObjects();
  if (!list.length || !editable) return;
  const shouldLock = list.some((o) => !o.locked);
  commit({
    ...state,
    objects: state.objects.map((o) => (selectedIds.has(o.id) ? { ...o, locked: shouldLock } : o)),
  });
  toast(shouldLock ? "Selection locked." : "Selection unlocked.");
}

function reorderSelected(toFront) {
  if (!selectedIds.size || !editable) return;
  const chosen = state.objects.filter((o) => selectedIds.has(o.id));
  const rest = state.objects.filter((o) => !selectedIds.has(o.id));
  commit({ ...state, objects: toFront ? [...rest, ...chosen] : [...chosen, ...rest] });
}

function nudgeSelected(dx, dy) {
  if (!selectedIds.size || !editable) return;
  let movedAny = false;
  const next = state.objects.map((o) => {
    if (!selectedIds.has(o.id) || o.locked) return o;
    movedAny = true;
    return moveObj(o, dx, dy);
  });
  if (movedAny) commit({ ...state, objects: next });
}

function moveObj(obj, dx, dy) {
  if (obj.points) {
    return { ...obj, points: obj.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) };
  }
  return { ...obj, x: (obj.x || 0) + dx, y: (obj.y || 0) + dy };
}

function resizeObj(obj, startBounds, handle, pt) {
  let { x, y, w, h } = startBounds;
  let r = x + w;
  let b = y + h;
  if (handle.includes("w")) x = pt.x;
  if (handle.includes("e")) r = pt.x;
  if (handle.includes("n")) y = pt.y;
  if (handle.includes("s")) b = pt.y;
  if (r - x < 16) {
    if (handle.includes("w")) x = r - 16;
    else r = x + 16;
  }
  if (b - y < 16) {
    if (handle.includes("n")) y = b - 16;
    else b = y + 16;
  }
  const nw = r - x;
  const nh = b - y;
  if (obj.points && obj.points.length) {
    const sx = startBounds.w ? nw / startBounds.w : 1;
    const sy = startBounds.h ? nh / startBounds.h : 1;
    return {
      ...obj,
      points: obj.points.map((p) => ({
        ...p,
        x: x + (p.x - startBounds.x) * sx,
        y: y + (p.y - startBounds.y) * sy,
      })),
    };
  }
  return { ...obj, x, y, w: nw, h: nh };
}

// --- Pointer Events ---
canvas.addEventListener("pointerdown", (event) => {
  byId("ctxMenu").hidden = true;

  if (event.pointerType === "touch") {
    activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (activeTouches.size === 2) {
      const [a, b] = [...activeTouches.values()];
      lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      roomActions.preview(gesture?.preview, "cancel");
      gesture = null;
      scheduleRender();
      return;
    }
  }

  if (event.button === 1 || spaceHeld || activeTool === "hand") {
    gesture = {
      id: event.pointerId,
      mode: "pan",
      startX: event.clientX,
      startY: event.clientY,
      camX: cam.x,
      camY: cam.y,
    };
    canvas.setPointerCapture(event.pointerId);
    canvas.setAttribute("data-cursor", "grabbing");
    return;
  }

  if (!editable || event.button !== 0) return;

  // Auto-close the properties panel when the user starts interacting with the canvas.
  if (propsOpen) {
    propsOpen = false;
    updateControls();
  }

  const pt = screenToWorld(event.clientX, event.clientY);

  // Select tool (single click, Shift+click multi-select, drag marquee box, move, resize)
  if (activeTool === "select") {
    const current = primarySelected();
    const handle = hitHandle(current, pt);
    if (handle) {
      gesture = {
        id: event.pointerId,
        mode: "resize",
        handle: handle.id,
        start: state,
        startObj: structuredClone(current),
        startBounds: bounds(current),
      };
      canvas.setPointerCapture(event.pointerId);
      return;
    }

    const found = [...state.objects].reverse().find((o) => hit(o, pt, 8 / cam.zoom));
    if (found) {
      if (event.shiftKey) {
        if (selectedIds.has(found.id)) selectedIds.delete(found.id);
        else selectedIds.add(found.id);
      } else if (!selectedIds.has(found.id)) {
        selectedIds = new Set([found.id]);
      }
      if (selectedIds.size === 1) syncPropsFromObject(found);
      const movable = selectedObjects().filter((o) => !o.locked);
      if (movable.length) {
        gesture = {
          id: event.pointerId,
          mode: "move",
          start: state,
          startMap: new Map(movable.map((o) => [o.id, structuredClone(o)])),
          startPt: pt,
        };
        canvas.setPointerCapture(event.pointerId);
      }
    } else {
      if (!event.shiftKey) selectedIds.clear();
      gesture = {
        id: event.pointerId,
        mode: "marquee",
        origin: pt,
        box: { x: pt.x, y: pt.y, w: 0, h: 0 },
        additive: event.shiftKey,
      };
      canvas.setPointerCapture(event.pointerId);
    }
    updateControls();
    scheduleRender();
    return;
  }

  // Text / Sticky Note tool (includes required width: 2 for Check.java!)
  if (activeTool === "text" || activeTool === "note") {
    event.preventDefault();
    const isNote = activeTool === "note";
    const obj = {
      id: uid(),
      type: isNote ? "note" : "text",
      x: pt.x,
      y: pt.y,
      w: 220,
      h: isNote ? 160 : 44,
      width: 2,
      ...inkSettings(),
      fontSize: sizes[activeTool],
      opacity: Number(byId("opacity").value) / 100,
      text: "",
    };
    if (isNote) obj.fill = byId("fillEnabled").checked ? byId("fillColor").value : "#FEF08A";
    if (drawStyle === "hand") obj.hand = true;
    state = { ...state, objects: [...state.objects, obj] };
    openInlineEditor(obj, true);
    return;
  }

  // Eraser tool
  if (activeTool === "eraser") {
    gesture = { id: event.pointerId, mode: "erase", start: state, removed: [] };
    canvas.setPointerCapture(event.pointerId);
    const idx = state.objects.findLastIndex((o) => !o.locked && hit(o, pt, 8 / cam.zoom));
    if (idx >= 0) {
      gesture.removed.push(state.objects[idx].id);
      state = { ...state, objects: state.objects.filter((_, i) => i !== idx) };
      scheduleRender();
    }
    return;
  }

  // Shapes: rectangle/ellipse use { x, y, w, h } (NO points!), line/arrow use { points }
  if (shapeTools.has(activeTool)) {
    const useFill = byId("fillEnabled").checked && boxShapes.has(activeTool);
    const base = {
      id: uid(),
      type: activeTool,
      ...inkSettings(),
      width: strokeWidthVal,
      opacity: Number(byId("opacity").value) / 100,
    };
    if (useFill) base.fill = byId("fillColor").value;
    if (drawStyle === "hand") base.hand = true;

    const preview = boxShapes.has(activeTool)
      ? { ...base, x: pt.x, y: pt.y, w: 0, h: 0 }
      : { ...base, points: [pt, pt] };

    gesture = { id: event.pointerId, mode: "shape", start: state, origin: pt, preview };
    roomActions.preview(preview, "start");
    canvas.setPointerCapture(event.pointerId);
    scheduleRender();
    return;
  }

  // Pen / Highlighter
  const isHi = activeTool === "highlighter";
  const hasPressure = !isHi && event.pointerType === "pen" && event.pressure > 0;
  const stroke = {
    id: uid(),
    type: isHi ? "highlighter" : "pen",
    ...inkSettings(),
    width: isHi ? Math.max(14, strokeWidthVal * 3) : strokeWidthVal,
    opacity: isHi ? 0.35 : Number(byId("opacity").value) / 100,
    pressure: hasPressure,
    points: [hasPressure ? { x: pt.x, y: pt.y, pressure: event.pressure } : pt],
  };
  gesture = { id: event.pointerId, mode: "draw", start: state, preview: stroke };
  roomActions.preview(stroke, "start");
  canvas.setPointerCapture(event.pointerId);
  scheduleRender();
});

canvas.addEventListener("pointermove", (event) => {
  if (event.pointerType === "touch" && activeTouches.has(event.pointerId)) {
    activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (activeTouches.size === 2 && lastPinchDist) {
      const [a, b] = [...activeTouches.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const rect = canvas.getBoundingClientRect();
      zoomAt(dist / lastPinchDist, midX - rect.left, midY - rect.top);
      lastPinchDist = dist;
      return;
    }
  }

  if (!gesture) {
    if (activeTool === "select" && !spaceHeld) {
      const pt = screenToWorld(event.clientX, event.clientY);
      const h = hitHandle(primarySelected(), pt);
      canvas.setAttribute("data-cursor", h ? h.cursor : "default");
    }
    return;
  }

  if (gesture.id !== event.pointerId) return;

  if (gesture.mode === "pan") {
    cam.x = gesture.camX + (event.clientX - gesture.startX);
    cam.y = gesture.camY + (event.clientY - gesture.startY);
    scheduleRender();
    return;
  }

  const pt = screenToWorld(event.clientX, event.clientY);

  if (gesture.mode === "marquee") {
    gesture.box = rectFromPoints(gesture.origin, pt);
    scheduleRender();
  } else if (gesture.mode === "draw") {
    const p = gesture.preview.pressure
      ? { x: pt.x, y: pt.y, pressure: event.pressure || 0.5 }
      : pt;
    const prev = gesture.preview.points.at(-1);
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 1.2) {
      gesture.preview.points.push(p);
      roomActions.preview(gesture.preview);
      scheduleRender();
    }
  } else if (gesture.mode === "shape") {
    if (boxShapes.has(gesture.preview.type)) {
      const r = rectFromPoints(gesture.origin, pt);
      gesture.preview = { ...gesture.preview, x: r.x, y: r.y, w: r.w, h: r.h };
    } else {
      gesture.preview = { ...gesture.preview, points: [gesture.origin, pt] };
    }
    roomActions.preview(gesture.preview);
    scheduleRender();
  } else if (gesture.mode === "erase") {
    const idx = state.objects.findLastIndex((o) => !o.locked && hit(o, pt, 8 / cam.zoom));
    if (idx >= 0) {
      gesture.removed.push(state.objects[idx].id);
      state = { ...state, objects: state.objects.filter((_, i) => i !== idx) };
      scheduleRender();
    }
  } else if (gesture.mode === "move") {
    const dx = pt.x - gesture.startPt.x;
    const dy = pt.y - gesture.startPt.y;
    state = {
      ...state,
      objects: state.objects.map((o) =>
        gesture.startMap.has(o.id) ? moveObj(gesture.startMap.get(o.id), dx, dy) : o
      ),
    };
    scheduleRender();
  } else if (gesture.mode === "resize") {
    const resized = resizeObj(gesture.startObj, gesture.startBounds, gesture.handle, pt);
    state = { ...state, objects: state.objects.map((o) => (o.id === resized.id ? resized : o)) };
    scheduleRender();
  }
});

canvas.addEventListener("pointerup", (event) => {
  if (event.pointerType === "touch") {
    activeTouches.delete(event.pointerId);
    if (activeTouches.size < 2) lastPinchDist = null;
  }

  if (!gesture || gesture.id !== event.pointerId) return;
  const g = gesture;
  gesture = null;

  if (g.mode === "pan") {
    updateControls();
    return;
  }

  if (g.mode === "marquee") {
    if (g.box.w > 4 || g.box.h > 4) {
      const next = g.additive ? new Set(selectedIds) : new Set();
      for (const o of state.objects) {
        if (rectsOverlap(g.box, bounds(o))) next.add(o.id);
      }
      selectedIds = next;
    }
    updateControls();
    scheduleRender();
    return;
  }

  if (g.mode === "draw" || g.mode === "shape") {
    let obj = g.preview;
    if (g.mode === "draw") {
      obj = { ...obj, points: trimStrokeHook(obj.points) };
    } else if (boxShapes.has(obj.type) && obj.w <= 6 && obj.h <= 6) {
      // Single click places a clean default-sized shape.
      obj = { ...obj, w: 140, h: 90 };
    } else if (!boxShapes.has(obj.type)) {
      const dist = Math.hypot(obj.points[1].x - obj.points[0].x, obj.points[1].y - obj.points[0].y);
      if (dist <= 6) {
        obj = {
          ...obj,
          points: [obj.points[0], { x: obj.points[0].x + 140, y: obj.points[0].y }],
        };
      }
    }
    const valid = g.mode === "draw" ? obj.points.length >= 1 : true;
    if (valid) {
      remember(g.start);
      state = { ...state, objects: [...state.objects, obj] };
      if (g.mode === "shape") selectedIds = new Set([obj.id]);
      roomActions.preview(obj, "end");
      changed();
      flushPatchQueue();

    } else {
      scheduleRender();
    }
    return;
  }

  if (g.mode === "erase" && g.removed.length) {
    remember(g.start);
    changed();

    return;
  }

  if (g.mode === "move" || g.mode === "resize") {
    if (state !== g.start) {
      remember(g.start);
      changed();
      drain();
    }
  }
});

canvas.addEventListener("pointercancel", (event) => {
  activeTouches.delete(event.pointerId);
  if (gesture?.id === event.pointerId) {
    roomActions.preview(gesture.preview, "cancel");
    if (gesture.start) state = gesture.start;
    gesture = null;
    changed();
  }
});

canvas.addEventListener("dblclick", (event) => {
  if (!editable) return;
  const pt = screenToWorld(event.clientX, event.clientY);
  const found = [...state.objects].reverse().find((o) => hit(o, pt, 8 / cam.zoom));
  if (found && (found.type === "text" || found.type === "note") && !found.locked) {
    selectedIds = new Set([found.id]);
    openInlineEditor(found, false);
  }
});

canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) {
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
    } else {
      cam.x -= event.deltaX;
      cam.y -= event.deltaY;
      scheduleRender();
    }
  },
  { passive: false }
);

canvas.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  const menu = byId("ctxMenu");
  if (!menu) return;
  const pt = screenToWorld(event.clientX, event.clientY);
  const found = [...state.objects].reverse().find((o) => hit(o, pt, 8 / cam.zoom));
  if (found && !selectedIds.has(found.id)) {
    selectedIds = new Set([found.id]);
    scheduleRender();
  }
  const hasSel = selectedIds.size > 0 && editable;
  for (const item of menu.querySelectorAll("[data-ctx]")) {
    const action = item.dataset.ctx;
    if (["duplicate", "lock", "front", "back", "delete"].includes(action)) {
      item.disabled = !hasSel;
    }
  }
  menu.style.left = `${Math.min(window.innerWidth - 204, event.clientX)}px`;
  menu.style.top = `${Math.min(window.innerHeight - 260, event.clientY)}px`;
  menu.hidden = false;
});

byId("ctxMenu").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-ctx]");
  if (!btn) return;
  byId("ctxMenu").hidden = true;
  switch (btn.dataset.ctx) {
    case "duplicate": duplicateSelected(); break;
    case "lock": toggleLockSelected(); break;
    case "front": reorderSelected(true); break;
    case "back": reorderSelected(false); break;
    case "delete": deleteSelected(); break;
    case "fit": fitToScreen(); break;
    case "export": exportPNG(); break;
  }
});

document.addEventListener("click", (e) => {
  if (!e.target.closest("#ctxMenu")) byId("ctxMenu").hidden = true;
  if (!e.target.closest(".wb-flyout-anchor")) {
    byId("shapesFlyout")?.setAttribute("data-open", "false");
    byId("shapesToggle")?.setAttribute("aria-expanded", "false");
  }
});

// --- UI Control Bindings ---
for (const btn of document.querySelectorAll("[data-tool]")) {
  btn.addEventListener("click", () => selectTool(btn.dataset.tool, true));
}

byId("propsClose")?.addEventListener("click", () => {
  propsOpen = false;
  updateControls();
});

byId("shapesToggle")?.addEventListener("click", (e) => {
  e.stopPropagation();
  propsOpen = false;
  updateControls();
  const flyout = byId("shapesFlyout");
  const open = flyout.getAttribute("data-open") === "true";
  flyout.setAttribute("data-open", String(!open));
  e.currentTarget.setAttribute("aria-expanded", String(!open));
});

for (const sw of document.querySelectorAll("#strokeSwatches .wb-swatch")) {
  sw.addEventListener("click", () => {
    const mode = sw.dataset.color;
    inkMode = mode;
    if (mode !== "auto") byId("ink").value = mode;
    markSwatch(mode);
    applyPropToSelection(inkSettings());
    // Close the panel after picking a colour so the canvas stays clear.
    propsOpen = false;
    updateControls();
  });
}

function dismissProperties() {
  propsOpen = false;
  updateControls();
}
document.addEventListener("pointerdown", e => {
  if (propsOpen && !e.target.closest("#propsPanel, [data-tool]")) dismissProperties();
});
byId("ink").addEventListener("change", dismissProperties);
byId("fillColor").addEventListener("change", dismissProperties);
byId("ink").addEventListener("input", (e) => {
  inkMode = e.target.value;
  markSwatch(e.target.value);
  applyPropToSelection({ color: e.target.value, autoInk: false });
});

byId("fillEnabled").addEventListener("change", (e) => {
  applyPropToSelection({ fill: e.target.checked ? byId("fillColor").value : undefined });
});

byId("fillColor").addEventListener("input", (e) => {
  if (byId("fillEnabled").checked) applyPropToSelection({ fill: e.target.value });
});

for (const btn of document.querySelectorAll(".wb-width-btn")) {
  btn.addEventListener("click", () => {
    strokeWidthVal = Number(btn.dataset.width);
    markWidth(strokeWidthVal);
    applyPropToSelection({ width: strokeWidthVal });
  });
}

byId("opacity").addEventListener("input", (e) => {
  const pct = Number(e.target.value);
  byId("opacityValue").textContent = `${pct}%`;
  applyPropToSelection({ opacity: pct / 100 });
});

for (const btn of document.querySelectorAll("[data-style]")) {
  btn.addEventListener("click", () => {
    const s = btn.dataset.style;
    setStyleToggle(s);
    applyPropToSelection({ hand: s === "hand" });
  });
}

byId("bg").addEventListener("change", (e) => {
  commit({ ...state, background: e.target.value });
});

byId("miniAuto").addEventListener("click", () => {
  inkMode = "auto";
  markSwatch(inkMode);
  applyPropToSelection(inkSettings());
});
byId("miniColor")?.addEventListener("input", (e) => applyPropToSelection({ color: e.target.value, autoInk: false }));
byId("miniDup")?.addEventListener("click", duplicateSelected);
byId("miniLock")?.addEventListener("click", toggleLockSelected);
byId("miniDel")?.addEventListener("click", deleteSelected);

byId("undo").addEventListener("click", () => {
  if (!undo.length || !editable) return;
  redo.push(state);
  state = undo.pop();
  selectedIds.clear();
  changed();
});

byId("redo").addEventListener("click", () => {
  if (!redo.length || !editable) return;
  undo.push(state);
  state = redo.pop();
  selectedIds.clear();
  changed();
});

byId("zoomIn").addEventListener("click", () => zoomAt(1.2));
byId("zoomOut").addEventListener("click", () => zoomAt(1 / 1.2));
byId("zoomReset").addEventListener("click", () => {
  cam.zoom = 1;
  updateZoomUI();
  scheduleRender();
});
byId("fitScreen").addEventListener("click", fitToScreen);

byId("clear")?.addEventListener("click", () => {
  if (state.objects.length && confirm("Clear the drawing? You can undo this.")) {
    selectedIds.clear();
    commit({ ...state, objects: [] });
  }
});

function saveNow() {
  clearTimeout(saveTimer);
  if (pending) return send(pending.path, pending.body);
  if (state === saved) return toast("All changes saved.");
  flushPatchQueue();
}
byId("save")?.addEventListener("click", saveNow);

function exportPNG() {
  if ([...images.values()].some((img) => !img)) {
    toast("PNG export requires all images to finish loading.");
    return;
  }
  let left = 0, top = 0, right = 1600, bottom = 1000;
  if (state.objects.length) {
    left = Infinity; top = Infinity; right = -Infinity; bottom = -Infinity;
    for (const o of state.objects) {
      const b = bounds(o);
      left = Math.min(left, b.x - 40);
      top = Math.min(top, b.y - 40);
      right = Math.max(right, b.x + b.w + 40);
      bottom = Math.max(bottom, b.y + b.h + 40);
    }
  }
  const off = document.createElement("canvas");
  off.width = Math.max(100, Math.round(right - left));
  off.height = Math.max(100, Math.round(bottom - top));
  const octx = off.getContext("2d");
  octx.fillStyle = state.background || "#ffffff";
  octx.fillRect(0, 0, off.width, off.height);
  octx.translate(-left, -top);
  for (const obj of state.objects) paintObject(octx, obj, darkSurface(state.background || "#ffffff"), images);

  off.toBlob((blob) => {
    if (!blob) {
      toast("PNG export failed.");
      return;
    }
    const link = document.createElement("a");
    link.download = "drawzen-board.png";
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    toast("Exported PNG.");
  });
}
byId("export").addEventListener("click", exportPNG);

// --- Right Dock (Chat / People / History) ---
const dock = byId("rightDock");
let roomActions = null;


function setDockOpen(open, tabName = null) {
  dock.hidden = !open;
  if (open && tabName) switchDockTab(tabName);
  const explainerOpen = open && !byId("panelExplain").hidden;
  byId("dockToggle").setAttribute("aria-expanded", String(open));
  byId("zensAssistantToggle").setAttribute("aria-expanded", String(explainerOpen));
  byId("zensAssistantToggle").hidden = open;
  if (open && !byId("panelChat").hidden) roomActions?.clearUnread?.();
  resizeCanvas();
}

function switchDockTab(name) {
  for (const tab of document.querySelectorAll(".wb-dock-tab")) {
    tab.setAttribute("aria-selected", String(tab.dataset.tab === name));
  }
  byId("panelChat").hidden = name !== "chat";
  byId("panelPeople").hidden = name !== "people";
  byId("panelHistory").hidden = name !== "history";
  byId("panelExplain").hidden = name !== "explain";
  if (name === "chat") roomActions?.clearUnread?.();
}

byId("dockToggle").addEventListener("click", () => setDockOpen(dock.hidden));
byId("zensAssistantToggle").addEventListener("click", () => setDockOpen(true, "explain"));
byId("dockClose").addEventListener("click", () => setDockOpen(false));
byId("openHistoryBtn").addEventListener("click", () => setDockOpen(true, "history"));

for (const tab of document.querySelectorAll(".wb-dock-tab")) {
  tab.addEventListener("click", () => switchDockTab(tab.dataset.tab));
}

function createExplainerImage(objectIds) {
  if (state !== saved || pending || sending || stale) {
    throw new Error("Save the board and wait for confirmation before requesting an explanation.");
  }
  const objects = objectIds.length
    ? saved.objects.filter((object) => objectIds.includes(object.id))
    : saved.objects;
  if (objects.some((object) => object.type === "image" && !images.get(object.src))) {
    throw new Error("Wait for board images to finish loading before explaining.");
  }

  const contentBounds = objects.map(bounds);
  let left = 0;
  let top = 0;
  let right = 900;
  let bottom = 600;
  if (contentBounds.length) {
    left = Math.min(...contentBounds.map((box) => box.x));
    top = Math.min(...contentBounds.map((box) => box.y));
    right = Math.max(...contentBounds.map((box) => box.x + box.w));
    bottom = Math.max(...contentBounds.map((box) => box.y + box.h));
  }

  const padding = 48;
  const worldWidth = Math.max(100, right - left + padding * 2);
  const worldHeight = Math.max(100, bottom - top + padding * 2);
  const originX = left - padding;
  const originY = top - padding;
  let scale = Math.min(1, 1536 / worldWidth, 1536 / worldHeight);

  for (let attempt = 0; attempt < 5; attempt++) {
    const snapshot = document.createElement("canvas");
    snapshot.width = Math.max(1, Math.ceil(worldWidth * scale));
    snapshot.height = Math.max(1, Math.ceil(worldHeight * scale));
    const snapshotContext = snapshot.getContext("2d");
    snapshotContext.fillStyle = saved.background || "#ffffff";
    snapshotContext.fillRect(0, 0, snapshot.width, snapshot.height);
    snapshotContext.setTransform(scale, 0, 0, scale, -originX * scale, -originY * scale);
    for (const object of objects) paintObject(snapshotContext, object, darkSurface(saved.background || "#ffffff"), images);

    for (const quality of [0.82, 0.68, 0.54]) {
      const image = snapshot.toDataURL("image/jpeg", quality);
      if (image.length <= 1_400_000) return image;
    }
    scale *= 0.75;
  }

  throw new Error("This board is too detailed to send for visual explanation.");
}

function addWrittenLesson(topic, lesson) {
  if (
    typeof lesson?.explanation !== "string" ||
    !Array.isArray(lesson.keyPoints) ||
    !Array.isArray(lesson.diagram?.nodes) ||
    !Array.isArray(lesson.diagram?.links)
  ) {
    throw new Error("The generated explanation or diagram is incomplete.");
  }

  const body = `${lesson.explanation}\n\nKey ideas:\n${lesson.keyPoints
    .map((point) => `- ${point}`)
    .join("\n")}`;
  if (body.length > 2000) throw new Error("This explanation is too long to add to the board.");
  const width = 480;
  const lines = body.split("\n").reduce((count, line) => count + Math.max(1, Math.ceil(line.length / 48)), 0);
  const height = Math.max(280, Math.min(900, lines * 25 + 56));
  const rect = canvas.getBoundingClientRect();
  const center = screenToWorld(rect.left + viewW / 2, rect.top + viewH / 2);
  const layoutWidth = 1520;
  const layoutHeight = 1000;
  const originX = Math.max(-100000, Math.min(100000 - layoutWidth, center.x - layoutWidth / 2));
  const originY = Math.max(-100000, Math.min(100000 - layoutHeight, center.y - layoutHeight / 2));
  const pen = (points, color = "#5148C8", strokeWidth = 3) => ({
    id: uid(),
    type: "pen",
    points,
    width: strokeWidth,
    color,
    opacity: 1,
  });
  const objects = [
    {
      id: uid(),
      type: "text",
      x: originX,
      y: originY,
      w: layoutWidth,
      h: 64,
      width: 1,
      color: "#272636",
      opacity: 1,
      fontSize: 38,
      hand: true,
      text: topic,
    },
    pen([
      { x: originX + 20, y: originY + 78 },
      { x: originX + 280, y: originY + 82 },
      { x: originX + 560, y: originY + 76 },
    ], "#8261F1", 4),
  ];
  const note = {
    id: uid(),
    type: "note",
    x: originX,
    y: originY + 116,
    w: width,
    h: height,
    width: 2,
    color: "#1E2028",
    opacity: 1,
    fontSize: 18,
    text: body,
    fill: "#FEF08A",
  };
  objects.push(note);

  const diagramX = originX + 540;
  const diagramTitle = {
    id: uid(),
    type: "text",
    x: diagramX,
    y: originY + 118,
    w: layoutWidth - 540,
    h: 48,
    width: 1,
    color: "#272636",
    opacity: 1,
    fontSize: 26,
    hand: true,
    text: "How it works",
  };
  objects.push(diagramTitle);

  const boxWidth = 150;
  const boxHeight = 118;
  const nodeCenters = lesson.diagram.nodes.map((label, index) => {
    if (lesson.diagram.layout === "cycle") {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / lesson.diagram.nodes.length;
      return {
        label,
        x: diagramX + 490 + Math.cos(angle) * 315,
        y: originY + 610 + Math.sin(angle) * 235,
      };
    }
    return {
      label,
      x: diagramX + 75 + index * 180,
      y: originY + 570,
    };
  });

  for (const link of lesson.diagram.links) {
    const source = nodeCenters[link.from];
    const target = nodeCenters[link.to];
    if (!source || !target) throw new Error("The generated diagram contains an invalid connection.");
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const distance = Math.hypot(dx, dy);
    if (!distance) throw new Error("The generated diagram contains an invalid connection.");
    const ux = dx / distance;
    const uy = dy / distance;
    const sourceEdge = Math.min(
      (boxWidth / 2) / Math.max(Math.abs(ux), 0.001),
      (boxHeight / 2) / Math.max(Math.abs(uy), 0.001)
    );
    const targetEdge = Math.min(
      (boxWidth / 2) / Math.max(Math.abs(ux), 0.001),
      (boxHeight / 2) / Math.max(Math.abs(uy), 0.001)
    );
    const start = { x: source.x + ux * sourceEdge, y: source.y + uy * sourceEdge };
    const end = { x: target.x - ux * targetEdge, y: target.y - uy * targetEdge };
    const headBase = { x: end.x - ux * 20, y: end.y - uy * 20 };
    const perpendicular = { x: -uy * 10, y: ux * 10 };
    objects.push(
      pen([start, end], "#5148C8", 3),
      pen([
        { x: headBase.x + perpendicular.x, y: headBase.y + perpendicular.y },
        end,
        { x: headBase.x - perpendicular.x, y: headBase.y - perpendicular.y },
      ], "#5148C8", 3)
    );

    if (link.label) {
      const midpoint = {
        x: (start.x + end.x) / 2 - uy * 26,
        y: (start.y + end.y) / 2 + ux * 26,
      };
      objects.push({
        id: uid(),
        type: "note",
        x: midpoint.x - 68,
        y: midpoint.y - 20,
        w: 136,
        h: 40,
        width: 1,
        color: "#272636",
        opacity: 1,
        fontSize: 14,
        text: link.label,
        fill: "#FFFFFF",
      });
    }
  }

  const fills = ["#EDEBFF", "#E9F7F1", "#FFF1D6", "#FCE7F3", "#E0F2FE"];
  for (const [index, node] of nodeCenters.entries()) {
    const x = node.x - boxWidth / 2;
    const y = node.y - boxHeight / 2;
    objects.push({
      id: uid(),
      type: "rectangle",
      x,
      y,
      w: boxWidth,
      h: boxHeight,
      width: 3,
      color: "#5148C8",
      opacity: 1,
      fill: fills[index % fills.length],
      hand: true,
    });
    objects.push({
      id: uid(),
      type: "text",
      x: x + 12,
      y: y + 12,
      w: boxWidth - 24,
      h: boxHeight - 24,
      width: 1,
      color: "#272636",
      opacity: 1,
      fontSize: 17,
      text: node.label,
    });
  }

  commitAiObjects(objects, note.id);
}

function commitAiObjects(objects, selectedId) {
  if (!editable) throw new Error("Only board editors can add AI-generated content.");
  if (state !== saved || pending || sending || stale) {
    throw new Error("Save the board and wait for confirmation before adding AI-generated content.");
  }
  if (!objects.length) throw new Error("The generated result contains nothing to add.");
  selectedIds = new Set([selectedId]);
  commit({ ...state, objects: [...state.objects, ...objects] });
  selectTool("select");
}

function addRequestedDrawing(result) {
  if (!Array.isArray(result?.drawings) || !result.drawings.length || result.drawings.length > 12) {
    throw new Error("The generated drawing is empty or too large.");
  }
  const rect = canvas.getBoundingClientRect();
  const center = screenToWorld(rect.left + viewW / 2, rect.top + viewH / 2);
  const layoutWidth = 1200;
  const layoutHeight = 700;
  const originX = Math.max(-100000, Math.min(100000 - layoutWidth, center.x - layoutWidth / 2));
  const originY = Math.max(-100000, Math.min(100000 - layoutHeight, center.y - layoutHeight / 2));
  const unitsPerCm = 96 / 2.54;
  const color = isDark() ? "#C4B5FD" : "#5148C8";
  const objects = [];

  for (const command of result.drawings) {
    let points = [];
    let x;
    let y;
    let width;
    let height;
    let type;

    if (command.type === "path") {
      if (!Array.isArray(command.points) || command.points.length < 2 || command.points.length > 40) {
        throw new Error("The generated drawing contains an invalid pen path.");
      }
      points = command.points.map((point) => ({
        x: originX + point.x * layoutWidth,
        y: originY + point.y * layoutHeight,
      }));
      if (command.closed) points.push({ ...points[0] });
      type = "pen";
      x = Math.min(...points.map((point) => point.x));
      y = Math.min(...points.map((point) => point.y));
      width = Math.max(...points.map((point) => point.x)) - x;
      height = Math.max(...points.map((point) => point.y)) - y;
    } else {
      if (
        !["circle", "ellipse", "rectangle", "square", "triangle"].includes(command.type) ||
        !Number.isFinite(command.centerX) ||
        !Number.isFinite(command.centerY)
      ) {
        throw new Error("The generated drawing contains an unsupported shape.");
      }
      width =
        (command.type === "circle" ? command.radiusCm * 2 : command.widthCm) * unitsPerCm;
      height =
        (command.type === "circle" ? command.radiusCm * 2 : command.heightCm) * unitsPerCm;
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new Error("The generated shape has invalid dimensions.");
      }
      const shapeCenterX = Math.max(
        originX + width / 2,
        Math.min(originX + layoutWidth - width / 2, originX + command.centerX * layoutWidth)
      );
      const shapeCenterY = Math.max(
        originY + height / 2,
        Math.min(originY + layoutHeight - height / 2, originY + command.centerY * layoutHeight)
      );
      x = shapeCenterX - width / 2;
      y = shapeCenterY - height / 2;

      if (command.type === "triangle") {
        points = [
          { x: shapeCenterX, y },
          { x: x + width, y: y + height },
          { x, y: y + height },
          { x: shapeCenterX, y },
        ];
        type = "pen";
      } else {
        type = command.type === "circle" || command.type === "ellipse" ? "ellipse" : "rectangle";
      }
    }

    const shape = {
      id: uid(),
      type,
      color,
      width: 4,
      opacity: 1,
      ...(type === "pen" ? { points } : { x, y, w: width, h: height }),
      ...(type === "rectangle" ? { hand: true } : {}),
    };
    objects.push(shape);

    if (typeof command.label === "string" && command.label.trim()) {
      objects.push({
        id: uid(),
        type: "text",
        x: x + width / 2 - 200,
        y: y + height + 12,
        w: 400,
        h: 38,
        width: 1,
        color,
        opacity: 1,
        fontSize: 18,
        text: command.label.trim(),
      });
    }
  }

  commitAiObjects(objects, objects[0].id);
}

function addAiResult(topic, result) {
  if (result?.intent === "drawing") {
    addRequestedDrawing(result);
    return;
  }
  if (result?.intent === "lesson") {
    addWrittenLesson(topic, result);
    return;
  }
  throw new Error("The AI result did not contain a supported lesson or drawing.");
}

initExplainer(() => [...selectedIds], createExplainerImage, addAiResult);
// --- Keyboard Shortcuts ---
document.addEventListener("keydown", (event) => {
  const tag = document.activeElement?.tagName;
  const typing =
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    document.activeElement?.isContentEditable;
  if (typing) return;

  if (event.code === "Space" && !spaceHeld) {
    spaceHeld = true;
    updateControls();
    return;
  }

  if (event.key === "?") {
    openDialog("shortcutsDialog");
    return;
  }

  if (event.key === "Escape") {
    selectedIds.clear();
    propsOpen = false;
    byId("ctxMenu").hidden = true;
    byId("shapesFlyout")?.setAttribute("data-open", "false");
    scheduleRender();
    updateControls();
    return;
  }

  // Arrow-key nudging (1px, or 10px with Shift)
  if (
    selectedIds.size > 0 &&
    ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
  ) {
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    if (event.key === "ArrowUp") nudgeSelected(0, -step);
    else if (event.key === "ArrowDown") nudgeSelected(0, step);
    else if (event.key === "ArrowLeft") nudgeSelected(-step, 0);
    else if (event.key === "ArrowRight") nudgeSelected(step, 0);
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (editable) saveNow();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) byId("redo").click();
    else byId("undo").click();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
    event.preventDefault();
    byId("redo").click();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
    event.preventDefault();
    duplicateSelected();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key === "0") {
    event.preventDefault();
    byId("zoomReset").click();
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    if (selectedIds.size) {
      event.preventDefault();
      deleteSelected();
    }
    return;
  }
  if (event.key === "+" || event.key === "=") {
    zoomAt(1.2);
    return;
  }
  if (event.key === "-") {
    zoomAt(1 / 1.2);
    return;
  }

  if (!editable) return;
  switch (event.key.toLowerCase()) {
    case "v": selectTool("select"); break;
    case "h": selectTool("hand"); break;
    case "p": selectTool("pen"); break;
    case "e": selectTool("eraser"); break;
    case "r": selectTool("rectangle"); break;
    case "t": selectTool("text"); break;
    case "n": selectTool("note"); break;
    case "i": byId("imageInput")?.click(); break;
  }
});

document.addEventListener("keyup", (event) => {
  if (event.code === "Space") {
    spaceHeld = false;
    updateControls();
  }
});

// --- Image Import & Annotate (button, drag-drop, Ctrl+V paste) ---
const MAX_IMG_DIM = 1024;
const MAX_SRC_LEN = 940000; // Stays safely under Check.java's 950,000 limit.

function insertImageFile(file) {
  if (!editable) {
    toast("Viewers cannot add images.");
    return;
  }
  if (!file || !file.type.startsWith("image/")) {
    toast("Please choose an image file (PNG, JPG, WebP, or GIF).");
    return;
  }
  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(objectUrl);
    let w = img.naturalWidth || 400;
    let h = img.naturalHeight || 300;
    const fit = Math.min(1, MAX_IMG_DIM / Math.max(w, h));
    w = Math.max(1, Math.round(w * fit));
    h = Math.max(1, Math.round(h * fit));

    // Re-encode as PNG (required by Check.java) and shrink if base64 exceeds limit.
    let src = "";
    const off = document.createElement("canvas");
    for (let attempt = 0; attempt < 5; attempt++) {
      off.width = Math.max(1, w);
      off.height = Math.max(1, h);
      const octx = off.getContext("2d");
      octx.clearRect(0, 0, off.width, off.height);
      octx.drawImage(img, 0, 0, off.width, off.height);
      src = off.toDataURL("image/png");
      if (src.startsWith("data:image/png;base64,iVBORw0KGgo") && src.length <= MAX_SRC_LEN) break;
      w = Math.max(1, Math.round(w * 0.78));
      h = Math.max(1, Math.round(h * 0.78));
    }

    if (!src.startsWith("data:image/png;base64,iVBORw0KGgo") || src.length > MAX_SRC_LEN) {
      toast("Image is too large even after resizing. Try a smaller picture.");
      return;
    }

    // Place centered in the current viewport at a comfortable display size.
    const center = screenToWorld(
      canvas.getBoundingClientRect().left + viewW / 2,
      canvas.getBoundingClientRect().top + viewH / 2
    );
    const dispScale = Math.min(1, 560 / Math.max(w, h));
    const dw = Math.round(w * dispScale);
    const dh = Math.round(h * dispScale);

    const obj = {
      id: uid(),
      type: "image",
      src,
      x: Math.round(center.x - dw / 2),
      y: Math.round(center.y - dh / 2),
      w: Math.max(16, dw),
      h: Math.max(16, dh),
      color: "#000000",
      width: 1,
      opacity: 1,
    };

    const cached = new Image();
    cached.onload = () => {
      images.set(src, cached);
      painted = null;
      scheduleRender();
    };
    cached.src = src;

    selectedIds = new Set([obj.id]);
    commit({ ...state, objects: [...state.objects, obj] });
    toast("Image added — draw with Pen (P) or Highlighter to annotate.");
  };
  img.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    toast("Could not read that image file.");
  };
  img.src = objectUrl;
}

byId("imageToolBtn")?.addEventListener("click", () => byId("imageInput")?.click());
byId("imageInput")?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) insertImageFile(file);
  e.target.value = "";
});

// Drag-and-drop onto canvas stage
let dragDepth = 0;
const dropOverlay = byId("dropOverlay");
stage.addEventListener("dragenter", (e) => {
  if (!editable || !e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
  dragDepth += 1;
  if (dropOverlay) dropOverlay.hidden = false;
});
stage.addEventListener("dragover", (e) => {
  if (!editable || !e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
});
stage.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0 && dropOverlay) dropOverlay.hidden = true;
});
stage.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  if (dropOverlay) dropOverlay.hidden = true;
  const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith("image/"));
  if (file) insertImageFile(file);
});

// Clipboard paste (Ctrl+V screenshots / copied images)
document.addEventListener("paste", (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (!item) return;
  const file = item.getAsFile();
  if (file) {
    e.preventDefault();
    insertImageFile(file);
  }
});

// Immediately repaint the canvas whenever data-theme changes.
new MutationObserver(() => {
  const dark = darkSurface(effectiveCanvasBg());
  if (inkMode === "auto") byId("ink").value = displayColor(inkSettings(), dark);
  if (editingId) {
    const obj = state.objects.find(o => o.id === editingId);
    if (obj) {
      inlineEditorEl.style.color = displayColor(obj, dark);
      if (obj.type === "text") inlineEditorEl.style.background = effectiveCanvasBg();
    }
  }
  scheduleRender();
}).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme"],
});

// --- Server Sync (unchanged contract) ---
let newest = null;
let delayedAck = null;
function resumeSync() {
  if (gesture || editingId) return;
  if (delayedAck) delayedAck();
  drain();
  if (state !== saved && !pending && !stale) queuePatch();
}
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(type, resumeSync);
}
function receive(snapshot) {
  if (!newest || snapshot.revision >= newest.revision) newest = snapshot;
  drain();
}

function drain() {
  // Pen and shape previews live on a separate layer, so friends can draw underneath.
  const busy = gesture && !["draw", "shape"].includes(gesture.mode);
  if (stale || !newest || sending || pending || busy || editingId || state !== saved) return;
  const snap = newest;
  newest = null;
  if (snap.revision <= revision) return;
  if (snap.drawing && saved.background === snap.background && JSON.stringify(saved.objects) === snap.drawing) {
    revision = snap.revision;
    return;
  }
  // Preserve references to unchanged objects so append-only updates reuse the canvas.
  let objects = snap.objects;
  if (snap.patch && revision + 1 === snap.revision && !snap.patch.remove.length) {
    objects = saved.objects.concat(snap.patch.add);
  }
  state = saved = { objects, background: snap.background };
  if (gesture) gesture.start = state;
  revision = snap.revision;
  undo.length = redo.length = 0;
  selectedIds.clear();
  loadImages();
  changed();
}

async function send(path, fields) {
  if (!editable || sending || stale || gesture || editingId) return;
  pending ??= { path, local: state, body: { ...fields, base: revision, requestId: uid() } };
  let confirmed = false;
  sending = true;
  changed();
  try {
    const ack = await request(pending.path, "POST", pending.body);
    if (!Number.isSafeInteger(ack?.revision)) throw Error("Missing acknowledgement.");
    if (!ack.compact && (gesture || editingId)) {
      await new Promise(resolve => { delayedAck = resolve; });
      delayedAck = null;
    }
    const base = pending.local;
    saved = base;
    if (!ack.compact && (ack.drawing !== JSON.stringify(base.objects) || ack.background !== base.background)) {
      const server = { objects: JSON.parse(ack.drawing), background: ack.background };
      undo.length = redo.length = 0;
      if (state === base) state = server;
      else {
        // Keep edits made during the POST while accepting other members' strokes.
        const before = new Map(base.objects.map(o => [o.id,o]));
        const after = new Map(server.objects.map(o => [o.id,o]));
        const current = new Map(state.objects.map(o => [o.id,o]));
        const kept = server.objects.filter(o => !before.has(o.id) || current.has(o.id));
        const local = state.objects.filter(o => !before.has(o.id) || after.has(o.id))
          .map(o => before.get(o.id) === o ? after.get(o.id) : o);
        // Keep the server's stacking order when we only added or erased objects.
        const retained = base.objects.filter(o => current.has(o.id) && after.has(o.id));
        const simple = retained.every((o,i) => current.get(o.id) === o && local[i]?.id === o.id);
        const objects = simple ? [...kept, ...local.filter(o => !before.has(o.id))]
          : [...server.objects.filter(o => !before.has(o.id)), ...local];
        state = { objects,
          background: state.background === base.background ? server.background : state.background };
      }
      saved = server;
    }
    confirmed = true;
    revision = ack.revision;
    pending = null;
    loadImages();
  } catch (err) {
    if (err.status === 409) {
      stale = true;
      pending = null;
    } else if (err.status && err.status < 500) {
      pending = null;
      toast(
        err.status === 403 || err.status === 401
          ? "Save denied. Export PNG and check your access."
          : err.message
      );
    } else {
      toast("Save unconfirmed. Press Ctrl+S or Save to retry.");
    }
  } finally {
    sending = false;
    changed();
    if (pending === null) clearTimeout(saveTimer);
    if (confirmed) flushPatchQueue();
    drain();
  }
}

roomActions = {
  receive, showPreview, clearPreviews,
  point: (event) => screenToWorld(event.clientX, event.clientY),
  screen: (p) => worldToScreen(p),
  canEdit: () => editable,
  clean: () => state === saved && !pending && !sending && !stale,
  isChatOpen: () => !dock.hidden && !byId("panelChat").hidden,
  connection: (status) => {
    if (connState === status) return;
    connState = status;
    if (status === "connected") {
      if (!stale) showBanner(null);
    } else if (status === "reconnecting") {
      showBanner("Offline — reconnecting to room…", "warn");
    } else if (status === "revoked") {
      showBanner("Room closed — your session or board access changed.", "error");
    }
    changed();
  },
  access: (allowed) => {
    if (editable === allowed && allowed) return;
    editable = allowed;
    const tools = byId("tools");
    const pill = byId("viewOnlyPill");
    if (tools) {
      tools.hidden = !allowed;
      tools.disabled = !allowed;
    }
    if (pill) pill.hidden = allowed;
    const cp = byId("checkpoint");
    if (cp) cp.disabled = !allowed;
    for (const button of byId("versions").querySelectorAll("button")) {
      button.disabled = !allowed;
    }
    if (!allowed) { selectedIds.clear(); selectTool("hand"); }
    updateControls();
    scheduleRender();
  },
  restore: (id) => {
    if (!editable || pending || sending || stale || state !== saved) {
      throw Error("Save your draft or reload before restoring.");
    }
    if (confirm("Replace the saved drawing with this checkpoint?")) {
      return send("/ops/restore", { checkpoint: id });
    }
  },
};

startRoom(roomActions);

window.addEventListener("beforeunload", (event) => {
  if (state !== saved || pending) {
    event.preventDefault();
    event.returnValue = "";
  }
});

// Init
loadImages();
const ro = new ResizeObserver(resizeCanvas);
ro.observe(stage);
resizeCanvas();
fitToScreen();
selectTool(editable ? "pen" : "hand");
markSwatch("auto");
updateControls();
