import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileInventoryStore } from '../src/persistence/fileInventoryStore.js';

test('file inventory store loads and atomically replaces saved state', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'booking-inventory-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createFileInventoryStore(join(directory, 'nested', 'inventory.json'));
  const firstState = { items: [{ id: 'item-1', stock: 2 }], bookings: [], waitlists: [] };
  const secondState = { ...firstState, items: [{ id: 'item-1', stock: 1 }] };

  assert.equal(await store.load(), null);
  await Promise.all([store.save(firstState), store.save(secondState)]);
  assert.deepEqual(await store.load(), secondState);
});

test('file inventory store reports invalid JSON without hiding it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'booking-inventory-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, 'inventory.json');
  const store = createFileInventoryStore(filePath);

  await writeFile(filePath, '{invalid', 'utf8');
  await assert.rejects(store.load(), /Inventory data could not be parsed/);
});