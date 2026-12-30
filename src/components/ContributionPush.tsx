import { useEffect, useRef, useState } from 'react';
import { supabase } from '../supabase';
import {
  askForPushAgain, currentSubscription, mayAskForPush, pushOwner, pushSupport, setPushOwner, stopPushOnThisDevice, subscribe,
} from '../services/pushService';

interface PushChoice {
  available: boolean;
  key?: string;
  on?: boolean;
}

// Lets a member get a notification on this phone when the church records a contribution.
export default function ContributionPush({ memberId }: { memberId: string }) {
  const support = pushSupport();
  const [choice, setChoice] = useState<PushChoice | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const askRef = useRef<HTMLDialogElement>(null);

  const call = async (args: { p_endpoint?: string; p_on?: boolean } = {}) => {
    const { data, error: problem } = await supabase.rpc('gmct_my_contribution_push', { p_member_id: memberId, ...args });
    if (problem) throw problem;
    return data as PushChoice;
  };

  useEffect(() => {
    if (support === 'no') return;
    let cancelled = false;
    const load = async () => {
      if (support === 'install-first') return call();
      const owner = pushOwner();
      if (owner && owner !== memberId) {
        await stopPushOnThisDevice();
        setPushOwner(null);
      }
      const existing = await currentSubscription();
      const now = await call({ p_endpoint: existing?.endpoint });
      if (!now.available || now.on || owner !== memberId || Notification.permission !== 'granted') return now;
      // This member had notices on here, but signed out or the browser changed the address.
      const { endpoint } = await subscribe(now.key!);
      return call({ p_endpoint: endpoint, p_on: true });
    };
    // Until the church turns this on, or while offline, the card stays hidden.
    load().then((now) => {
      if (cancelled) return;
      setChoice(now);
      const blocked = support === 'yes' && Notification.permission === 'denied';
      setAsking(now.available && !now.on && !blocked && mayAskForPush(memberId));
    }).catch(() => !cancelled && setChoice(null));
    return () => { cancelled = true; };
  }, [memberId]);

  useEffect(() => {
    if (asking && !askRef.current?.open) askRef.current?.showModal();
  }, [asking]);

  if (!choice?.available) return null;

  const notNow = () => {
    askForPushAgain(memberId, 'next month');
    setAsking(false);
  };

  const turnOn = async () => {
    // Ask first: phones only show the question straight after a tap.
    if ((await Notification.requestPermission()) !== 'granted') {
      setError('Notifications are blocked for GMCT Connect. Allow them in your phone or browser settings, then try again.');
      return;
    }
    const { endpoint } = await subscribe(choice.key!);
    setChoice(await call({ p_endpoint: endpoint, p_on: true }));
    setPushOwner(memberId);
  };

  const turnOff = async () => {
    const existing = await currentSubscription();
    setChoice(await call({ p_endpoint: existing?.endpoint ?? '', p_on: false }));
    setPushOwner(null);
    askForPushAgain(memberId, 'never');
    await stopPushOnThisDevice();
  };

  const change = async () => {
    setSaving(true);
    setError('');
    try {
      await (choice.on ? turnOff() : turnOn());
    } catch (problem) {
      const { code, message } = problem as { code?: string; message?: string };
      setError(code === '22023' && message ? message : 'This did not save. Please check your connection and try again.');
    }
    setSaving(false);
  };

  // The phone's own question follows this tap. Whatever the answer, don't ask again on every visit.
  const allow = async () => {
    await change();
    notNow();
  };

  const iphoneSteps = `On an iPhone, first add GMCT Connect to your Home Screen: in Safari, tap Share, then Add to Home Screen.
    Open it from there, sign in, and turn notifications on.`;

  return (
    <div className="mt-6 rounded-xl border border-slate-700 bg-slate-800/50 p-5">
      <h2 className="text-lg font-semibold">Phone notifications</h2>
      <p className="mt-1 text-sm text-slate-300" role="status">
        {choice.on
          ? 'On. This phone gets a notification when the church records your contribution.'
          : 'Get a notification on this phone when the church records your contribution. No email needed.'}
      </p>
      {support === 'install-first' ? (
        <p className="mt-3 text-sm text-amber-200">
          {iphoneSteps}
        </p>
      ) : (
        <button
          type="button"
          disabled={saving}
          onClick={() => void change()}
          className={choice.on
            ? 'mt-4 rounded-lg bg-slate-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-600 disabled:opacity-60'
            : 'mt-4 w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white transition hover:bg-blue-600 disabled:opacity-60'}
        >
          {saving ? 'Saving…' : choice.on ? 'Turn off' : 'Turn on notifications'}
        </button>
      )}
      {error && <p className="mt-3 text-sm text-red-300" role="alert">{error}</p>}
      {asking && (
        <dialog
          ref={askRef}
          onCancel={notNow}
          aria-labelledby="push-ask-title"
          aria-describedby="push-ask-text"
          className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100 shadow-2xl backdrop:bg-slate-950/80"
        >
          <h2 id="push-ask-title" className="text-xl font-bold">Know when your contribution is recorded</h2>
          <p id="push-ask-text" className="mt-2 text-sm leading-6 text-slate-300">
            GMCT Connect can send a notification to this phone each time the church records your contribution. It never shows the amount.
            {support === 'install-first' && ` ${iphoneSteps}`}
          </p>
          {support === 'install-first' ? (
            <button type="button" onClick={notNow} className="mt-5 w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white transition hover:bg-blue-600">
              OK
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => void allow()}
                className="mt-5 w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white transition hover:bg-blue-600 disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Allow notifications'}
              </button>
              <button type="button" disabled={saving} onClick={notNow} className="mt-2 w-full rounded-lg px-4 py-3 font-semibold text-slate-300 transition hover:bg-slate-800">
                Not now
              </button>
            </>
          )}
        </dialog>
      )}
    </div>
  );
}
