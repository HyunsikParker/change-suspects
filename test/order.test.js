import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React from 'react';
import { orderKey } from '../src/core/deploytime.js';

// The panel's lists are drawn by @forge/react's own reconciler; this loads its host config (the file is not in the
// package's exports, so it is loaded by path) and renders the same keyed rows the table produces.
globalThis.self = globalThis.self || globalThis;
const forgeDir = fileURLToPath(new URL('../node_modules/@forge/react/', import.meta.url));
const require = createRequire(path.join(forgeDir, 'package.json'));
const forgeVersion = require('./package.json').version;
const { hostConfig } = require('./out/reconciler.js');
const reconciler = require('react-reconciler')(hostConfig);

const h = React.createElement;
function tableOf(keys, { remount }) {
  const rows = keys.map((k) => h('Row', { key: k, rowKey: k }));
  // A second child after the rows, like the "Show weak matches" button under the table.
  return h('Stack', null, h('DynamicTable', remount ? { key: orderKey(keys) } : null, rows), h('Button', null));
}
function drawnOrders(orders, options) {
  const root = { type: 'Root', children: [], props: {} };
  const container = reconciler.createContainer(root, 0, null, false, null, 'test', () => {}, null);
  return orders.map((keys) => {
    reconciler.flushSync(() => reconciler.updateContainer(tableOf(keys, options), container, null, null));
    const table = root.children[0].children[0];
    assert.equal(table.type, 'DynamicTable');
    return table.children.map((row) => row.props.rowKey).join(' ');
  });
}

// The orders seen on the demo site on 2026-12-04: before the save, the server's answer after it, and after the undo.
const BEFORE = ['SF-6', 'SF-2', 'LEO-58', 'LEO-59'];
const SAVED = ['SF-6', 'LEO-58', 'SF-2', 'LEO-59'];

test('orderKey names a list by its order', () => {
  assert.equal(orderKey([{ key: 'SF-6' }, { key: 'LEO-58' }]), 'SF-6 LEO-58');
  assert.equal(orderKey(['SF-6', 'LEO-58']), 'SF-6 LEO-58');
  assert.notEqual(orderKey(SAVED), orderKey(BEFORE));
  assert.equal(orderKey([]), '');
  assert.equal(orderKey(undefined), '');
});

test('a table keyed by its order always shows the server order', () => {
  assert.deepEqual(drawnOrders([BEFORE, SAVED, BEFORE, SAVED.slice().reverse(), SAVED], { remount: true }),
    [BEFORE, SAVED, BEFORE, SAVED.slice().reverse(), SAVED].map((o) => o.join(' ')));
});

test('without that key @forge/react 12.4.0 misplaces a moved row, as the demo site showed', { skip: forgeVersion !== '12.4.0' && `@forge/react is ${forgeVersion}` }, () => {
  assert.deepEqual(drawnOrders([BEFORE, SAVED, BEFORE], { remount: false }),
    ['SF-6 SF-2 LEO-58 LEO-59', 'SF-6 LEO-58 LEO-59 SF-2', 'SF-6 LEO-59 LEO-58 SF-2']);
});
