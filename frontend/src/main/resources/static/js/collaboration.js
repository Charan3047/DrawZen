/**
 * collaboration.js — SSE room stream, presence cursors, chat, checkpoints,
 * and sharing API client. Uses the existing backend contracts unchanged.
 */

const el = (id) => document.getElementById(id);
const workspace = el("workspace");
const api = workspace.dataset.save.replace(/\/save$/, "");
// getRandomValues also works on a local HTTP development network.
export function uid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
}
const tab = uid();

// 8-colour colour-blind-friendly palette (matches --wb-cursor-1..8 in tokens.css).
export const PEER_COLORS = [
  "#0072B2",
  "#D55E00",
  "#009E73",
  "#CC79A7",
  "#E69F00",
  "#56B4E9",
  "#6A4C93",
  "#8C6D1F",
];

function peerColor(key = "") {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return PEER_COLORS[h % PEER_COLORS.length];
}

function initialOf(name = "") {
  const ch = name.trim().charAt(0);
  return ch ? ch.toUpperCase() : "?";
}

function notice(message) {
  const out = el("activity");
  if (!out) return;
  out.textContent = message;
  out.setAttribute("data-show", message ? "true" : "false");
  clearTimeout(notice._t);
  if (message) {
    notice._t = setTimeout(() => out.setAttribute("data-show", "false"), 3600);
  }
}

