import { useEffect, useState } from 'react';
import { supabase } from '../supabase';

type Status = 'loading' | 'on' | 'off' | 'unknown' | 'error';

// Opened from the link in a thank-you email. The token after # is private to one member.
const EmailPreferences = () => {
  const token = window.location.hash.slice(1);
  const [status, setStatus] = useState<Status>('loading');
  const [saving, setSaving] = useState(false);

  const load = async (turnOn: boolean | null) => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) {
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

  useEffect(() => {
    void load(null);
  }, []);

  const message: Record<Status, string> = {
    loading: 'Loading…',
    on: 'You get an email when the church records your contribution.',
    off: 'These emails are off. Your contributions are still recorded as usual.',
    unknown: 'This link does not work. Please open it again from your email, or contact the church office.',
    error: 'Something went wrong. Please check your connection and try again.',
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-lg bg-white p-6 text-slate-900 shadow">
        <p className="text-sm text-slate-600">Ghana Methodist Church of Toronto</p>
        <h1 className="mt-1 text-xl font-bold">Contribution emails</h1>
        <p className="mt-4" role="status">{message[status]}</p>
        {status !== 'loading' && status !== 'unknown' && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void load(status === 'error' ? null : status === 'off')}
            className="mt-6 w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white disabled:opacity-60"
          >
            {status === 'on' ? 'Stop these emails' : status === 'off' ? 'Turn them back on' : 'Try again'}
          </button>
        )}
      </div>
    </main>
  );
};

export default EmailPreferences;
