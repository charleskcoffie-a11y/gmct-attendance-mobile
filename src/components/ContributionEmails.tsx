import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../supabase';

interface EmailChoice {
  available: boolean;
  email?: string | null;
  pending?: string | null;
  on?: boolean;
}

// Lets a member add the address that gets a thank-you when the church records a contribution.
// It is separate from the sign-in email, so changing it never affects their login.
export default function ContributionEmails({ memberId }: { memberId: string }) {
  const [choice, setChoice] = useState<EmailChoice | null>(null);
  const [email, setEmail] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const call = async (change: { p_email?: string; p_on?: boolean } = {}) => {
    const { data, error: problem } = await supabase.rpc('gmct_my_contribution_email', { p_member_id: memberId, ...change });
    if (problem) throw problem;
    setChoice(data as EmailChoice);
  };

  useEffect(() => {
    // Until the church turns this on, or while offline, the card stays hidden.
    call().catch(() => setChoice(null));
  }, [memberId]);

  if (!choice?.available) return null;

  const save = async (change: { p_email?: string; p_on?: boolean }) => {
    setSaving(true);
    setError('');
    try {
      await call(change);
      setEditing(false);
      setEmail('');
    } catch (problem) {
      const { code, message } = problem as { code?: string; message?: string };
      setError((code === '22023' || code === '54000') && message ? message : 'This did not save. Please check your connection and try again.');
    }
    setSaving(false);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save({ p_email: email });
  };

  const showForm = editing || (!choice.email && !choice.pending);
  const linkButton = 'rounded-lg bg-slate-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-600 disabled:opacity-60';

  return (
    <div className="mt-6 rounded-xl border border-slate-700 bg-slate-800/50 p-5">
      <h2 className="text-lg font-semibold">Contribution emails</h2>
      <p className="mt-1 text-sm text-slate-300" role="status">
        {choice.email
          ? choice.on
            ? `We email ${choice.email} when the church records your contribution.`
            : `Emails to ${choice.email} are off.`
          : 'Get an email when the church records your contribution.'}
      </p>
      {choice.pending && (
        <p className="mt-2 text-sm text-amber-200">
          We sent a link to {choice.pending}. Open it to confirm your address. If you don't see it, check your spam folder.
        </p>
      )}

      {showForm ? (
        <form onSubmit={submit} className="mt-4">
          <label className="text-sm text-slate-200">
            Your email address
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-3 text-base text-white"
            />
          </label>
          <button
            type="submit"
            disabled={saving}
            className="mt-3 w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white transition hover:bg-blue-600 disabled:opacity-60"
          >
            {saving ? 'Sending…' : 'Send me a link to confirm'}
          </button>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {choice.email && (
            <button type="button" disabled={saving} onClick={() => void save({ p_on: !choice.on })} className={linkButton}>
              {choice.on ? 'Turn off' : 'Turn on'}
            </button>
          )}
          {choice.pending && (
            <button type="button" disabled={saving} onClick={() => void save({ p_email: choice.pending! })} className={linkButton}>
              Send the link again
            </button>
          )}
          <button type="button" disabled={saving} onClick={() => setEditing(true)} className={linkButton}>
            Change email
          </button>
        </div>
      )}
      {error && <p className="mt-3 text-sm text-red-300" role="alert">{error}</p>}
    </div>
  );
}
