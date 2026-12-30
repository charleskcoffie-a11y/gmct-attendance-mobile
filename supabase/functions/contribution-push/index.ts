// Sends the waiting contribution notices to members' phones. The database calls it (see
// sql/2026-12-30_contribution_push.sql). Only the database's timer has the key it checks.
// It takes no other input and sends only what the database says is due.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createKeys, sendPush, type PushKey } from './push.ts';

const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ??
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
const db = createClient(Deno.env.get('SUPABASE_URL')!, secret, { auth: { persistSession: false } });

async function rpc<T>(name: string, args = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

interface Batch { key: PushKey | null; sends: { id: string; endpoint: string }[] }

Deno.serve(async (request) => {
  try {
    const key = request.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
    if (!(await rpc<boolean>('gmct_push_allowed', { p_key: key }))) return Response.json({ error: 'not allowed' }, { status: 401 });
    const stopAt = Date.now() + 45_000;
    let total = 0;
    while (Date.now() < stopAt) {
      const batch = await rpc<Batch>('gmct_push_claim');
      if (!batch.key) {
        await rpc('gmct_push_save_key', await createKeys());
        continue;
      }
      if (batch.sends.length === 0) break;
      const results = await Promise.all(batch.sends.map(async ({ id, endpoint }) => ({ id, ...await sendPush(endpoint, batch.key!) })));
      await rpc('gmct_push_report', { p_results: results });
      total += results.length;
    }
    return Response.json({ handled: total });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'failed' }, { status: 500 });
  }
});
