// v89: is every control big enough for a thumb? What a finger meets counts, so an area drawn
// larger than the button (a pseudo-element, a label) is measured too.

const MIN = 43.5; // 44 px, less a rounding

/** The controls on screen a thumb meets on less than 44 x 44 px: "106x36 button.view-book-btn “Xem trang sách”". */
export const smallTargets = (page) => page.evaluate((min) => {
  const found = new Set();
  const controls = document.querySelectorAll('a[href], button, summary, select, textarea, input:not([type=hidden]), [role=button], [role=tab]');
  for (const el of controls) {
    if (!el.checkVisibility({ visibilityProperty: true }) || el.disabled) continue;
    const area = (el.matches('input') && el.closest('label')) || el;
    let box = area.getBoundingClientRect();
    if (box.width <= 2 || box.height <= 2) continue; // for screen readers alone
    if (box.width >= min && box.height >= min) continue;
    // A link in a sentence is exempt (WCAG 2.5.8).
    if (el.matches('a') && getComputedStyle(el).display === 'inline' && el.parentElement.textContent.trim().length > el.textContent.trim().length + 12) continue;
    area.scrollIntoView({ block: 'center', inline: 'center' });
    box = area.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const reach = (dx, dy) => {
      let n = 0;
      while (n < 24 && area.contains(document.elementFromPoint(x + dx * n, y + dy * n))) n++;
      return n;
    };
    if (!reach(0, 0)) continue; // under a dialog, or not for a finger
    const width = Math.max(box.width, reach(1, 0) + reach(-1, 0) - 1);
    const height = Math.max(box.height, reach(0, 1) + reach(0, -1) - 1);
    if (width >= min && height >= min) continue;
    const name = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    found.add(`${Math.round(width)}x${Math.round(height)} ${el.localName}${[...el.classList].map((c) => `.${c}`).join('')} “${name}”`);
  }
  return [...found];
}, MIN);

/** v90: the fields on screen whose text is under 16px: an iPhone zooms the page into them, and leaves it zoomed. */
export const smallFields = (page) => page.evaluate(() => [...document.querySelectorAll('select, textarea, input')]
  .filter((el) => !['checkbox', 'radio', 'range', 'file', 'hidden'].includes(el.type) && el.checkVisibility({ visibilityProperty: true }))
  .map((el) => [parseFloat(getComputedStyle(el).fontSize), `${el.localName}${el.id ? `#${el.id}` : ''} “${el.getAttribute('aria-label') || el.closest('label')?.textContent.trim().replace(/\s+/g, ' ').slice(0, 30) || el.name}”`])
  .filter(([size]) => size < 16).map(([size, name]) => `${size.toFixed(1)}px ${name}`));
