figma.showUI(__html__, { width: 440, height: 400 });

const FRAMES = ["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE", "SECTION"];

function topFrame(node) {
  let n = node;
  while (n.parent && n.parent.type !== "PAGE") n = n.parent;
  return n;
}

// Nearest parent frame. Groups are skipped, like in Figma's Design panel.
function parentFrame(node) {
  let p = node.parent;
  while (p && p.type !== "PAGE" && FRAMES.indexOf(p.type) === -1) p = p.parent;
  return p && p.type !== "PAGE" ? p : null;
}

function esc(v) {
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// X / Y as Figma's Design panel shows them: the top-left of the space the layer
// takes up, so a rotated layer is measured from its outer box, not its own corner.
function position(node) {
  const t = node.relativeTransform, w = node.width, h = node.height;
  return [0, 1].map(i => t[i][2] + Math.min(0, t[i][0] * w) + Math.min(0, t[i][1] * h));
}

function r2(v) { return Math.round(v * 100) / 100; }

function walk(node, nested, rows) {
  if (node.visible === false) return;
  if ("width" in node) {
    const p = parentFrame(node);
    const isScreen = !p && FRAMES.indexOf(node.type) !== -1;
    const [x, y] = position(node);
    rows.push([
      topFrame(node).name, p ? p.name : "(canvas)", node.name, node.type,
      isScreen ? 0 : r2(x), isScreen ? 0 : r2(y),
      r2(node.width), r2(node.height), node.id
    ]);
  }
  if (nested && "children" in node) {
    for (const c of node.children) walk(c, nested, rows);
  }
}

figma.ui.onmessage = (msg) => {
  if (msg.type !== "run") return;
  const sel = figma.currentPage.selection;
  const roots = sel.length ? sel : figma.currentPage.children;
  const rows = [];
  for (const r of roots) {
    walk(r, msg.nested, rows);
    if (!msg.nested && r.visible !== false && "children" in r) {
      for (const c of r.children) walk(c, false, rows);
    }
  }
  const header = ["Screen", "Parent frame", "Layer name", "Type", "X", "Y", "Width", "Height", "Node ID"];
  const csv = [header, ...rows].map(r => r.map(esc).join(",")).join("\n");
  figma.ui.postMessage({ type: "csv", csv, count: rows.length, page: figma.currentPage.name });
};
