import { useState } from 'react';
import { authService } from '../services/authService';
import { Lock, Check, AlertCircle } from 'lucide-react';

interface ChangePasswordProps {
  onPasswordChanged: () => void;
  onCancel?: () => void;
}

const MIN_LENGTH = 6;

// First sign-in screen. Kept to one visible box and large text so it is easy for
// older members: they can see what they type, so there is nothing to retype.
export default function ChangePassword({ onPasswordChanged, onCancel }: ChangePasswordProps) {
  const [newPassword, setNewPassword] = useState('');
  const [hidePassword, setHidePassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (newPassword.length < MIN_LENGTH) {
      setError(`Please use at least ${MIN_LENGTH} letters or numbers.`);
      return;
    }

    // A space added by a phone keyboard would lock the member out later.
    if (newPassword !== newPassword.trim()) {
      setError('Please remove the space at the start or end of your password.');
      return;
    }

    setLoading(true);

    try {
      const { error: updateError } = await authService.updatePassword(newPassword);

      if (updateError) {
        setError(
          /different from the old password/i.test(updateError)
            ? 'That is the starter password. Please choose a different one of your own.'
            : updateError
        );
        return;
      }

      onPasswordChanged();
    } catch (err: any) {
      console.error('Error updating password:', err);
      setError('Your password was not saved. Please check your internet and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-800/50 rounded-2xl border border-slate-700 p-6 sm:p-8">
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-indigo-600/20 mb-4">
            <Lock className="w-8 h-8 text-indigo-400" />
          </div>
          <h1 className="text-3xl font-bold mb-3">Choose your own password</h1>
          <p className="text-lg text-slate-200">
            You only do this once. Pick something you will remember.
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-6 p-4 bg-red-900/50 border border-red-700 rounded-lg flex items-start gap-3">
            <AlertCircle className="w-6 h-6 text-red-300 flex-shrink-0 mt-0.5" />
            <p className="text-red-100 text-lg">{error}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label htmlFor="newPassword" className="block text-xl font-semibold mb-2">
              Your new password
            </label>
            <input
              id="newPassword"
              type={hidePassword ? 'password' : 'text'}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setError('');
              }}
              className="w-full p-4 text-2xl rounded-lg bg-slate-900 border-2 border-slate-600 focus:border-indigo-400 focus:outline-none"
              autoComplete="new-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby="newPasswordHelp"
              required
            />
            <p id="newPasswordHelp" className="mt-2 text-lg text-slate-200">
              Use at least {MIN_LENGTH} letters or numbers. Write it down and keep it somewhere safe.
            </p>
            <label className="mt-4 flex items-center gap-3 text-lg text-slate-200">
              <input
                type="checkbox"
                checked={hidePassword}
                onChange={(e) => setHidePassword(e.target.checked)}
                className="w-6 h-6"
              />
              Hide what I type
            </label>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-4 px-4 bg-indigo-600 hover:bg-indigo-700 rounded-lg text-xl font-semibold transition disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <Check className="w-6 h-6" />
            {loading ? 'Saving...' : 'Save and continue'}
          </button>

          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="w-full py-3 px-4 bg-slate-700 hover:bg-slate-600 rounded-lg text-lg font-medium transition"
            >
              Not now, sign out
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
