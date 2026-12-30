figma.showUI(__html__, { width: 480, height: 540, themeColors: true });

const FRAMES = ["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE", "SECTION"];
const isFrame = (node) => FRAMES.indexOf(node.type) !== -1;

/* ---------- Reading layers ---------- */

function topFrame(node) {
  let n = node;
  while (n.parent && n.parent.type !== "PAGE") n = n.parent;
  return n;
}

// Nearest parent frame. Groups are skipped, like in Figma's Design panel.
function parentFrame(node) {
  let p = node.parent;
  while (p && p.type !== "PAGE" && !isFrame(p)) p = p.parent;
  return p && p.type !== "PAGE" ? p : null;
}

// X / Y as Figma's Design panel shows them: the top-left of the space the layer
// takes up, so a rotated layer is measured from its outer box, not its own corner.
function position(node) {
  const t = node.relativeTransform, w = node.width, h = node.height;
  return [0, 1].map(i => t[i][2] + Math.min(0, t[i][0] * w) + Math.min(0, t[i][1] * h));
}

function r2(v) { return Math.round(v * 100) / 100; }

// Lists a layer and, up to `depth` levels down, its children.
function walk(node, depth, rows, path, inside) {
  if (node.visible === false || !("width" in node)) return;
  const p = parentFrame(node);
  const isScreen = !p && isFrame(node);
  const [x, y] = isScreen ? [0, 0] : position(node);
  rows.push({
    id: node.id, name: node.name, type: node.type,
    screen: topFrame(node).name,
    parent: p ? p.name : "(canvas)", parentId: p ? p.id : "",
    x: r2(x), y: r2(y), w: r2(node.width), h: r2(node.height),
    path,          // names from the starting layer down, to match copied frames
    inside         // position in `rows` of the layer directly above, or -1
  });
  if (depth > 0 && "children" in node) {
    const me = rows.length - 1;
    for (const c of node.children) walk(c, depth - 1, rows, path.concat(c.name), me);
  }
}

function scan(roots, depth) {
  const rows = [];
  for (const r of roots) walk(r, depth, rows, [], -1);
  return rows;
}

// Selected layers, without any that sit inside another selected layer.
function selectedRoots() {
  const sel = figma.currentPage.selection;
  const ids = new Set(sel.map(n => n.id));
  return sel.filter(n => {
    for (let p = n.parent; p; p = p.parent) if (ids.has(p.id)) return false;
    return true;
  });
}

/* ---------- Comparing ---------- */

// Row numbers of a layer and everything inside it (they always follow it directly).
function subtree(rows, start) {
  const list = [start], has = new Set(list);
  for (let i = start + 1; i < rows.length && has.has(rows[i].inside); i++) { list.push(i); has.add(i); }
  return list;
}

const starts = rows => rows.map((r, i) => i).filter(i => rows[i].inside === -1);

// Finds which part of the snapshot each compared design belongs to: the same
// layer ID, then the same name, then whichever has the most layers in common.
function align(oldRows, newRows, useIds) {
  const pairs = [], used = new Set();
  const oldStarts = starts(oldRows);
  const shape = (rows, start) => new Set(subtree(rows, start).slice(1)
    .map(i => JSON.stringify([rows[i].type, rows[i].path.slice(rows[start].path.length)])));
  const todo = [];
  for (const n of starts(newRows)) {
    const o = useIds ? oldRows.findIndex(r => r.id === newRows[n].id && r.type === newRows[n].type) : -1;
    if (o !== -1) { pairs.push([n, o]); used.add(o); } else todo.push(n);
  }
  for (const n of todo) {
    const free = oldStarts.filter(o => !used.has(o) && oldRows[o].type === newRows[n].type);
    let best = free.find(o => oldRows[o].name === newRows[n].name);
    if (best === undefined) {
      const mine = shape(newRows, n);
      let top = 0;
      for (const o of free) {
        const shared = [...shape(oldRows, o)].filter(k => mine.has(k)).length;
        if (shared > top) { top = shared; best = o; }
      }
    }
    if (best !== undefined) { pairs.push([n, best]); used.add(best); }
  }
  return pairs;
}

