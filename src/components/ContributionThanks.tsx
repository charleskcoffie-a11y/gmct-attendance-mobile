import { useEffect, useState } from 'react';
import { formatCategoryLabel, getGroupedCategoryKey } from '../contributionLabels';
import { readSeen, saveSeen, seenAfter, unthanked } from '../contributionThanks';
import { getMemberContributions } from '../supabase';
import { MemberContribution } from '../types';

const money = (value: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(value);

const longDate = (isoDate: string) =>
  new Date(`${isoDate.slice(0, 10)}T12:00:00`).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' });

// Thanks a member for contributions recorded since they last pressed OK on this device.
export default function ContributionThanks({ memberId }: { memberId: string }) {
  const [all, setAll] = useState<MemberContribution[]>([]);
  const [fresh, setFresh] = useState<MemberContribution[]>([]);

  useEffect(() => {
    let current = true;
    const check = () => {
      getMemberContributions(memberId)
        .then((rows) => {
          if (!current) return;
          setAll(rows);
          setFresh(unthanked(rows, readSeen(memberId)));
        })
        .catch(() => undefined); // Offline: try again when the app is next opened.
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    setFresh([]);
    check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      current = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [memberId]);

  if (fresh.length === 0) return null;

  const dismiss = () => {
    saveSeen(memberId, seenAfter(all));
    setFresh([]);
  };

  return (
    <section role="status" className="mb-6 rounded-xl border border-emerald-600 bg-emerald-950 p-5 text-slate-100">
      <h2 className="text-lg font-semibold">Thank you for your contribution</h2>
      <p className="mt-1 text-sm text-emerald-100">The church has recorded:</p>
      <ul className="mt-3 space-y-2">
        {fresh.map((item) => (
          <li key={item.id} className="flex items-baseline justify-between gap-3 text-sm">
            <span>
              {formatCategoryLabel(getGroupedCategoryKey(item.category))}, {longDate(item.contributionDate)}
            </span>
            <strong>{money(item.amount)}</strong>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-emerald-100">If anything looks wrong, please contact the church office.</p>
      <button
        type="button"
        onClick={dismiss}
        className="mt-4 w-full rounded-lg bg-emerald-700 px-4 py-3 font-semibold text-white transition hover:bg-emerald-600"
      >
        OK
      </button>
    </section>
  );
}
