import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/contributionThanks.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
});
const { unthanked, seenAfter } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

const now = Date.parse('2026-12-24T12:00:00Z');
const row = (id, created_at, more = {}) => ({ id, created_at, category: 'tithe', amount: 50, contributionDate: '2026-12-20', ...more });

test('thanks only for recent money received that was not seen', () => {
  const rows = [
    row('new', '2026-12-23T10:00:00Z'),
    row('seen', '2026-12-23T10:00:00Z'),
    row('old', '2026-12-01T10:00:00Z'),
    row('typed-in-late', '2026-12-23T10:00:00Z', { contributionDate: '2025-03-02' }),
    row('pledge', '2026-12-23T10:00:00Z', { category: 'harvest-pledge' }),
    row('zero', '2026-12-23T10:00:00Z', { amount: 0 }),
    row('no-date', undefined),
  ];
  assert.deepEqual(unthanked(rows, ['seen'], now).map((r) => r.id), ['new']);
});

test('after OK nothing repeats and a later contribution still shows', () => {
  const rows = [row('a', '2026-12-23T10:00:00Z'), row('ancient', '2026-01-01T10:00:00Z')];
  const seen = seenAfter(rows, now);
  assert.deepEqual(seen, ['a']);
  assert.deepEqual(unthanked([...rows, row('b', '2026-12-24T10:00:00Z')], seen, now).map((r) => r.id), ['b']);
});