// Pairs old rows with new rows: first by layer ID, then by type and layer path.
// The second step covers a design that was copied, where every ID is new.
function pair(oldRows, newRows, useIds, aligned) {
  const match = new Map(), taken = new Set();       // new index -> old index
  if (useIds) {
    const byId = new Map(oldRows.map((r, i) => [r.id, i]));
    newRows.forEach((r, i) => {
      const o = byId.get(r.id);
      if (o !== undefined && oldRows[o].type === r.type) { match.set(i, o); taken.add(o); }
    });
  }
  // The key holds the design a layer is in, so equal names in two designs never mix.
  const keys = (rows, side) => {
    const out = new Map();
    aligned.forEach((p, d) => {
      const from = rows[p[side]].path.length;
      for (const i of subtree(rows, p[side])) out.set(i, JSON.stringify([d, rows[i].type, rows[i].path.slice(from)]));
    });
    return out;
  };
  const newKeys = keys(newRows, 0), oldKeys = keys(oldRows, 1);
  const left = new Map();
  oldKeys.forEach((k, i) => {
    if (taken.has(i)) return;
    if (!left.has(k)) left.set(k, []);
    left.get(k).push(i);
  });
  // Several layers can share a name, so the closest ones are paired first.
  const options = [];
  newRows.forEach((r, i) => {
    if (match.has(i)) return;
    for (const o of left.get(newKeys.get(i)) || []) {
      const q = oldRows[o];
      options.push([Math.abs(r.x - q.x) + Math.abs(r.y - q.y) + Math.abs(r.w - q.w) + Math.abs(r.h - q.h), i, o]);
    }
  });
  options.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  for (const [, i, o] of options) {
    if (match.has(i) || taken.has(o)) continue;
    match.set(i, o); taken.add(o);
  }
  return { match, taken };
}

const differs = (a, b) => Math.abs(a - b) > 0.011;   // ignores rounding

// onlyAligned: leave out the parts of the snapshot that were not selected this time.
function compare(oldRows, newRows, useIds, onlyAligned) {
  const aligned = align(oldRows, newRows, useIds);
  const { match, taken } = pair(oldRows, newRows, useIds, aligned);
  const wanted = new Set([].concat(...aligned.map(p => subtree(oldRows, p[1]))));
  const changes = [];
  newRows.forEach((n, i) => {
    if (!match.has(i)) { changes.push({ kinds: ["Added"], now: n, old: null }); return; }
    const o = oldRows[match.get(i)];
    const kinds = [];
    const newParent = useIds && o.id === n.id && o.parentId !== n.parentId;
    if (newParent) kinds.push("New parent");
    else if (differs(o.x, n.x) || differs(o.y, n.y)) {
      // A layer that only travelled along with its group is not listed again.
      const g = n.inside >= 0 ? newRows[n.inside] : null;
      const go = g && match.has(n.inside) ? oldRows[match.get(n.inside)] : null;
      const carried = go && !isFrame(g) && match.get(n.inside) === o.inside &&
        !differs(g.x - go.x, n.x - o.x) && !differs(g.y - go.y, n.y - o.y);
      if (!carried) kinds.push("Moved");
    }
    if (differs(o.w, n.w) || differs(o.h, n.h)) kinds.push("Resized");
    // The starting layer of a copied design often has a new name; that is not a change.
    if (o.name !== n.name && (useIds || n.path.length)) kinds.push("Renamed");
    if (kinds.length) changes.push({ kinds, now: n, old: o });
  });
  oldRows.forEach((o, i) => {
    if (!taken.has(i) && (!onlyAligned || wanted.has(i))) changes.push({ kinds: ["Removed"], now: null, old: o });
  });
  return changes;
}

/* ---------- Tables ---------- */

const EXPORT_HEAD = ["Screen", "Parent frame", "Layer name", "Type", "X", "Y", "Width", "Height", "Node ID"];
const COMPARE_HEAD = ["Change", "Screen", "Parent frame", "Layer name", "Old name", "Type",
  "Old X", "New X", "Old Y", "New Y", "Old width", "New width", "Old height", "New height", "Node ID"];

// "#" keeps Excel from reading an ID such as 1:12 as a time.
const exportRow = r => [r.screen, r.parent, r.name, r.type, r.x, r.y, r.w, r.h, "#" + r.id];

function compareRow(c) {
  const r = c.now || c.old, o = c.old || {}, n = c.now || {};
  const v = q => (q === undefined ? "" : q);
  return [c.kinds.join(" + "), r.screen, r.parent, r.name,
    c.kinds.indexOf("Renamed") !== -1 ? o.name : "", r.type,
    v(o.x), v(n.x), v(o.y), v(n.y), v(o.w), v(n.w), v(o.h), v(n.h), "#" + r.id];
}

