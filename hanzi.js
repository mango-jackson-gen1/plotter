// Hanzi decomposition + stroke fetch helpers.
//
//   - loadDictionary()         lazily fetches & parses makemeahanzi/dictionary.txt.
//   - buildBreakdown(char)     returns a per-level array of unique component
//                              characters discovered while recursively expanding
//                              `decomposition` strings. Level 0 = root, Level 1 =
//                              direct components, Level 2+ = subcomponents.
//   - fetchCharacterStrokes()  pulls stroke medians for one character from
//                              HanziWriter's CDN data, transformed into a
//                              top-down y orientation so they sit naturally on
//                              the radical canvas.

// ----- IDC operators (Ideographic Description Characters) -----------------
const IDC_ARITY = {
  '⿰': 2, '⿱': 2, '⿲': 3, '⿳': 3, '⿴': 2, '⿵': 2,
  '⿶': 2, '⿷': 2, '⿸': 2, '⿹': 2, '⿺': 2, '⿻': 2,
};
export const IDC_LABELS = {
  '⿰': 'left/right', '⿱': 'top/bottom', '⿲': 'three across', '⿳': 'three stacked',
  '⿴': 'enclose', '⿵': 'enclose top', '⿶': 'enclose bottom', '⿷': 'enclose left',
  '⿸': 'top-left', '⿹': 'top-right', '⿺': 'bottom-left', '⿻': 'overlap',
};
export const isIDC = (c) => c in IDC_ARITY;

// ----- dictionary loading -------------------------------------------------
let dictionary = null;
let dictPromise = null;

// Try a few candidate locations so the demo works whether the user serves
// from inside the demo folder or from the parent calligraphy/ folder.
const DICT_CANDIDATES = [
  'dictionary.txt',
  '../makemeahanzi-master/dictionary.txt',
  '/makemeahanzi-master/dictionary.txt',
  'makemeahanzi-master/dictionary.txt',
];

export async function loadDictionary() {
  if (dictionary) return dictionary;
  if (dictPromise) return dictPromise;
  dictPromise = (async () => {
    let text = null, lastErr = null;
    for (const url of DICT_CANDIDATES) {
      try {
        const r = await fetch(url);
        if (r.ok) { text = await r.text(); break; }
      } catch (e) { lastErr = e; }
    }
    if (text == null) {
      throw new Error(
        `Could not load makemeahanzi dictionary.txt. Serve from the parent ` +
        `calligraphy/ folder so '../makemeahanzi-master/' is reachable.` +
        (lastErr ? ` (${lastErr.message})` : '')
      );
    }
    const map = new Map();
    for (const line of text.split('\n')) {
      if (!line) continue;
      try { const e = JSON.parse(line); map.set(e.character, e); } catch (_) {}
    }
    dictionary = map;
    return map;
  })();
  return dictPromise;
}

export function dictEntry(char) {
  return dictionary ? dictionary.get(char) : null;
}

// ----- decomposition tree -------------------------------------------------
// A node is { char, idc?: string, children: [...], atomic: boolean, entry }.

function buildTree(char, depth = 0, seen = new Set()) {
  const entry = dictEntry(char);
  if (!entry || !entry.decomposition || entry.decomposition === '？' ||
      seen.has(char) || depth > 6) {
    return { char, atomic: true, children: [], entry };
  }
  const next = new Set(seen); next.add(char);
  const decomp = entry.decomposition;
  let i = 0;
  function parse() {
    const c = decomp[i++];
    if (c === undefined) return null;
    if (c === '？') return { char: '？', atomic: true, children: [] };
    if (isIDC(c)) {
      const arity = IDC_ARITY[c];
      const kids = [];
      for (let k = 0; k < arity; k++) {
        const sub = parse();
        if (sub) kids.push(sub);
      }
      return { char: c, idc: true, children: kids };
    }
    return buildTree(c, depth + 1, next);
  }
  const root = parse();
  if (!root) return { char, atomic: true, children: [], entry };
  if (root.idc) {
    return { char, atomic: false, idc: root.char, children: root.children, entry };
  }
  return { char, atomic: true, children: [], entry };
}

// Flatten the tree into per-level component lists. Each level is an array of
// distinct component characters at that breakdown depth (excluding IDC marks
// and unknowns), so the user can pick "level N · char X" as the radical to draw.
export function buildBreakdown(char) {
  const root = buildTree(char);
  const levels = [[root.char]];                 // level 0 = the typed char
  // BFS by depth, but skip IDC nodes (they're operators, not draw-able chars).
  const visit = (node, depth) => {
    if (!node) return;
    if (depth > 0 && !node.idc && node.char !== '？') {
      while (levels.length <= depth) levels.push([]);
      if (!levels[depth].includes(node.char)) levels[depth].push(node.char);
    }
    for (const c of (node.children || [])) visit(c, node.idc ? depth : depth + 1);
  };
  // Children of root sit at level 1; nested IDCs don't bump the depth so a
  // ⿰A⿱BC structure shows {A, B, C} at level 1 — i.e. one level per *named*
  // component layer. That's the most useful read for "which radical to draw".
  for (const c of (root.children || [])) visit(c, root.idc ? 1 : 1);
  return { root, levels };
}

// ----- HanziWriter character-data fetch ----------------------------------
// HanziWriter is loaded as a global script tag in index.html.
//
// Returns { strokes: [...svg path...], medians: [[[x,y],...],...] } with
// medians y-flipped into the same top-down orientation as the existing
// data/伊.json strokes. Coordinates come out in roughly the 0..1024 range —
// the radical canvas auto-fits via bbox, so the absolute scale doesn't
// matter, only consistency between strokes of the same character.
export async function fetchCharacterStrokes(char) {
  if (typeof HanziWriter === 'undefined' || !HanziWriter.loadCharacterData) {
    throw new Error('HanziWriter not loaded — check the script tag in index.html');
  }
  const data = await HanziWriter.loadCharacterData(char);
  if (!data || !data.medians) {
    throw new Error(`no stroke data for "${char}"`);
  }
  // HanziWriter coords are 0..1024 with y-axis pointing up. The radical
  // canvas wants y pointing down (SVG default). Flip across y = 900 (the
  // baseline HanziWriter uses internally) so the character orientation
  // matches the existing reference strokes.
  const flipY = 900;
  const strokes = data.medians.map((stroke) => stroke.map(([x, y]) => [x, flipY - y]));
  return { strokes, raw: data };
}
