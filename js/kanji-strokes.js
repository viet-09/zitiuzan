// js/kanji-strokes.js — the KanjiVG stroke outlines the writing pad, the practice sheet and
// the kanji detail sheet draw and check against.

let strokesPromise = null;

/**
 * { viewBox, strokes } for the whole curriculum, or null while it cannot be read (offline
 * before the first visit): the next call asks again. Half a megabyte, so it loads when a
 * kanji is opened, never with the app shell.
 */
export function loadStrokes() {
  strokesPromise ||= fetch('data/kanji-strokes.json').then((response) => (response.ok ? response.json() : null)).catch(() => null)
    .then((data) => {
      if (data?.strokes) return data;
      strokesPromise = null;
      return null;
    });
  return strokesPromise;
}

/**
 * Sample an SVG path into a polyline in 0..1 character space.
 *
 * The browser already knows how to walk a bezier, so the data file keeps
 * KanjiVG's `d` strings verbatim and this asks the DOM for the points instead
 * of reimplementing curve maths.
 */
export function samplePath(d, viewBox, count) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${viewBox} ${viewBox}`);
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.appendChild(path);
  document.body.appendChild(svg);
  try {
    const total = path.getTotalLength();
    if (!Number.isFinite(total) || total <= 0) return [];
    return Array.from({ length: count }, (_, index) => {
      const point = path.getPointAtLength((total * index) / (count - 1));
      return { x: point.x / viewBox, y: point.y / viewBox };
    });
  } catch {
    return [];
  } finally {
    svg.remove();
  }
}
