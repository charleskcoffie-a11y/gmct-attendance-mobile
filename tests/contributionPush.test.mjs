import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { authorization, createKeys, sendPush } from '../supabase/functions/contribution-push/push.ts';

const sql = name => readFile(new URL(`../sql/${name}`, import.meta.url), 'utf8');
const install = await sql('2026-12-30_contribution_push.sql');
const undo = await sql('2026-12-30_contribution_push_undo.sql');
const phone = n => `https://fcm.googleapis.com/fcm/send/${n}`;

const setAwake = (db, awake) => db.exec(`create or replace function gmct_private.contribution_push_awake() returns boolean language sql as 'select ${awake}'`);

async function database({ mode = 'live', key = true } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gmct_private; create schema vault; create schema net; create schema cron;
    grant usage on schema gmct_private to authenticated, service_role;
    create table vault.secrets (name text, secret text);
    create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(text, text, text) returns void language sql as 'insert into vault.secrets values ($2, $1)';
    create table net.calls (url text, headers jsonb);
    create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns void language sql as
      'insert into net.calls values ($1, $3)';
    create table cron.job (jobid int, jobname text);
    create table cron.job_run_details (jobid int, end_time timestamptz);
    create function cron.schedule(text, text, text) returns void language sql as 'insert into cron.job values (1, $1)';
    create function cron.unschedule(text) returns void language sql as 'delete from cron.job where jobname = $1';
    create function gmct_private.my_member_ids() returns setof text language sql as $$ select current_setting('test.member', true) $$;
    create table public.entries (id serial primary key, society_id text default 'gmct', member_id text, amount numeric default 20,
      type text default 'tithe', date date default (now() at time zone 'America/Toronto')::date, deleted boolean);`);
  await db.exec(install);
  // The hour of the day must not decide whether these tests pass.
  await setAwake(db, true);
  await db.exec(`update gmct_private.contribution_push_settings set mode = '${mode}'`);
  if (key) await db.query(`select public.gmct_push_save_key('PUB', '{"d":"x"}')`);
  return db;
}
const rows = async (db, query, args) => (await db.query(query, args)).rows;
const as = async (db, member, endpoint = null, on = null) => {
  await db.query(`select set_config('test.member', $1, false)`, [member]);
  return (await rows(db, 'select public.gmct_my_contribution_push($1, $2, $3) as r', [member, endpoint, on]))[0].r;
};
const run = db => db.query('select gmct_private.contribution_push_run()');
const age = db => db.exec(`update gmct_private.contribution_push_queue set queued_at = now() - interval '31 minutes'`);
const claim = async db => (await rows(db, 'select public.gmct_push_claim() as r'))[0].r;
const report = (db, results) => db.query('select public.gmct_push_report($1)', [JSON.stringify(results)]);

test('a contribution brings one notice per phone, after the 30-minute hold', async () => {
  const db = await database();
  await as(db, '1', phone('a'), true);
  await as(db, '1', phone('b'), true);
  await as(db, '2', phone('c'), true);
  await db.exec(`insert into entries (member_id) values ('1'), ('1'), ('9')`);
  await run(db);
  assert.equal((await claim(db)).sends.length, 0);
  await age(db);
  await run(db);
  assert.equal((await rows(db, 'select * from net.calls')).length, 1);
  const { sends, key } = await claim(db);
  assert.deepEqual(sends.map(s => s.endpoint).sort(), [phone('a'), phone('b')]);
  assert.deepEqual(key, { public: 'PUB', private: { d: 'x' } });
  assert.equal((await claim(db)).sends.length, 0, 'claimed only once');
  await report(db, sends.map(({ id }) => ({ id, status: 201 })));
  await run(db);
  assert.equal((await rows(db, 'select * from net.calls')).length, 1, 'nothing left to call for');
});

test('pledges, old, other-society, removed and changed entries bring nothing', async () => {
  const db = await database();
  await as(db, '1', phone('a'), true);
  await db.exec(`insert into entries (member_id, type) values ('1', 'pledge'), ('1', 'harvest-pledge');
    insert into entries (member_id, date) values ('1', now()::date - 30);
    insert into entries (member_id, society_id) values ('1', 'other');`);
  assert.equal((await rows(db, 'select * from gmct_private.contribution_push_queue')).length, 0);
  await db.exec(`insert into entries (member_id) values ('1'), ('1'); update entries set deleted = true where id = 5; update entries set member_id = '2' where id = 6;`);
  await age(db);
  await run(db);
  assert.equal((await claim(db)).sends.length, 0);
});

test('a phone belongs to the last member who turned it on, and off means off', async () => {
  const db = await database();
  assert.equal((await as(db, '1', phone('a'), true)).on, true);
  await as(db, '2', phone('a'), true);
  assert.equal((await as(db, '1', phone('a'))).on, false);
  await as(db, '1', phone('a'), false);
  assert.equal((await as(db, '2', phone('a'))).on, true, "one member can't turn off another's");
  await db.exec(`insert into entries (member_id) values ('2')`);
  await age(db);
  await run(db);
  assert.equal((await as(db, '2', phone('a'), false)).on, false);
  assert.equal((await claim(db)).sends.length, 0);
});

test('a phone passed to another member drops the notices waiting for the first', async () => {
  const db = await database();
  await as(db, '1', phone('a'), true);
  await db.exec(`insert into entries (member_id) values ('1')`);
  await age(db);
  await run(db);
  await as(db, '2', phone('a'), true);
  assert.equal((await claim(db)).sends.length, 0);
});

test('at night nothing goes out, not even a second try', async () => {
  const db = await database();
  await as(db, '1', phone('a'), true);
  await db.exec(`insert into entries (member_id) values ('1')`);
  await age(db);
  await run(db);
  await report(db, (await claim(db)).sends.map(({ id }) => ({ id, status: 500, error: 'x' })));
  await db.exec(`update gmct_private.contribution_push_sends set last_try = now() - interval '11 minutes'`);
  await setAwake(db, false);
  assert.equal((await claim(db)).sends.length, 0);
  await setAwake(db, true);
  assert.equal((await claim(db)).sends.length, 1);
});

test('only the signed-in member and real notification services are accepted', async () => {
  const db = await database();
  await db.query(`select set_config('test.member', '1', false)`);
  await assert.rejects(db.query(`select public.gmct_my_contribution_push('2', $1, true)`, [phone('a')]), /Sign in/);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://evilgoogle.com/x', 'https://google.com.evil.example/x', 'https://a@evil.example/.google.com/x', '', null]) {
    await assert.rejects(as(db, '1', bad, true), /do not work/, String(bad));
  }
  for (const good of ['https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-bl2p.notify.windows.com/w/?token=x']) {
    assert.equal((await as(db, '1', good, true)).on, true, good);
  }
});

test('gone phones are forgotten and failures stop after three tries', async () => {
  const db = await database();
  await as(db, '1', phone('a'), true);
  await as(db, '1', phone('b'), true);
  await db.query(`select gmct_private.contribution_push_test('1')`);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { sends } = await claim(db);
    assert.equal(sends.length, attempt === 1 ? 2 : 1);
    await report(db, sends.map(({ id, endpoint }) => ({ id, status: endpoint === phone('a') ? 410 : 500, error: 'x' })));
    await db.exec(`update gmct_private.contribution_push_sends set last_try = now() - interval '11 minutes'`);
  }
  assert.equal((await claim(db)).sends.length, 0);
  assert.deepEqual((await rows(db, 'select endpoint from gmct_private.contribution_push_devices')).map(r => r.endpoint), [phone('b')]);
  assert.equal((await rows(db, 'select status from gmct_private.contribution_push_sends'))[0].status, 'failed');
});

test('while off it is hidden, except for the one test member', async () => {
  const db = await database({ mode: 'off' });
  assert.deepEqual(await as(db, '1', phone('a'), true), { available: false });
  await db.exec(`update gmct_private.contribution_push_settings set test_member_id = '1'`);
  assert.equal((await as(db, '1', phone('a'), true)).on, true);
  assert.equal((await as(db, '2')).available, false);
});

test('the first run asks for a key, which is then never replaced', async () => {
  const db = await database({ key: false });
  assert.equal((await as(db, '1')).available, false);
  await run(db);
  assert.equal((await rows(db, 'select * from net.calls')).length, 1);
  assert.equal((await claim(db)).key, null);
  for (const name of ['one', 'two']) await db.query(`select public.gmct_push_save_key($1, '{}')`, [name]);
  assert.equal((await as(db, '1')).key, 'one');
  assert.equal((await rows(db, 'select * from vault.secrets')).length, 1);
});

test("the timer sends the sender's own key", async () => {
  const db = await database();
  await as(db, '1', phone('a'), true);
  await db.query(`select gmct_private.contribution_push_test('1')`);
  await run(db);
  const key = (await rows(db, 'select headers from net.calls'))[0].headers.Authorization.replace('Bearer ', '');
  assert.equal(key.length, 64);
  const allowed = async k => (await rows(db, 'select public.gmct_push_allowed($1) as r', [k]))[0].r;
  assert.equal(await allowed(key), true);
  assert.equal(await allowed('wrong'), false);
});

test('members and visitors cannot use the sending functions or read the tables', async () => {
  const db = await database();
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    for (const query of ['select public.gmct_push_claim()', `select public.gmct_push_allowed('x')`, `select public.gmct_push_report('[]')`, `select public.gmct_push_save_key('a', '{}')`, 'select * from gmct_private.contribution_push_devices']) {
      await assert.rejects(db.query(query), /permission denied/, `${role}: ${query}`);
    }
    await db.exec('reset role');
  }
  await db.exec('set role anon');
  await assert.rejects(db.query(`select public.gmct_my_contribution_push('1')`), /permission denied/);
});

test('a problem with notices never stops an entry, and undo removes everything', async () => {
  const db = await database();
  await as(db, '1', phone('a'), true);
  await db.exec('alter table gmct_private.contribution_push_queue rename to broken');
  await db.exec(`insert into entries (member_id) values ('1')`);
  assert.equal((await rows(db, 'select * from entries')).length, 1);
  await db.exec('alter table gmct_private.broken rename to contribution_push_queue');
  await db.exec(undo);
  await db.exec(`insert into entries (member_id) values ('1')`);
  assert.equal((await rows(db, `select 1 from pg_proc where proname ~ 'push'`)).length, 0);
});

test('the signature is valid and the notice carries no content', async () => {
  const { p_public, p_private } = await createKeys();
  const key = { public: p_public, private: p_private };
  const header = await authorization('https://web.push.apple.com/abc', key);
  const [, token, k] = header.match(/^vapid t=(\S+), k=(\S+)$/);
  const [head, body, signature] = token.split('.');
  const verifier = await crypto.subtle.importKey('raw', Buffer.from(k, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier, Buffer.from(signature, 'base64url'), Buffer.from(`${head}.${body}`)), true);
  const claims = JSON.parse(Buffer.from(body, 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
  assert.equal(await authorization('https://web.push.apple.com/other', key), header, 'reused, as Apple asks');

  const realFetch = globalThis.fetch;
  try {
    let sent;
    globalThis.fetch = async (url, options) => { sent = options; return new Response(null, { status: 201 }); };
    assert.deepEqual(await sendPush(phone('a'), key), { status: 201 });
    assert.equal(sent.body, undefined);
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal((await sendPush(phone('a'), key)).status, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});
