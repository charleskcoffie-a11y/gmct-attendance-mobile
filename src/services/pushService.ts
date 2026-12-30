// Which member asked for notices on this phone. It lets notices come back on after signing
// out and in again, and stops them when someone else signs in here.
const OWNER_KEY = 'contributionPushMember';

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

export type PushSupport = 'yes' | 'install-first' | 'no';

export function pushSupport(): PushSupport {
  // The store apps can't receive web notices; they need their own kind.
  const { Capacitor } = window as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (Capacitor?.isNativePlatform?.()) return 'no';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'yes';
  // An iPhone allows notices only once the site is on the Home Screen.
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !isStandalone() ? 'install-first' : 'no';
}

export const pushOwner = () => localStorage.getItem(OWNER_KEY);
export const setPushOwner = (memberId: string | null) =>
  memberId ? localStorage.setItem(OWNER_KEY, memberId) : localStorage.removeItem(OWNER_KEY);

// The app asks once on opening. "Not now" is respected for a month, and turning notices off for good.
const askKey = (memberId: string) => `contributionPushAskAfter:${memberId}`;
export const mayAskForPush = (memberId: string) => Date.now() > Number(localStorage.getItem(askKey(memberId)) ?? 0);
export const askForPushAgain = (memberId: string, when: 'next month' | 'never') =>
  localStorage.setItem(askKey(memberId), String(when === 'never' ? Number.MAX_SAFE_INTEGER : Date.now() + 30 * 24 * 60 * 60 * 1000));

export async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
  return (await registration?.pushManager.getSubscription()) ?? null;
}

const bytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));

export async function subscribe(key: string) {
  const { pushManager } = await navigator.serviceWorker.ready;
  const wanted = bytes(key);
  const existing = await pushManager.getSubscription();
  if (existing) {
    const used = new Uint8Array(existing.options.applicationServerKey ?? new ArrayBuffer(0));
    if (used.length === wanted.length && used.every((value, index) => value === wanted[index])) return existing;
    await existing.unsubscribe();
  }
  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
}

// After signing out, this phone gets no more notices. The server forgets it on the next try.
export async function stopPushOnThisDevice() {
  if (pushSupport() !== 'yes') return;
  try {
    await (await currentSubscription())?.unsubscribe();
  } catch (error) {
    console.error('Notifications could not be turned off:', error);
  }
}
