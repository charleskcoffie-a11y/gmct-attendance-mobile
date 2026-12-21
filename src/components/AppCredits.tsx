export default function AppCredits({ className = '' }: { className?: string }) {
  return (
    <div className={`text-center text-xs leading-5 text-slate-400 ${className}`} aria-label="About GMCT Connect">
      <p className="font-semibold text-slate-300">GMCT Connect &middot; Version {__APP_VERSION__}</p>
      <p>Published by Ghana Methodist Church of Toronto</p>
      <p>Developed by Rev. C.K. Coffie</p>
      <p>&copy; {new Date().getFullYear()} Ghana Methodist Church of Toronto</p>
    </div>
  );
}
