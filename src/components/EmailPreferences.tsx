import { useEffect, useState } from 'react';
import { supabase } from '../supabase';

type Status = 'loading' | 'confirm' | 'confirmed' | 'on' | 'off' | 'unknown' | 'error';

// Opened from the link in a thank-you email. The token after # is private to one member.
const EmailPreferences = () => {
  const hash = window.location.hash.slice(1);
  const confirming = hash.startsWith('confirm=');
  const token = hash.replace('confirm=', '');
  const validToken = /^[0-9a-f-]{36}$/i.test(token);
  const [status, setStatus] = useState<Status>(confirming && validToken ? 'confirm' : 'loading');
  const [saving, setSaving] = useState(false);

  const load = async (turnOn: boolean | null) => {
    if (!validToken) {
      setStatus('unknown');
      return;
    }
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('gmct_contribution_email_preference', { p_token: token, p_on: turnOn });
      setStatus(error ? 'error' : (data as Status));
    } catch {
      setStatus('error');
    }
    setSaving(false);
  };

  const confirm = async () => {
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('gmct_contribution_email_confirm', { p_token: token });
      setStatus(error ? 'error' : data === 'on' ? 'confirmed' : 'unknown');
    } catch {
      setStatus('error');
    }
    setSaving(false);
  };

  useEffect(() => {
    // Confirming takes a tap, so a mail scanner that opens links can't do it.
    if (!confirming || !validToken) void load(null);
  }, []);

  const message: Record<Status, string> = {
    loading: 'Loading…',
    confirm: 'Do you want an email here when the church records your contribution?',
    confirmed: 'Your email is confirmed. We will write to you when the church records your next contribution.',
    on: 'You get an email when the church records your contribution.',
    off: 'These emails are off. Your contributions are still recorded as usual.',
    unknown: 'This link does not work. It may be too old. Please ask for a new one in GMCT Connect, or contact the church office.',
    error: 'Something went wrong. Please check your connection and try again.',
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-lg bg-white p-6 text-slate-900 shadow">
        <p className="text-sm text-slate-600">Ghana Methodist Church of Toronto</p>
        <h1 className="mt-1 text-xl font-bold">Contribution emails</h1>
        <p className="mt-4" role="status">{message[status]}</p>
        {status !== 'loading' && status !== 'unknown' && status !== 'confirmed' && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void (confirming ? confirm() : load(status === 'error' ? null : status === 'off'))}
            className="mt-6 w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white disabled:opacity-60"
          >
            {status === 'confirm' ? 'Confirm my email' : status === 'on' ? 'Stop these emails' : status === 'off' ? 'Turn them back on' : 'Try again'}
          </button>
        )}
      </div>
    </main>
  );
};

export default EmailPreferences;
