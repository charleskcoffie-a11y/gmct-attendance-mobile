// Works out which recorded contributions a member has not been thanked for on this device.
interface Recorded {
  id: string;
  category: string;
  amount: number;
  contributionDate: string;
  created_at?: string;
}

const DAY = 24 * 60 * 60 * 1000;
const RECENT_DAYS = 14;
const KEEP_DAYS = 60;

const age = (item: Recorded, now: number) => now - new Date(item.created_at || '').getTime();

// A pledge is a promise, not money received.
const isReceived = (item: Recorded) => item.amount > 0 && !['pledge', 'harvest-pledge'].includes(item.category);

// Old records typed in later are not news to the member.
const isCurrent = (item: Recorded, now: number) =>
  age(item, now) <= RECENT_DAYS * DAY && now - new Date(item.contributionDate).getTime() <= KEEP_DAYS * DAY;

export function unthanked<T extends Recorded>(items: T[], seen: string[], now = Date.now()): T[] {
  return items.filter((item) => isReceived(item) && !seen.includes(item.id) && isCurrent(item, now));
}

// Older ids can be dropped, because old entries are never shown again.
export function seenAfter(items: Recorded[], now = Date.now()): string[] {
  return items.filter((item) => age(item, now) <= KEEP_DAYS * DAY).map((item) => item.id);
}

const key = (memberId: string) => `gmct-thanked-contributions:${memberId}`;

export function readSeen(memberId: string): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key(memberId)) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function saveSeen(memberId: string, ids: string[]) {
  try {
    localStorage.setItem(key(memberId), JSON.stringify(ids));
  } catch {
    // Storage is full or blocked: the message simply shows again next time.
  }
}
