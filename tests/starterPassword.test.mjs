import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const sql = name => readFile(new URL(`../sql/${name}`, import.meta.url), 'utf8');
const setup = await sql('2026-12-22_private_member_starter_password.sql');
const move = await sql('2026-12-22_move_members_to_private_starter_password.sql');
const OLD = 'gmct2026';
const STARTER = 'example-only-starter';
const id = n => `00000000-0000-0000-0000-00000000000${n}`;

async function database(starter = STARTER) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions;
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets (name TEXT, decrypted_secret TEXT);
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (
      id UUID PRIMARY KEY, instance_id UUID, email TEXT, encrypted_password TEXT,
      email_confirmed_at TIMESTAMPTZ, raw_app_meta_data JSONB, raw_user_meta_data JSONB,
      created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ, aud TEXT, role TEXT,
      confirmation_token TEXT, recovery_token TEXT, email_change TEXT, email_change_token_new TEXT);
    CREATE TABLE public.members (id UUID PRIMARY KEY, name TEXT, email TEXT, class_number TEXT, member_number TEXT);
    CREATE TABLE public.app_settings (id TEXT, attendance_admin_password TEXT, admin_password TEXT);
    INSERT INTO public.app_settings VALUES ('app_settings', 'test-admin', NULL);
    CREATE FUNCTION public.member_login_email(TEXT, TEXT) RETURNS TEXT LANGUAGE sql AS
      $$ SELECT lower(COALESCE($2, $1)) || '@gmct.member' $$;
    CREATE FUNCTION public.repair_member_auth_accounts(TEXT) RETURNS JSONB LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    INSERT INTO public.members VALUES
      ('${id(1)}', 'Old default', '1@gmct.member', '1', '1'),
      ('${id(2)}', 'Own password', '2@gmct.member', '1', '2'),
      ('${id(3)}', 'Linked by email', '3@gmct.member', '1', '3'),
      ('${id(4)}', 'No login', '4@gmct.member', '1', '4');
    INSERT INTO auth.users (id, email, encrypted_password, raw_user_meta_data) VALUES
      ('${id(1)}', '1@gmct.member', extensions.crypt('${OLD}', extensions.gen_salt('bf', 4)), '{"password_changed": false, "name": "keep"}'),
      ('${id(2)}', '2@gmct.member', extensions.crypt('my own one', extensions.gen_salt('bf', 4)), '{"password_changed": true}'),
      ('${id(7)}', '3@GMCT.member', extensions.crypt('${OLD}', extensions.gen_salt('bf', 4)), NULL),
      ('${id(8)}', 'not-a-member@example.org', extensions.crypt('${OLD}', extensions.gen_salt('bf', 4)), NULL),
      ('${id(9)}', 'no-password@example.org', '', NULL);`);
  if (starter !== null) await db.query('INSERT INTO vault.decrypted_secrets VALUES ($1, $2)', ['member_starter_password', starter]);
  return db;
}
const users = async db => Object.fromEntries((await db.query('SELECT * FROM auth.users')).rows.map(r => [r.id, r]));
const opens = async (db, userId, password) => (await db.query(
  'SELECT encrypted_password = extensions.crypt($2, encrypted_password) AS ok FROM auth.users WHERE id = $1', [userId, password])).rows[0].ok;
const reset = (db, n, code = 'test-admin') => db.query('SELECT public.reset_member_password_to_default($1, $2) AS r', [id(n), code]);

test('setup changes no existing login and can be run twice', async () => {
  const db = await database();
  const before = await users(db);
  await db.exec(setup);
  await db.exec(setup);
  assert.deepEqual(await users(db), before);
});

test('move changes only member logins still on the old default', async () => {
  const db = await database();
  await db.exec(setup);
  const before = await users(db);
  assert.equal(Number((await db.query(move)).rows[0].members_moved), 2);
  const after = await users(db);
  for (const n of [2, 8, 9]) assert.deepEqual(after[id(n)], before[id(n)]);
  for (const n of [1, 7]) {
    assert.equal(await opens(db, id(n), STARTER), true);
    assert.equal(await opens(db, id(n), OLD), false);
    assert.equal(after[id(n)].raw_user_meta_data.password_changed, false);
    assert.equal(after[id(n)].email, before[id(n)].email);
  }
  assert.equal(after[id(1)].raw_user_meta_data.name, 'keep');
  assert.equal(Number((await db.query(move)).rows[0].members_moved), 0);
});

test('nothing changes when the secret is missing or unusable', async () => {
  for (const [starter, message] of [[null, /not been set/], ['short', /too short/], ['padded-value ', /space/], [OLD.toUpperCase(), /old published/]]) {
    const db = await database(starter);
    await db.exec(setup);
    const before = await users(db);
    await assert.rejects(db.query(move), message);
    await assert.rejects(reset(db, 1), message);
    assert.deepEqual(await users(db), before);
  }
});

test('reset uses the starter password, never returns it, and creates a usable login', async () => {
  const db = await database();
  await db.exec(setup);
  for (const n of [2, 4]) {
    const result = (await reset(db, n)).rows[0].r;
    assert.equal(result.success, true);
    assert.ok(!JSON.stringify(result).includes(STARTER));
    assert.equal(await opens(db, id(n), STARTER), true);
  }
  const created = (await users(db))[id(4)];
  for (const column of ['confirmation_token', 'recovery_token', 'email_change', 'email_change_token_new']) assert.equal(created[column], '');
  await assert.rejects(reset(db, 1, 'wrong'), /Invalid admin password/);
});

test('reset has no built-in admin password', async () => {
  const db = await database();
  await db.exec(setup);
  await db.exec('UPDATE public.app_settings SET attendance_admin_password = NULL');
  await assert.rejects(reset(db, 1, 'admin123'), /No admin password is set/);
  await assert.rejects(reset(db, 1, ''), /No admin password is set/);
});

test('reset works when only the admin_password column exists, as in the live database', async () => {
  const db = await database();
  await db.exec(`ALTER TABLE public.app_settings DROP COLUMN attendance_admin_password;
    UPDATE public.app_settings SET admin_password = 'live-admin';`);
  await db.exec(setup);
  assert.equal((await reset(db, 1, 'live-admin')).rows[0].r.success, true);
  await assert.rejects(reset(db, 1, 'test-admin'), /Invalid admin password/);
});

test('setup leaves no function that still uses the old default', async () => {
  const db = await database();
  await db.exec(`
    CREATE FUNCTION public.create_member_auth_user() RETURNS TRIGGER LANGUAGE plpgsql AS
      $$ DECLARE p TEXT := '${OLD}'; BEGIN INSERT INTO auth.users (id, email, encrypted_password) VALUES (NEW.id, NEW.email, p); RETURN NEW; END $$;
    CREATE TRIGGER create_auth_user_on_member_insert AFTER INSERT ON public.members
      FOR EACH ROW EXECUTE FUNCTION public.create_member_auth_user();`);
  await db.exec(setup);
  await db.exec(`INSERT INTO public.members VALUES ('${id(5)}', 'New', '5@gmct.member', '1', '5')`);
  assert.equal((await users(db))[id(5)], undefined);
  // Only the check that refuses the old default may mention it.
  const { rows } = await db.query("SELECT proname FROM pg_proc WHERE prokind = 'f' AND prosrc LIKE '%' || $1 || '%'", [OLD]);
  assert.deepEqual(rows.map(r => r.proname), ['starter_password_hash']);
});

test('the app cannot read the starter password', async () => {
  const db = await database();
  await db.exec(setup);
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(db.query('SELECT gmct_private.starter_password_hash()'), /permission denied/);
    await db.exec('RESET ROLE');
  }
});

test('the old default is not in the app or the guides', () => {
  const root = new URL('..', import.meta.url).pathname;
  const files = execFileSync('git', ['grep', '-lIi', OLD], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(files.filter(f => !f.startsWith('sql/') && !f.startsWith('tests/')), []);
});
