// SVG serializer. 1 SVG unit = 1 mm so AxiDraw + vsketch read it at the right scale.
// Paper: 22.9 × 30.5 cm = 229 × 305 mm.

export const PAPER = { w: 229, h: 305, marginX: 10, marginY: 10 };

export function drawableRegion() {
  return {
    x: PAPER.marginX,
    y: PAPER.marginY,
    w: PAPER.w - 2 * PAPER.marginX,
    h: PAPER.h - 2 * PAPER.marginY,
  };
}

// `groups` is an array of { name, paths: [[x,y],...][] }.
// Every path becomes a single <polyline> with no fill, stroke set per-pen-width.
export function buildSvg(groups, { penMm = 1.0, title = '' } = {}) {
  const lines = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PAPER.w}mm" height="${PAPER.h}mm" ` +
    `viewBox="0 0 ${PAPER.w} ${PAPER.h}">`
  );
  if (title) lines.push(`<title>${escapeXml(title)}</title>`);
  lines.push(`<g fill="none" stroke="#000" stroke-width="${penMm}" stroke-linecap="round" stroke-linejoin="round">`);
  for (const g of groups) {
    lines.push(`<g id="${escapeXml(g.name)}">`);
    for (const path of g.paths) {
      if (path.length < 2) continue;
      const pts = path.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
      lines.push(`<polyline points="${pts}"/>`);
    }
    lines.push(`</g>`);
  }
  lines.push(`</g>`);
  lines.push(`</svg>`);
  return lines.join('\n');
}

function fmt(n) { return Number(n.toFixed(3)); }
function escapeXml(s) {
  return String(s).replace(/[<>&"']/g, (c) => (
    { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]
  ));
}

// Trigger a download of an SVG string in the browser.
export function downloadSvg(svgString, filename) {
  const blob = new Blob([svgString], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
