import test from 'node:test';
import assert from 'node:assert/strict';

import { makeScrollRegionsFocusable } from '../js/modal-dialog.js';

/** A tiny element tree: enough of the DOM for the scroll-pane pass. */
function element(name, { overflow = 'visible', tabindex = null, focusable = false, children = [] } = {}) {
  const attributes = new Map(tabindex === null ? [] : [['tabindex', String(tabindex)]]);
  const node = {
    name,
    overflow,
    children,
    hidden: false,
    hasAttribute: (key) => attributes.has(key),
    getAttribute: (key) => (attributes.has(key) ? attributes.get(key) : null),
    matches: () => focusable || (attributes.has('tabindex') && attributes.get('tabindex') !== '-1'),
    set tabIndex(value) { attributes.set('tabindex', String(value)); },
    get tabIndex() { return Number(attributes.get('tabindex') ?? -1); },
    querySelectorAll(selector) {
      const all = [];
      const walk = (parent) => parent.children.forEach((child) => { all.push(child); walk(child); });
      walk(node);
      // Called with '*' for the pass itself and with the focusable list for each pane.
      return selector === '*' ? all : all.filter((child) => child.matches(selector));
    },
  };
  return node;
}

const view = { getComputedStyle: (node) => ({ overflowX: 'visible', overflowY: node.overflow }) };

test('dialog panes that scroll but hold nothing focusable join the tab order', () => {
  const strip = element('book strip', { overflow: 'auto', children: [element('img'), element('img')] });
  const form = element('form pane', { overflow: 'auto', children: [element('button', { focusable: true })] });
  const plain = element('text block', { children: [element('p')] });
  const already = element('already focusable', { overflow: 'scroll', tabindex: -1 });
  const dialog = element('dialog', { children: [strip, form, plain, already] });

  const changed = makeScrollRegionsFocusable(dialog, view);

  assert.deepEqual(changed.map((node) => node.name), ['book strip']);
  assert.equal(strip.getAttribute('tabindex'), '0');
  assert.equal(form.hasAttribute('tabindex'), false, 'a pane with its own controls is reachable already');
  assert.equal(plain.hasAttribute('tabindex'), false, 'nothing that does not scroll');
  assert.equal(already.getAttribute('tabindex'), '-1', 'an author tabindex is left alone');
});

test('the pass is a no-op without a DOM', () => {
  assert.deepEqual(makeScrollRegionsFocusable(null, view), []);
  assert.deepEqual(makeScrollRegionsFocusable(element('dialog'), {}), []);
});
