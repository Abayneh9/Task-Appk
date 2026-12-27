import { LogOut, ShieldAlert, ArrowRight } from 'lucide-react';

interface RoleMismatchScreenProps {
  email: string;
  intendedPortal: 'admin' | 'worker';
  actualRole: 'admin' | 'user';
  onContinueActual: () => void;
  onSwitchAccount: () => void;
}

export function RoleMismatchScreen({
  email,
  intendedPortal,
  actualRole,
  onContinueActual,
  onSwitchAccount,
}: RoleMismatchScreenProps) {
  const blockedAdmin = intendedPortal === 'admin' && actualRole !== 'admin';

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
        <div
          className={`w-11 h-11 rounded-lg flex items-center justify-center mx-auto mb-4 ${
            blockedAdmin ? 'bg-rose-50 text-rose-700' : 'bg-teal-50 text-teal-700'
          }`}
        >
          <ShieldAlert className="w-5 h-5" />
        </div>

        <h1 className="font-display text-xl font-semibold text-slate-900">
          {blockedAdmin ? 'Admin access required' : 'Admin account detected'}
        </h1>

        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          {blockedAdmin ? (
            <>
              <strong>{email}</strong> is registered as a <strong>Worker</strong> account and
              cannot open the Job Assigner / Admin Panel. An existing admin must promote this
              account in Team & Presence first.
            </>
          ) : (
            <>
              <strong>{email}</strong> holds <strong>Admin / Job Assigner</strong> permissions. You
              selected the Worker portal—choose which panel to open.
            </>
          )}
        </p>

        <div className="mt-6 space-y-2.5">
          <button
            type="button"
            onClick={onContinueActual}
            className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg transition-colors"
          >
            {blockedAdmin ? 'Open Worker Dashboard' : 'Open Admin Panel'}
            <ArrowRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onSwitchAccount}
            className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sign Out & Switch Google Account
          </button>
        </div>
      </div>
    </div>
  );
}
