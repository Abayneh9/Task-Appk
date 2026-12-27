import { useEffect, useRef, useState, type FormEvent } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import {
  AlertCircle,
  BellRing,
  Building2,
  Camera,
  CheckCircle2,
  Clock,
  Wallet,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { useAuth } from '../contexts/AuthContext';
import { db, formatReadableFirestoreError, storage } from '../lib/firebase';
import { dispatchNotificationEvent } from '../lib/notifications';
import {
  mergePaymentSettings,
  PAYMENT_PROVIDERS,
  resolveEffectiveGateway,
  WALLET_LIMITS,
} from '../lib/paymentSettings';
import { PAYMENT_PROVIDER_LABEL, PAYMENT_PROVIDER_SHORT, sanitizeFileName } from '../lib/utils';
import type {
  Currency,
  PaymentGatewaySettings,
  PaymentProvider,
  PaymentProvidersConfig,
} from '../types';

interface SettingsViewProps {
  onEnablePush?: () => Promise<void>;
  pushStatus?: string | null;
  paymentSettings?: PaymentGatewaySettings | null;
  onOpenWallet?: () => void;
}

export function SettingsView({
  onEnablePush,
  pushStatus,
  paymentSettings,
  onOpenWallet,
}: SettingsViewProps) {
  const { user, profile, isAdmin, refreshProfile, getIdToken } = useAuth();
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [specialty, setSpecialty] = useState(profile?.specialty || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [hourlyRate, setHourlyRate] = useState(String(profile?.hourlyRate || 0));
  const [currency, setCurrency] = useState<Currency>(profile?.currency || 'USD');
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || '');
  const [saving, setSaving] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Worker / User Personal Withdrawal Bank & Wallet Details
  const [payoutCbeAccount, setPayoutCbeAccount] = useState(profile?.payoutCbeAccount || '');
  const [payoutCbeHolderName, setPayoutCbeHolderName] = useState(
    profile?.payoutCbeHolderName || '',
  );
  const [payoutTelebirrPhone, setPayoutTelebirrPhone] = useState(
    profile?.payoutTelebirrPhone || '',
  );
  const [payoutPaypalEmail, setPayoutPaypalEmail] = useState(profile?.payoutPaypalEmail || '');
  const [payoutBinanceId, setPayoutBinanceId] = useState(profile?.payoutBinanceId || '');
  const [savingPayout, setSavingPayout] = useState(false);
  const [payoutMessage, setPayoutMessage] = useState<string | null>(null);
  const [payoutError, setPayoutError] = useState<string | null>(null);

  // Workspace Gateway Availability & Admin Activation Form
  const [providers, setProviders] = useState<PaymentProvidersConfig | null>(null);
  const [gwForm, setGwForm] = useState(() => mergePaymentSettings(paymentSettings));
  const [savingGateways, setSavingGateways] = useState(false);
  const [gwMessage, setGwMessage] = useState<string | null>(null);
  const [gwError, setGwError] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName || '');
    setSpecialty(profile.specialty || '');
    setBio(profile.bio || '');
    setHourlyRate(String(profile.hourlyRate || 0));
    setCurrency(profile.currency || 'USD');
    setPhotoURL(profile.photoURL || '');
    setPayoutCbeAccount(profile.payoutCbeAccount || '');
    setPayoutCbeHolderName(profile.payoutCbeHolderName || '');
    setPayoutTelebirrPhone(profile.payoutTelebirrPhone || '');
    setPayoutPaypalEmail(profile.payoutPaypalEmail || '');
    setPayoutBinanceId(profile.payoutBinanceId || '');
  }, [profile]);

  useEffect(() => {
    setGwForm(mergePaymentSettings(paymentSettings));
  }, [paymentSettings]);

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const token = await getIdToken();
      if (!token) return;
      try {
        const res = await fetch('/api/payments/config', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json()) as { providers?: PaymentProvidersConfig };
        if (data.providers) setProviders(data.providers);
      } catch {
        // ignore quietly
      }
    })();
  }, [user?.uid, getIdToken]);

  const handleAvatarUpload = (file: File) => {
    if (!user) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select an image file for your avatar.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Avatar image must be under 5 MB.');
      return;
    }
    setErrorMsg(null);
    const storageRef = ref(storage, `avatars/${user.uid}/${Date.now()}_${sanitizeFileName(file.name)}`);
    const task = uploadBytesResumable(storageRef, file, { contentType: file.type });
    setUploadPct(0);
    task.on(
      'state_changed',
      (snap) => setUploadPct(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
      (err) => {
        setUploadPct(null);
        setErrorMsg(`Avatar upload failed: ${err.message}`);
      },
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          setPhotoURL(url);
          await updateDoc(doc(db, 'users', user.uid), {
            photoURL: url,
            updatedAt: serverTimestamp(),
          });
          await updateDoc(doc(db, 'directory', user.uid), {
            photoURL: url,
            updatedAt: serverTimestamp(),
          });
          await refreshProfile();
          setMessage('Profile photo updated.');
        } catch (err) {
          setErrorMsg(formatReadableFirestoreError(err));
        } finally {
          setUploadPct(null);
        }
      },
    );
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || saving) return;
    setSaving(true);
    setErrorMsg(null);
    setMessage(null);
    const parsedRate = Number(hourlyRate);
    if (!Number.isFinite(parsedRate) || parsedRate < 0) {
      setErrorMsg('Hourly rate must be a non-negative number.');
      setSaving(false);
      return;
    }
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: displayName.trim().slice(0, 120),
        specialty: specialty.trim().slice(0, 120),
        bio: bio.trim().slice(0, 1000),
        hourlyRate: parsedRate,
        currency,
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'directory', user.uid), {
        displayName: displayName.trim().slice(0, 120),
        specialty: specialty.trim().slice(0, 120),
        updatedAt: serverTimestamp(),
      });
      await refreshProfile();
      setMessage('Profile changes saved to Firestore.');
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSavePayoutDetails = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || savingPayout) return;
    setSavingPayout(true);
    setPayoutError(null);
    setPayoutMessage(null);

    try {
      await updateDoc(doc(db, 'users', user.uid), {
        payoutCbeAccount: payoutCbeAccount.trim().slice(0, 60),
        payoutCbeHolderName: payoutCbeHolderName.trim().slice(0, 120),
        payoutTelebirrPhone: payoutTelebirrPhone.trim().slice(0, 60),
        payoutPaypalEmail: payoutPaypalEmail.trim().slice(0, 200),
        payoutBinanceId: payoutBinanceId.trim().slice(0, 200),
        updatedAt: serverTimestamp(),
      });
      await refreshProfile();
      setPayoutMessage(
        'Your bank and wallet withdrawal details are saved and will auto-fill in My Wallet.',
      );
    } catch (err) {
      setPayoutError(formatReadableFirestoreError(err));
    } finally {
      setSavingPayout(false);
    }
  };

  const handleSaveWorkspaceGateways = async (
    e?: FormEvent,
    overrideSettings?: ReturnType<typeof mergePaymentSettings>,
  ) => {
    e?.preventDefault();
    if (!isAdmin || !user || savingGateways) return;
    setSavingGateways(true);
    setGwError(null);
    setGwMessage(null);

    const payload = overrideSettings || gwForm;

    try {
      await setDoc(doc(db, 'workspaceSettings', 'payments'), {
        paypalEnabled: Boolean(payload.paypalEnabled),
        paypalEmail: payload.paypalEmail.trim().slice(0, 200),
        binanceEnabled: Boolean(payload.binanceEnabled),
        binancePhone: payload.binancePhone.trim().slice(0, 60),
        binanceAddress: payload.binanceAddress.trim().slice(0, 200),
        telebirrEnabled: Boolean(payload.telebirrEnabled),
        telebirrPhone: payload.telebirrPhone.trim().slice(0, 60),
        telebirrAltPhone: payload.telebirrAltPhone.trim().slice(0, 60),
        cbeEnabled: Boolean(payload.cbeEnabled),
        cbeAccountNumber: payload.cbeAccountNumber.trim().slice(0, 60),
        cbeAccountName: payload.cbeAccountName.trim().slice(0, 120),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setGwMessage(
        'Payment and bank gateway settings saved. Active methods now appear across worker wallets and withdrawals.',
      );
    } catch (err) {
      setGwError(formatReadableFirestoreError(err));
    } finally {
      setSavingGateways(false);
    }
  };

  const disabledGateways = PAYMENT_PROVIDERS.filter(
    (key) => !resolveEffectiveGateway(key, paymentSettings, providers).enabled,
  );

  return (
    <div className="max-w-3xl space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="font-display text-base font-semibold text-slate-900">Account Profile</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {profile?.email} · {isAdmin ? 'Administrator' : 'Freelancer'}
        </p>

        <div className="mt-5 flex items-center gap-4 pb-6 border-b border-slate-100">
          <Avatar name={displayName || profile?.displayName || 'Member'} photoURL={photoURL} size="xl" />
          <div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleAvatarUpload(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <Camera className="w-3.5 h-3.5" />
              {uploadPct !== null ? `Uploading ${uploadPct}%` : 'Upload Photo'}
            </button>
            <p className="text-[11px] text-slate-500 mt-1">PNG, JPG, or WebP up to 5 MB.</p>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {errorMsg}
          </div>
        )}
        {message && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {message}
          </div>
        )}

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
              <input
                type="text"
                required
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Specialty</label>
              <input
                type="text"
                maxLength={120}
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                placeholder="e.g., Full-Stack Developer"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Hourly Rate</label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={hourlyRate}
                onChange={(e) => setHourlyRate(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as Currency)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              >
                <option value="USD">USD</option>
                <option value="ETB">ETB</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Bio</label>
            <textarea
              rows={3}
              maxLength={1000}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Skills, timezone, and availability..."
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 resize-none"
            />
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>
      </section>

      {/* Worker / Member Withdrawal Bank & Wallet Details */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-teal-700" />
              Withdrawal Bank &amp; Delivery Details
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Save your bank account and mobile wallet details here so they auto-fill when requesting
              withdrawals.
            </p>
          </div>
          {onOpenWallet && (
            <button
              type="button"
              onClick={onOpenWallet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg whitespace-nowrap self-start sm:self-auto"
            >
              <Wallet className="w-3.5 h-3.5" />
              Open Wallet
            </button>
          )}
        </div>

        {!isAdmin && disabledGateways.length > 0 && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              {disabledGateways.map((k) => PAYMENT_PROVIDER_SHORT[k]).join(', ')}{' '}
              {disabledGateways.length === 1 ? 'is' : 'are'} currently disabled. Ask an
              administrator to enable or activate your configured bank and wallet methods in Admin
              Settings so they appear properly for your withdrawals.
            </span>
          </div>
        )}

        {payoutError && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {payoutError}
          </div>
        )}
        {payoutMessage && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {payoutMessage}
          </div>
        )}

        <form onSubmit={handleSavePayoutDetails} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                CBE Bank Account Number (ETB)
              </label>
              <input
                type="text"
                maxLength={60}
                value={payoutCbeAccount}
                onChange={(e) => setPayoutCbeAccount(e.target.value)}
                placeholder="e.g., 1000XXXXXXXXX"
                className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                CBE Account Holder Full Name
              </label>
              <input
                type="text"
                maxLength={120}
                value={payoutCbeHolderName}
                onChange={(e) => setPayoutCbeHolderName(e.target.value)}
                placeholder="Account holder legal name"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Telebirr Wallet Phone (ETB)
              </label>
              <input
                type="text"
                maxLength={60}
                value={payoutTelebirrPhone}
                onChange={(e) => setPayoutTelebirrPhone(e.target.value)}
                placeholder="09XXXXXXXX"
                className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                PayPal Email (USD)
              </label>
              <input
                type="email"
                maxLength={200}
                value={payoutPaypalEmail}
                onChange={(e) => setPayoutPaypalEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Binance Pay ID / Address (USD)
              </label>
              <input
                type="text"
                maxLength={200}
                value={payoutBinanceId}
                onChange={(e) => setPayoutBinanceId(e.target.value)}
                placeholder="Pay ID, phone, or wallet"
                className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingPayout}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
            >
              {savingPayout ? 'Saving...' : 'Save Withdrawal Details'}
            </button>
          </div>
        </form>
      </section>

      {onEnablePush && (
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Push Notifications
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {pushStatus ||
                  'Receive real-time alerts for new tasks, chat messages, file uploads, and invoice updates.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void onEnablePush()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
              >
                <BellRing className="w-3.5 h-3.5" />
                Enable Push Alerts
              </button>
              {user && (
                <button
                  type="button"
                  onClick={() => {
                    void dispatchNotificationEvent({
                      recipientId: user.uid,
                      senderName: profile?.displayName || 'Workledger',
                      type: 'task_updated',
                      title: 'Workledger Test Alert',
                      body: 'Push and real-time mobile notifications are active on this device.',
                      targetView: 'settings',
                    });
                    setMessage('Test notification sent.');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                >
                  Send Test Alert
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Payment & Withdrawal Gateways (Worker Availability + Admin Activation Controls) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              {isAdmin
                ? 'Workspace Payment & Bank Activation'
                : 'Workspace Payment & Withdrawal Methods'}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {isAdmin
                ? 'Enable or disable gateways and update workspace bank/wallet details so they appear for worker deposits and withdrawals.'
                : 'Configured bank and wallet providers enabled by workspace administrators.'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
              Transfer limits: USD min deposit ${WALLET_LIMITS.deposit.USD.toFixed(2)} / withdrawal $
              {WALLET_LIMITS.withdrawal.USD} · ETB min deposit {WALLET_LIMITS.deposit.ETB} /
              withdrawal {WALLET_LIMITS.withdrawal.ETB}
            </p>
          </div>
          {isAdmin && disabledGateways.length > 0 && (
            <button
              type="button"
              disabled={savingGateways}
              onClick={() => {
                const allActive = {
                  ...gwForm,
                  paypalEnabled: true,
                  binanceEnabled: true,
                  telebirrEnabled: true,
                  cbeEnabled: true,
                };
                setGwForm(allActive);
                void handleSaveWorkspaceGateways(undefined, allActive);
              }}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap self-start sm:self-auto"
            >
              Enable All Gateways
            </button>
          )}
        </div>

        {gwError && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {gwError}
          </div>
        )}
        {gwMessage && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {gwMessage}
          </div>
        )}

        {isAdmin ? (
          <form onSubmit={(e) => void handleSaveWorkspaceGateways(e)} className="mt-5 space-y-4">
            {/* PayPal */}
            <div className="p-4 rounded-lg border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {PAYMENT_PROVIDER_LABEL.paypal} (USD)
                  </div>
                  <div className="text-xs text-slate-500">
                    Workspace PayPal receiving &amp; withdrawal rail
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gwForm.paypalEnabled}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, paypalEnabled: e.target.checked }))
                    }
                    className="w-4 h-4 accent-teal-700 rounded"
                  />
                  {gwForm.paypalEnabled ? 'Active' : 'Disabled'}
                </label>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  PayPal Receiving Email
                </label>
                <input
                  type="email"
                  maxLength={200}
                  value={gwForm.paypalEmail}
                  onChange={(e) => setGwForm((prev) => ({ ...prev, paypalEmail: e.target.value }))}
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>

            {/* Binance Pay */}
            <div className="p-4 rounded-lg border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {PAYMENT_PROVIDER_LABEL.binance} (USD)
                  </div>
                  <div className="text-xs text-slate-500">
                    Binance phone &amp; Binance ID deposit/withdrawal rail
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gwForm.binanceEnabled}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, binanceEnabled: e.target.checked }))
                    }
                    className="w-4 h-4 accent-teal-700 rounded"
                  />
                  {gwForm.binanceEnabled ? 'Active' : 'Disabled'}
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Binance Phone / Pay
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={gwForm.binancePhone}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, binancePhone: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Binance ID / Deposit Email
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={gwForm.binanceAddress}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, binanceAddress: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>
            </div>

            {/* Telebirr */}
            <div className="p-4 rounded-lg border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {PAYMENT_PROVIDER_LABEL.telebirr} (ETB)
                  </div>
                  <div className="text-xs text-slate-500">
                    Ethiopian mobile wallet for ETB transfers
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gwForm.telebirrEnabled}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, telebirrEnabled: e.target.checked }))
                    }
                    className="w-4 h-4 accent-teal-700 rounded"
                  />
                  {gwForm.telebirrEnabled ? 'Active' : 'Disabled'}
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Primary Telebirr Phone
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={gwForm.telebirrPhone}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, telebirrPhone: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Alternate Telebirr Phone
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={gwForm.telebirrAltPhone}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, telebirrAltPhone: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>
            </div>

            {/* CBE */}
            <div className="p-4 rounded-lg border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {PAYMENT_PROVIDER_LABEL.cbe} (ETB)
                  </div>
                  <div className="text-xs text-slate-500">
                    Commercial Bank of Ethiopia account for ETB payouts &amp; deposits
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gwForm.cbeEnabled}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, cbeEnabled: e.target.checked }))
                    }
                    className="w-4 h-4 accent-teal-700 rounded"
                  />
                  {gwForm.cbeEnabled ? 'Active' : 'Disabled'}
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    CBE Account Number
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={gwForm.cbeAccountNumber}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, cbeAccountNumber: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    CBE Account Holder Name
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={gwForm.cbeAccountName}
                    onChange={(e) =>
                      setGwForm((prev) => ({ ...prev, cbeAccountName: e.target.value }))
                    }
                    className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={savingGateways}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
              >
                {savingGateways ? 'Saving Gateways...' : 'Save & Activate Gateways'}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {PAYMENT_PROVIDERS.map((key: PaymentProvider) => {
              const resolved = resolveEffectiveGateway(key, paymentSettings, providers);
              const details = resolved.depositDetails;
              return (
                <div
                  key={key}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-sm font-medium text-slate-900">
                      {PAYMENT_PROVIDER_LABEL[key]} ({resolved.currencies.join(', ')})
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 font-mono">
                      {details.primaryLabel}: {details.primaryValue}
                      {details.secondaryValue ? ` · ${details.secondaryValue}` : ''}
                      {details.holderName ? ` · ${details.holderName}` : ''}
                    </div>
                    {!resolved.enabled && (
                      <div className="text-xs text-amber-800 mt-1">
                        Disabled — Ask an administrator to enable or activate this method in Admin
                        Settings so it appears for your withdrawals.
                      </div>
                    )}
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${
                      resolved.enabled ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {resolved.enabled ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    {resolved.enabled ? 'Active for Withdrawals' : 'Admin Activation Required'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
