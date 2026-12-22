import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';

const root = new URL('../src/', import.meta.url);
const files = (await readdir(root, { recursive: true })).filter(name => /\.tsx?$/.test(name));

test('the app never asks for home addresses, dates of birth or leader passwords', async () => {
  assert.ok(files.length > 10);
  for (const name of files) {
    const source = await readFile(new URL(name, root), 'utf8');
    assert.doesNotMatch(source, /date_of_birth|dob_(day|month|year)|postal_code|\bprovince\b|member\.(address|city)\b/, name);
    assert.doesNotMatch(source, /cl\.password|\baccess_code\b/, name);
    // A wildcard would bring the hidden details back, also when saving a row.
    assert.doesNotMatch(source, /from\((['"])(members|class_leaders)\1\)\s*(\.(insert|update)\((?:(?!\.from\().)*?\)\s*)?\.select\((['"]\*|\))/s, name);
  }
});
