const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableElements(container) {
  return [...container.querySelectorAll(FOCUSABLE)].filter((element) => (
    !element.hidden && element.getAttribute('aria-hidden') !== 'true'
  ));
}

/**
 * A selector that finds this same control once the page has been drawn again: its id, link,
 * value and data-*, inside those of the elements around it. '' when that finds another one.
 */
export function controlSelector(el) {
  const path = [];
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const marks = Array.from(node.attributes).filter(({ name }) => /^(id|href|value|data-.+)$/.test(name))
      .map(({ name, value }) => `[${name}="${CSS.escape(value)}"]`).join('');
    if (node === el) path.unshift(`${el.localName}${marks}:not(:disabled)`);
    else if (marks) path.unshift(marks);
  }
  const selector = path.join(' ');
  return selector && el.getRootNode().querySelector(selector) === el ? selector : '';
}

const SCROLLS = /(auto|scroll)/;

/**
 * Scrolling panes inside `container` that hold nothing focusable (a strip of
 * book scans, the handwriting rows) cannot be scrolled from the keyboard, so
 * they join the tab order. Returns the elements that were changed.
 */
export function makeScrollRegionsFocusable(container, view = globalThis) {
  if (!container?.querySelectorAll || typeof view?.getComputedStyle !== 'function') return [];
  const changed = [];
  for (const element of container.querySelectorAll('*')) {
    if (element.hasAttribute('tabindex') || element.matches(FOCUSABLE)) continue;
    const style = view.getComputedStyle(element);
    if (!SCROLLS.test(style.overflowY) && !SCROLLS.test(style.overflowX)) continue;
    if (focusableElements(element).length) continue;
    element.tabIndex = 0;
    changed.push(element);
  }
  return changed;
}

/** Dialogs open now: closing one keeps the page locked while another is still there. */
const openLayers = new Set();

/** Add background inertness, scroll lock, focus containment and restoration. */
export function activateModalDialog(overlay, { trigger = null, initialFocus = null, onEscape = null } = {}) {
  if (!(overlay instanceof HTMLElement)) return { release() {} };
  const dialog = overlay.matches('[role="dialog"]') ? overlay : overlay.querySelector('[role="dialog"]');
  const returnFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;
  const sameControl = returnFocus instanceof HTMLElement ? controlSelector(returnFocus) : '';
  const background = [...document.body.children]
    .filter((element) => element !== overlay && element instanceof HTMLElement)
    .map((element) => ({
      element,
      inert: Boolean(element.inert),
      ariaHidden: element.getAttribute('aria-hidden'),
    }));
  background.forEach(({ element }) => {
    element.inert = true;
    element.setAttribute('aria-hidden', 'true');
  });
  document.body.classList.add('modal-open');
  openLayers.add(overlay);
  // A click on the dialog's own text focuses the dialog, so Escape and Tab still reach it.
  if (dialog && !dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
  let released = false;

  // Content appended to <body> while the dialog is open (a toast, the pet's
  // bubble, a lazily mounted widget) must be as unreachable as what was there
  // before. Another modal layer is the exception: it manages its own background.
  const lateArrivals = [];
  const isModalLayer = (element) => element.matches('.modal-overlay, [aria-modal="true"]')
    || Boolean(element.querySelector('[aria-modal="true"]'));
  const restoreLateArrivals = () => {
    lateArrivals.splice(0).forEach(({ element, ariaHidden }) => {
      element.inert = false;
      if (ariaHidden === null) element.removeAttribute('aria-hidden');
      else element.setAttribute('aria-hidden', ariaHidden);
    });
  };
  const observer = typeof MutationObserver === 'function' ? new MutationObserver((records) => {
    // A dialog taken out of the page without release() no longer guards anything.
    if (!overlay.isConnected) {
      observer.disconnect();
      restoreLateArrivals();
      return;
    }
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement) || node === overlay || node.inert || isModalLayer(node)) continue;
        lateArrivals.push({ element: node, ariaHidden: node.getAttribute('aria-hidden') });
        node.inert = true;
        node.setAttribute('aria-hidden', 'true');
      }
    }
  }) : null;
  observer?.observe(document.body, { childList: true });

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onEscape?.();
      return;
    }
    if (event.key !== 'Tab' || !dialog) return;
    const focusable = focusableElements(dialog);
    if (!focusable.length) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  overlay.addEventListener('keydown', onKeyDown);
  window.setTimeout(() => {
    if (released) return;
    const target = initialFocus instanceof HTMLElement ? initialFocus : focusableElements(dialog || overlay)[0] || dialog;
    target?.focus?.();
    // After the first focus, so a scroll pane never takes it from the first control.
    makeScrollRegionsFocusable(dialog || overlay);
  }, 0);

  return {
    release({ restoreFocus = true } = {}) {
      if (released) return;
      released = true;
      observer?.disconnect();
      overlay.removeEventListener('keydown', onKeyDown);
      restoreLateArrivals();
      background.forEach(({ element, inert, ariaHidden }) => {
        element.inert = inert;
        if (ariaHidden === null) element.removeAttribute('aria-hidden');
        else element.setAttribute('aria-hidden', ariaHidden);
      });
      openLayers.delete(overlay);
      if (![...openLayers].some((layer) => layer.isConnected)) document.body.classList.remove('modal-open');
      if (!restoreFocus || !(returnFocus instanceof HTMLElement)) return;
      if (returnFocus.isConnected) returnFocus.focus();
      else if (sameControl) document.querySelector(sameControl)?.focus(); // the page was drawn again meanwhile
    },
  };
}