/* ---------- Snapshots, kept on this computer by Figma ---------- */

const PREFIX = "snapshot:";

async function listSnapshots() {
  const keys = (await figma.clientStorage.keysAsync()).filter(k => k.indexOf(PREFIX) === 0);
  const list = [];
  for (const k of keys) {
    const s = await figma.clientStorage.getAsync(k);
    if (s) list.push({ key: k, label: s.label, file: s.file, page: s.page, date: s.date, count: s.rows.length });
  }
  return list.sort((a, b) => b.date - a.date);
}

async function sendSnapshots(pick) {
  figma.ui.postMessage({ type: "snapshots", list: await listSnapshots(), pick });
}

async function saveSnapshot() {
  const chosen = selectedRoots();
  const roots = chosen.length ? chosen : figma.currentPage.children;
  const rows = scan(roots, Infinity);
  if (!rows.length) throw new Error("There is nothing on this page to save.");
  const date = Date.now(), key = PREFIX + date;
  try {
    await figma.clientStorage.setAsync(key, {
      label: chosen.length === 1 ? chosen[0].name : chosen.length ? chosen.length + " selected layers" : "Whole page",
      file: figma.root.name, page: figma.currentPage.name, date,
      wholePage: !chosen.length,
      roots: roots.map(r => ({ id: r.id, name: r.name })),
      rows
    });
  } catch (e) {
    throw new Error("The snapshot could not be saved. Figma's storage for this plugin may be full, so delete an old snapshot and try again.");
  }
  await sendSnapshots(key);
  figma.ui.postMessage({ type: "saved", count: rows.length });
}

async function runCompare(key) {
  const snap = await figma.clientStorage.getAsync(key);
  if (!snap) throw new Error("That snapshot no longer exists.");
  let roots = selectedRoots();
  const picked = roots.length > 0;
  if (!picked) {
    const here = figma.currentPage;
    if (snap.wholePage) roots = here.children;
    else {
      for (const r of snap.roots) {
        const n = await figma.getNodeByIdAsync(r.id);
        let page = n;
        while (page && page.type !== "PAGE") page = page.parent;
        if (page && page.id === here.id && (n.name === r.name || snap.file === figma.root.name)) roots.push(n);
      }
      if (!roots.length) throw new Error("Select the design you want to compare with \"" + snap.label + "\", then click Compare.");
    }
  }
  const now = scan(roots, Infinity);
  // IDs only mean the same layer when this is the same design, or a duplicate of its file.
  const known = new Map(snap.rows.map(r => [r.id, r.name]));
  const useIds = roots.some(r => known.has(r.id) && (known.get(r.id) === r.name || snap.file === figma.root.name));
  const changes = compare(snap.rows, now, useIds, picked);
  figma.ui.postMessage({
    type: "compared", head: COMPARE_HEAD, rows: changes.map(compareRow),
    items: changes.map(c => ({ kinds: c.kinds, id: c.now ? c.now.id : null })),
    checked: now.length, page: figma.currentPage.name
  });
}

async function showLayer(id) {
  const node = await figma.getNodeByIdAsync(id);
  if (!node || node.removed) throw new Error("That layer is no longer in the file.");
  let page = node;
  while (page.type !== "PAGE") page = page.parent;
  if (page.id !== figma.currentPage.id) await figma.setCurrentPageAsync(page);
  figma.currentPage.selection = [node];
  figma.viewport.scrollAndZoomIntoView([node]);
}

/* ---------- Messages from the window ---------- */

async function handle(msg) {
  if (msg.type === "run") {
    const chosen = selectedRoots();
    const rows = scan(chosen.length ? chosen : figma.currentPage.children, msg.nested ? Infinity : 1);
    figma.ui.postMessage({ type: "exported", head: EXPORT_HEAD, rows: rows.map(exportRow), page: figma.currentPage.name });
  }
  if (msg.type === "list") await sendSnapshots();
  if (msg.type === "save") await saveSnapshot();
  if (msg.type === "delete") { await figma.clientStorage.deleteAsync(msg.key); await sendSnapshots(); }
  if (msg.type === "compare") await runCompare(msg.key);
  if (msg.type === "show") await showLayer(msg.id);
}

figma.ui.onmessage = (msg) =>
  handle(msg).catch(e => figma.ui.postMessage({ type: "error", text: e.message || String(e) }));