export async function request(path, method = "GET", body) {
  const headers = { Accept: "application/json" };
  if (method !== "GET") {
    const headerMeta = document.querySelector('meta[name="_csrf_header"]');
    const tokenMeta = document.querySelector('meta[name="_csrf"]');
    if (headerMeta && tokenMeta) headers[headerMeta.content] = tokenMeta.content;
  }
  if (body && !(body instanceof URLSearchParams)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const res = await fetch(api + path, { method, headers, body });
  const text = await res.text();
  let result;
  try {
    result = text ? JSON.parse(text) : null;
  } catch {
    result = null;
  }
  if (!res.ok) {
    const err = new Error(result?.error || `Request failed (HTTP ${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return result;
}

/** Appends a subtle system message (e.g. "Asha joined") to the chat list. */
function appendSystemMessage(text) {
  const list = el("messages");
  if (!list) return;
  const li = document.createElement("li");
  li.className = "wb-chat-system";
  li.textContent = text;
  list.append(li);
  list.scrollTop = list.scrollHeight;
}

/** Renders stacked participant avatars (max 4 + "+N") in the top bar. */
function renderAvatars(peers) {
  const box = el("avatarStack");
  if (!box) return;
  const seen = new Map();
  for (const p of peers) {
    const key = p.name || p.tab;
    if (!seen.has(key)) seen.set(key, p);
  }
  const unique = [...seen.values()];
  const shown = unique.slice(0, 4);
  const nodes = shown.map((p) => {
    const span = document.createElement("span");
    span.className = "wb-stack-avatar";
    span.style.background = peerColor(p.name || p.tab);
    span.title = p.name || "Guest";
    span.setAttribute("aria-label", p.name || "Guest");
    span.textContent = initialOf(p.name);
    return span;
  });
  if (unique.length > 4) {
    const extra = document.createElement("span");
    extra.className = "wb-stack-avatar wb-stack-overflow";
    extra.textContent = `+${unique.length - 4}`;
    extra.title = `${unique.length - 4} more online`;
    nodes.push(extra);
  }
  box.replaceChildren(...nodes);
}

/** Renders the online people list inside the dock's People tab. */
function renderPeople(peers) {
  const list = el("peopleList");
  if (!list) return;
  const seen = new Map();
  for (const p of peers) {
    const key = p.name || p.tab;
    if (!seen.has(key)) seen.set(key, p);
  }
  const unique = [...seen.values()];
  const count = el("peopleCount");
  if (count) count.textContent = String(unique.length);

  list.replaceChildren(
    ...unique.map((p) => {
      const li = document.createElement("li");
      li.className = "wb-people-item";
      const avatar = document.createElement("span");
      avatar.className = "wb-stack-avatar";
      avatar.style.background = peerColor(p.name || p.tab);
      avatar.textContent = initialOf(p.name);

      const meta = document.createElement("div");
      meta.className = "wb-people-meta";
      const name = document.createElement("span");
      name.className = "wb-people-name";
      name.textContent = p.name + (p.tab === tab ? " (you)" : "");
      meta.append(name);

      const dot = document.createElement("span");
      dot.className = "wb-online-dot";
      dot.setAttribute("aria-label", "Online");

      li.append(avatar, meta, dot);
      return li;
    })
  );
}

function buildCursorNode(peer, pos, showLabel) {
  const marker = document.createElement("div");
  const color = peerColor(peer.name || peer.tab);
  marker.className = "wb-peer-cursor";
  marker.style.left = `${pos.x}px`;
  marker.style.top = `${pos.y}px`;
  marker.style.setProperty("--peer-color", color);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M2 2 L16 9 L9.5 11 L7 17 Z");
  path.setAttribute("fill", color);
  path.setAttribute("stroke", "#ffffff");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  marker.append(svg);

  // Show name tags only when 3+ people are online (per design spec).
  if (showLabel) {
    const tag = document.createElement("span");
    tag.className = "wb-peer-tag";
    tag.textContent = peer.name || "User";
    marker.append(tag);
  }
  return marker;
}

export function startRoom(actions) {
  let role = null;
  let inflightChat = null;
  let lastCursor = 0;
  let lastMessageCount = -1;
  let knownPeers = new Set();
  const systemLog = [];
  let unread = 0;

  function renderMessages(messages) {
    const list = el("messages");
    if (!list) return;
    const nodes = messages.map((m) => {
      const li = document.createElement("li");
      li.className = "wb-chat-item";
      const header = document.createElement("div");
      header.className = "wb-chat-meta";
      const author = document.createElement("span");
      author.className = "wb-chat-author";
      author.textContent = m.name;
      author.style.color = peerColor(m.name);
      header.append(author);
      const body = document.createElement("div");
      body.className = "wb-chat-text";
      body.textContent = m.text;
      li.append(header, body);
      return li;
    });
    for (const sys of systemLog) {
      const li = document.createElement("li");
      li.className = "wb-chat-system";
      li.textContent = sys;
      nodes.push(li);
    }
    list.replaceChildren(...nodes);
    list.scrollTop = list.scrollHeight;
  }

  function updateUnreadBadge() {
    const badge = el("chatBadge");
    if (!badge) return;
    badge.textContent = unread > 9 ? "9+" : String(unread);
    badge.hidden = unread === 0;
  }

  actions.clearUnread = () => {
    unread = 0;
    updateUnreadBadge();
  };

  const stream = new EventSource(api + "/events?delta=true&tab=" + tab);

  stream.onopen = () => actions.connection?.("connected");

  // Each preview is self-contained. Slow requests can be skipped or delivered
  // out of order without leaving a hole in the next preview.
  let sequence = 0;
  let inFlight = 0;
  let nextPreview = 0;
  let timer = 0;
  let waiting = null;
  function broadcast() {
    clearTimeout(timer);
    timer = 0;
    if (!waiting || inFlight >= 4 || closed) return;
    const { object, id, urgent } = waiting;
    const delay = nextPreview - performance.now();
    if (!urgent && delay > 0) {
      timer = setTimeout(broadcast, delay);
      return;
    }
    waiting = null;
    const points = object?.points;
    let sample = object;
    if (points?.length > 128) {
      sample = { ...object, points: Array.from({ length: 128 }, (_,i) =>
        points[Math.round(i * (points.length-1) / 127)]) };
    }
    nextPreview = performance.now() + 50;
    inFlight++;
    request("/preview","POST",{ tab, id, sequence: ++sequence, object: sample })
      .catch(() => {}) // Lost previews are replaced by the next frame or the saved patch.
      .finally(() => { inFlight--; if (waiting && !timer) broadcast(); });
  }

  actions.preview = (obj, phase = "move") => {
    if (!obj || !knownPeers.size || !actions.canEdit() || stream.readyState !== EventSource.OPEN) return;
    waiting = { id: obj.id, object: phase === "cancel" ? null : obj, urgent: phase !== "move" };
    if (!timer || waiting.urgent) broadcast();
  };
  stream.addEventListener("preview", e => {
    if (!closed) actions.showPreview(JSON.parse(e.data));
  });

  let lastFrame = Date.now();
  let lastSnapshot = 0;
  let peerList = "";
  let cursorFrame = "";
  let latest = -1;
  let liveObjects = [];
  let background;
  let gap = false;
  let closed = false;
  let polling = false;
  function applyState(data) {
    if (closed || !data || data.revision < latest) return;
    actions.connection?.("connected");
    if (data.revision === latest && role === data.role) return;
    latest = data.revision;
    gap = false;
    liveObjects = JSON.parse(data.drawing);
    background = data.background;
    if (role && role !== data.role) {
      const msg = `Your board role changed to ${data.role}.`;
      notice(msg);
      systemLog.push(msg);
    }
    role = data.role;
    actions.access(role !== "viewer", role);
    actions.receive({ ...data, objects: liveObjects });

    const msgs = data.messages || [];
    if (lastMessageCount >= 0 && msgs.length > lastMessageCount && !actions.isChatOpen?.()) {
      unread += msgs.length - lastMessageCount;
      updateUnreadBadge();
    }
    lastMessageCount = msgs.length;
    renderMessages(msgs);
  }

  stream.addEventListener("state", (event) => {
    lastFrame = Date.now();
    applyState(JSON.parse(event.data));
  });

  // Maintain a server-only copy so an acknowledgement arriving mid-stroke
  // cannot disturb the order of remote additions and removals.
  stream.addEventListener("patch", event => {
    const patch = JSON.parse(event.data);
    if (closed || patch.revision <= latest) return;
    if (patch.revision !== latest + 1) {
      gap = true;
      return;
    }
    const removed = new Set(patch.remove);
    liveObjects = (removed.size ? liveObjects.filter(o => !removed.has(o.id)) : liveObjects)
      .concat(patch.add);
    latest = patch.revision;
    lastFrame = Date.now();
    actions.receive({ revision: latest, objects: liveObjects, background, patch });
  });

  // A proxy may keep an SSE connection open but buffer all its messages.
  const watchdog = setInterval(async () => {
    if (closed || polling || (!gap && Date.now() - lastFrame < 3000)) return;
    polling = true;
    const started = lastFrame;
    try {
      const snapshot = await request("/snapshot");
      if (!snapshot) return revoke();
      if (started === lastFrame || gap) {
        lastSnapshot = Date.now();
        applyState(snapshot);
        if (el("presence")) el("presence").textContent = "Syncing periodically";
      }
    } catch (err) {
      if ([401,403,404].includes(err.status)) revoke();
      else actions.connection?.("reconnecting");
    } finally {
      polling = false;
    }
  }, 1800);

  stream.addEventListener("presence", (e) => {
    lastFrame = Date.now();
    // Any live presence frame proves the SSE stream is healthy — clear stale offline banners.
    actions.connection?.("connected");
    const peers = JSON.parse(e.data);
    const currentNames = new Set(peers.filter((p) => p.tab !== tab).map((p) => p.name));

    if (knownPeers.size > 0 || currentNames.size > 0) {
      for (const name of currentNames) {
        if (!knownPeers.has(name)) {
          systemLog.push(`${name} joined`);
          appendSystemMessage(`${name} joined`);
        }
      }
      for (const name of knownPeers) {
        if (!currentNames.has(name)) {
          systemLog.push(`${name} left`);
          appendSystemMessage(`${name} left`);
        }
      }
    }
    knownPeers = currentNames;

    const listKey = JSON.stringify(peers.map(p => [p.tab, p.name]));
    if (listKey !== peerList) {
      peerList = listKey;
      renderAvatars(peers);
      renderPeople(peers);
    }

    const presenceEl = el("presence");
    if (presenceEl) {
      presenceEl.textContent =
        peers.length === 1
          ? "Only you are here"
          : `${peers.length} in room: ${peers.map((p) => p.name).join(", ")}`;
    }

    const cursorsEl = el("cursors");
    if (cursorsEl) {
      const frame = JSON.stringify(peers.filter(p => p.tab !== tab).map(p =>
        [p.tab, p.name, p.cursor && actions.screen(p.cursor)]));
      if (frame === cursorFrame) return;
      cursorFrame = frame;
      const showLabels = peers.length >= 3;
      const markers = peers
        .filter((p) => p.tab !== tab && p.cursor)
        .map((p) => buildCursorNode(p, actions.screen(p.cursor), showLabels));
      cursorsEl.replaceChildren(...markers);
    }
  });

  stream.addEventListener("revoked", revoke);
  function revoke() {
    closed = true;
    clearInterval(watchdog);
    clearTimeout(timer);
    actions.clearPreviews();
    stream.close();
    actions.access(false, "revoked");
    actions.connection?.("revoked");
    const presenceEl = el("presence");
    if (presenceEl) {
      presenceEl.textContent = "Room closed. Your session or board access changed.";
    }
    el("cursors")?.replaceChildren();
  }

  stream.onerror = () => {
    if (closed || Date.now() - lastSnapshot < 4500) return;
    actions.connection?.("reconnecting");
    const presenceEl = el("presence");
    if (presenceEl) presenceEl.textContent = "Reconnecting to room…";
  };

  window.addEventListener("pagehide", () => {
    closed = true;
    clearInterval(watchdog);
    clearTimeout(timer);
    actions.clearPreviews();
    stream.close();
  });
  window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });

  let lastCursorX = -99999;
  let lastCursorY = -99999;
  let cursorSending = false;
  el("canvas").addEventListener("pointermove", (event) => {
    if (event.buttons || cursorSending || !knownPeers.size || stream.readyState !== EventSource.OPEN || Date.now() - lastCursor < 450) return;
    const p = actions.point(event);
    if (Math.hypot(p.x - lastCursorX, p.y - lastCursorY) < 6) return;
    lastCursor = Date.now();
    lastCursorX = p.x;
    lastCursorY = p.y;
    cursorSending = true;
    request("/cursor", "POST", new URLSearchParams({ tab, x: p.x, y: p.y }))
      .catch(() => {}).finally(() => { cursorSending = false; });
  });

  const run = (fn) => async (event) => {
    event?.preventDefault?.();
    try {
      await fn(event);
    } catch (err) {
      notice(err.message);
    }
  };

  el("chatForm").onsubmit = run(async () => {
    const input = el("message");
    const text = input.value.trim();
    if (!text) return;
    if (!inflightChat || inflightChat.text !== text) {
      inflightChat = { text, requestId: uid() };
    }
    const btn = el("chatForm").querySelector("button[type=submit]");
    if (btn) btn.disabled = true;
    try {
      await request("/ops/chat", "POST", inflightChat);
      input.value = "";
      inflightChat = null;
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  async function versions() {
    const list = await request("/versions");
    const ul = el("versions");
    if (!ul) return;
    if (!list.length) {
      const empty = document.createElement("li");
      empty.className = "wb-version-empty";
      empty.textContent = "No checkpoints saved yet.";
      ul.replaceChildren(empty);
      return;
    }
    ul.replaceChildren(
      ...list.map((v) => {
        const li = document.createElement("li");
        li.className = "wb-version-item";
        const info = document.createElement("div");
        info.className = "wb-version-meta";
        const stamp = document.createElement("span");
        stamp.className = "wb-version-time";
        stamp.textContent = new Date(v.stamp).toLocaleString();
        const items = document.createElement("span");
        items.className = "wb-version-count";
        items.textContent = `${v.items} objects`;
        info.append(stamp, items);

        const restore = document.createElement("button");
        restore.type = "button";
        restore.textContent = "Restore";
        restore.className = "wb-btn wb-btn-secondary wb-btn-sm";
        restore.onclick = run(() => actions.restore(v.id));
        restore.disabled = !actions.canEdit();
        li.append(info, restore);
        return li;
      })
    );
  }

  el("checkpoint").onclick = run(async () => {
    if (!actions.clean()) throw Error("Save the drawing before creating a checkpoint.");
    await request("/versions", "POST");
    await versions();
    notice("Checkpoint saved.");
  });
  el("refresh").onclick = run(versions);
  document.querySelector('[data-tab="history"]')?.addEventListener("click", run(versions));

  // Share dialog controls (owners only — #memberForm is rendered when th:if="${owner}").
  if (el("memberForm")) {
    async function members() {
      const rows = await request("/members");
      const list = el("members");
      if (!list) return;
      list.replaceChildren(
        ...rows.map((m) => {
          const li = document.createElement("li");
          li.className = "wb-member-item";

          const left = document.createElement("div");
          left.className = "wb-member-info";
          const av = document.createElement("span");
          av.className = "wb-stack-avatar";
          av.style.background = peerColor(m.name || m.username);
          av.textContent = initialOf(m.name || m.username);
          const textWrap = document.createElement("div");
          const name = document.createElement("div");
          name.className = "wb-member-name";
          name.textContent = m.name;
          const handle = document.createElement("div");
          handle.className = "wb-member-handle";
          handle.textContent = "@" + m.username;
          textWrap.append(name, handle);
          left.append(av, textWrap);

          if (m.role === "owner") {
            const badge = document.createElement("span");
            badge.className = "wb-badge wb-badge-owner";
            badge.textContent = "owner";
            li.append(left, badge);
          } else {
            const sel = document.createElement("select");
            sel.className = "wb-select-sm";
            sel.setAttribute("aria-label", `Access level for ${m.name}`);
            for (const optVal of ["editor", "viewer", "remove"]) {
              const opt = document.createElement("option");
              opt.value = optVal;
              opt.textContent = optVal === "remove" ? "Remove" : optVal[0].toUpperCase() + optVal.slice(1);
              opt.selected = optVal === m.role;
              sel.append(opt);
            }
            sel.onchange = run(async () => {
              await request(
                "/members",
                "POST",
                new URLSearchParams({ username: m.username, role: sel.value })
              );
              await members();
              notice(sel.value === "remove" ? `Removed ${m.name}.` : `Updated ${m.name} to ${sel.value}.`);
            });
            li.append(left, sel);
          }
          return li;
        })
      );
    }

    el("memberForm").onsubmit = run(async (e) => {
      await request("/members", "POST", new URLSearchParams(new FormData(e.target)));
      e.target.reset();
      await members();
      notice("Access updated.");
    });

    el("linkForm").onsubmit = run(async (e) => {
      const { token } = await request("/links", "POST", new URLSearchParams(new FormData(e.target)));
      const url = new URL(workspace.dataset.invite + token, location.origin).href;
      el("inviteUrl").value = url;
      el("inviteUrl").select();
      notice(e.target.elements.group.value === "true" ? "Group link ready. Share with friends for 30 days." : "Single-use link ready. Expires in 7 days.");
    });

    el("copyLink")?.addEventListener("click", async () => {
      const val = el("inviteUrl")?.value;
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
        notice("Invitation link copied.");
      } catch {
        el("inviteUrl").select();
        notice("Select and copy the invitation link.");
      }
    });

    el("cancelLinks").onclick = run(async () => {
      await request("/links", "DELETE");
      el("inviteUrl").value = "";
      notice("All invitation links cancelled.");
    });

    const share = el("shareDialog");
    new MutationObserver(() => {
      if (share.dataset.open === "true") members().catch(err => notice(err.message));
    }).observe(share, { attributes:true, attributeFilter:["data-open"] });
  }
}
