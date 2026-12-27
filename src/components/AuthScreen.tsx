import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { EntryPortal } from '../types';

const HERO_IMAGE = '/src/assets/images/login_modern_workspace_1798375040280.jpg';

const PORTAL_META: Record<
  EntryPortal,
  {
    title: string;
    shortLabel: string;
    description: string;
    googleCta: string;
  }
> = {
  worker: {
    title: 'Worker / Freelancer',
    shortLabel: 'Worker',
    description:
      'Claim open assignments, upload deliverables, message admins in real time, and track invoices.',
    googleCta: 'Continue with Google as Worker',
  },
  admin: {
    title: 'Job Assigner / Admin',
    shortLabel: 'Admin / Assigner',
    description:
      'Assign tasks, monitor live team presence, review submitted files, and manage workspace roles.',
    googleCta: 'Continue with Google as Admin',
  },
};

function BrandMark({ light = false }: { light?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        width="28"
        height="28"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          width="28"
          height="28"
          rx="7"
          fill={light ? '#0F766E' : '#0F172A'}
        />
        <path
          d="M7.5 9.5L11.2 18.5L14 12.2L16.8 18.5L20.5 9.5"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span
        className={`font-display text-lg font-bold tracking-tight ${
          light ? 'text-white' : 'text-slate-900'
        }`}
      >
        Workledger
      </span>
    </div>
  );
}

function GoogleGlyph() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function WorkspaceArchitectureGraphic() {
  return (
    <div className="border-t border-white/10 pt-6">
      <svg
        viewBox="0 0 460 118"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-auto"
        role="img"
        aria-label="Workspace architecture connecting Job Assigner and Worker portals through task sync, media chat, presence, and invoices"
      >
        <defs>
          <linearGradient id="wlFlowLine" x1="128" y1="59" x2="332" y2="59" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#94A3B8" stopOpacity="0.45" />
            <stop offset="50%" stopColor="#2DD4BF" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#94A3B8" stopOpacity="0.45" />
          </linearGradient>
        </defs>

        {/* Structural horizontal baseline grid */}
        <line x1="128" y1="59" x2="332" y2="59" stroke="url(#wlFlowLine)" strokeWidth="1.5" strokeDasharray="4 4" />
        <line x1="230" y1="18" x2="230" y2="100" stroke="#334155" strokeWidth="1" />

        {/* Left Node: Admin / Assigner Portal */}
        <rect x="1" y="19" width="126" height="80" rx="10" fill="#111C33" stroke="#334155" strokeWidth="1" />
        <rect x="14" y="32" width="24" height="24" rx="6" fill="#1E293B" stroke="#475569" strokeWidth="1" />
        <path d="M26 39L31 41.2V44.8C31 47.6 28.8 50 26 51C23.2 50 21 47.6 21 44.8V41.2L26 39Z" stroke="#E2E8F0" strokeWidth="1.4" strokeLinejoin="round" />
        <text x="14" y="72" fill="#F8FAFC" fontSize="12" fontWeight="600" fontFamily="Plus Jakarta Sans, sans-serif">
          Admin Panel
        </text>
        <text x="14" y="87" fill="#94A3B8" fontSize="10.5" fontFamily="DM Sans, sans-serif">
          Assign · Review · Pay
        </text>

        {/* Center Relay Hub */}
        <rect x="176" y="15" width="108" height="28" rx="6" fill="#0F172A" stroke="#1E293B" strokeWidth="1" />
        <text x="230" y="33" textAnchor="middle" fill="#CBD5E1" fontSize="10.5" fontWeight="500" fontFamily="DM Sans, sans-serif">
          Tasks &amp; Files
        </text>

        <circle cx="230" cy="59" r="11" fill="#0F766E" stroke="#5EEAD4" strokeOpacity="0.45" strokeWidth="1.5" />
        <path d="M225.5 59H234.5M231.5 56L234.5 59L231.5 62" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />

        <rect x="170" y="75" width="120" height="28" rx="6" fill="#0F172A" stroke="#1E293B" strokeWidth="1" />
        <text x="230" y="93" textAnchor="middle" fill="#CBD5E1" fontSize="10.5" fontWeight="500" fontFamily="DM Sans, sans-serif">
          Chat · Presence · Alerts
        </text>

        {/* Right Node: Worker Portal */}
        <rect x="333" y="19" width="126" height="80" rx="10" fill="#0D262B" stroke="#0F766E" strokeOpacity="0.7" strokeWidth="1" />
        <rect x="346" y="32" width="24" height="24" rx="6" fill="#0F766E" />
        <path d="M353 42H363V49H353V42ZM356 42V40C356 39.4 356.4 39 357 39H359C359.6 39 360 39.4 360 40V42" stroke="#FFFFFF" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
        <text x="346" y="72" fill="#F8FAFC" fontSize="12" fontWeight="600" fontFamily="Plus Jakarta Sans, sans-serif">
          Worker Hub
        </text>
        <text x="346" y="87" fill="#99F6E4" fontSize="10.5" fontFamily="DM Sans, sans-serif">
          Deliver · Chat · Track
        </text>
      </svg>
    </div>
  );
}

