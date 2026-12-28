import { Share2 } from 'lucide-react';

// The website works for everyone today. Point this at the App Store page once the app is public there.
export const APP_SHARE_URL = 'https://gmctattendance.netlify.app';

const SHARE_MESSAGE =
  'Hello! I use GMCT Connect, the app for members of Ghana Methodist Church of Toronto. ' +
  `You can see your contributions and mark your attendance. Open it here: ${APP_SHARE_URL}`;

// With no phone number in the link, WhatsApp asks the member which chat to send it to.
export const WHATSAPP_SHARE_URL = `https://wa.me/?text=${encodeURIComponent(SHARE_MESSAGE)}`;

export default function ShareApp() {
  return (
    <div className="mt-6 rounded-xl border border-slate-700 bg-slate-800/50 p-5">
      <h2 className="text-lg font-semibold">Share GMCT Connect</h2>
      <p className="mt-1 text-sm text-slate-400">Send the app to a friend from church.</p>
      <a
        href={WHATSAPP_SHARE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-green-700 px-4 py-3 font-semibold text-white transition hover:bg-green-600"
      >
        <Share2 className="h-4 w-4" />
        Share on WhatsApp
      </a>
    </div>
  );
}