export function AuthScreen() {
  const { signInWithGoogle, signInWithEmail, signUpWithEmail, authError, clearAuthError } =
    useAuth();
  const [selectedPortal, setSelectedPortal] = useState<EntryPortal>('worker');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const portalInfo = PORTAL_META[selectedPortal];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password, selectedPortal);
      } else {
        await signUpWithEmail(displayName, email, password);
      }
    } catch {
      // authError already displayed
    } finally {
      setSubmitting(false);
    }
  };

  const handleGooglePortal = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await signInWithGoogle(selectedPortal);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 grid lg:grid-cols-12 items-stretch">
      {/* Left Architectural Showcase Column (Desktop) */}
      <aside className="hidden lg:flex lg:col-span-6 bg-[#0B1324] text-white p-10 xl:p-12 flex-col justify-between gap-8 relative overflow-hidden">
        {/* Subtle structural grid lines */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #94a3b8 1px, transparent 1px), linear-gradient(to bottom, #94a3b8 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <BrandMark light />
          <div className="text-xs text-slate-400 flex items-center gap-2 whitespace-nowrap">
            <span>Tasks</span>
            <span aria-hidden="true">·</span>
            <span>Media Chat</span>
            <span aria-hidden="true">·</span>
            <span>Invoices</span>
          </div>
        </div>

        {/* Framed Studio Photography + Editorial Copy */}
        <div className="relative z-10 space-y-6 my-auto">
          <div className="relative rounded-2xl overflow-hidden border border-white/10 bg-slate-900 aspect-[16/10]">
            {!imgFailed ? (
              <img
                src={HERO_IMAGE}
                alt="Minimalist studio workspace with natural daylight and architectural glass"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-slate-800 via-slate-900 to-teal-950 flex items-center justify-center">
                <BrandMark light />
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent" />
            <div className="absolute bottom-5 left-6 right-6">
              <h1 className="font-display text-2xl xl:text-3xl font-semibold leading-tight tracking-tight text-white [text-wrap:balance]">
                One verified workspace for task delivery and oversight.
              </h1>
            </div>
          </div>

          <p className="text-sm text-slate-300 leading-relaxed max-w-xl">
            Authenticate directly into your dedicated Worker Dashboard or Job Assigner panel with
            real-time Firestore sync, media sharing, presence tracking, and mobile push alerts.
          </p>
        </div>

        <div className="relative z-10">
          <WorkspaceArchitectureGraphic />
        </div>
      </aside>

      {/* Right Authentication Workspace */}
      <main className="lg:col-span-6 flex flex-col justify-between bg-slate-50">
        {/* Compact Mobile Visual Banner */}
        <div className="lg:hidden relative h-40 sm:h-48 overflow-hidden bg-slate-900">
          {!imgFailed ? (
            <img
              src={HERO_IMAGE}
              alt="Minimalist studio workspace"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-slate-800 via-slate-900 to-teal-950" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/25" />
          <div className="absolute inset-0 p-5 sm:p-6 flex flex-col justify-between">
            <BrandMark light />
            <p className="font-display text-lg font-semibold text-white leading-snug max-w-sm">
              Sign in to your verified workspace
            </p>
          </div>
        </div>

        <div className="flex-1 flex items-center justify-center p-5 sm:p-10">
          <div className="w-full max-w-[460px] bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
            <div className="mb-6">
              <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
                Sign in to Workledger
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                Select your portal below before authenticating with Google or email.
              </p>
            </div>

            {/* Interactive Role Segmented Switcher */}
            <div className="mb-5">
              <div
                role="tablist"
                aria-label="Workspace portal"
                className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedPortal === 'worker'}
                  onClick={() => {
                    setSelectedPortal('worker');
                    clearAuthError();
                  }}
                  className={`h-11 px-3 rounded-lg inline-flex items-center justify-center gap-2 text-xs font-semibold transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                    selectedPortal === 'worker'
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Briefcase className="w-4 h-4 shrink-0" />
                  <span>Worker / Freelancer</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedPortal === 'admin'}
                  onClick={() => {
                    setSelectedPortal('admin');
                    setMode('signin');
                    clearAuthError();
                  }}
                  className={`h-11 px-3 rounded-lg inline-flex items-center justify-center gap-2 text-xs font-semibold transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 ${
                    selectedPortal === 'admin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Job Assigner / Admin</span>
                </button>
              </div>
              <p className="mt-2.5 text-xs text-slate-600 leading-relaxed">
                {portalInfo.description}
              </p>
            </div>

            {/* Primary Google Sign-In CTA */}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleGooglePortal()}
              className={`w-full h-11 px-4 rounded-xl inline-flex items-center justify-center gap-2.5 text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                selectedPortal === 'admin'
                  ? 'bg-slate-900 hover:bg-slate-800 text-white focus-visible:outline-slate-900'
                  : 'bg-teal-700 hover:bg-teal-800 text-white focus-visible:outline-teal-700'
              }`}
            >
              <span className="w-6 h-6 rounded-md bg-white flex items-center justify-center shrink-0">
                <GoogleGlyph />
              </span>
              <span className="truncate">{portalInfo.googleCta}</span>
            </button>

            {authError && (
              <div
                role="alert"
                className="mt-4 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 leading-snug"
              >
                {authError}
              </div>
            )}

            {/* Hairline Divider */}
            <div className="my-6 flex items-center gap-3 text-xs text-slate-400">
              <div className="flex-1 h-px bg-slate-200" />
              <span>or continue with email</span>
              <div className="flex-1 h-px bg-slate-200" />
            </div>

            {/* Sign In / Register Worker Toggle */}
            {selectedPortal === 'worker' && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-4">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    clearAuthError();
                  }}
                  className={`h-9 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'signin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    clearAuthError();
                  }}
                  className={`h-9 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'signup'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Register Worker
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'signup' && selectedPortal === 'worker' && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full h-11 pl-10 pr-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="w-full h-11 pl-10 pr-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full h-11 pl-10 pr-10 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 px-4 mt-1 flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-900 border border-slate-300 text-sm font-semibold rounded-xl transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <span>
                  {submitting
                    ? 'Authenticating...'
                    : mode === 'signup' && selectedPortal === 'worker'
                      ? 'Create Worker Account'
                      : `Sign in with Email (${portalInfo.shortLabel})`}
                </span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </form>

            <div className="mt-6 pt-4 border-t border-slate-100 flex items-start gap-2 text-xs text-slate-500">
              <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
              <span>
                Firebase Security Rules verify every account role before opening a panel. Worker
                accounts cannot enter the Admin Panel.
              </span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
