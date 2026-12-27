import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { db, formatReadableFirestoreError, storage } from '../lib/firebase';
import { dispatchNotificationEvent } from '../lib/notifications';
import {
  getMinimumWalletAmount,
  getWorkerPayoutDestination,
  PAYMENT_PROVIDERS,
  resolveEffectiveGateway,
  validateWalletAmountLimit,
  WALLET_LIMITS,
} from '../lib/paymentSettings';
import {
  formatCurrency,
  formatFileSize,
  formatRelativeTime,
  generateInvoiceNumber,
  isSafeHttpUrl,
  PAYMENT_PROVIDER_LABEL,
  PAYMENT_PROVIDER_SHORT,
  PAYMENT_STATUS_COLOR,
  PAYMENT_STATUS_LABEL,
  sanitizeFileName,
} from '../lib/utils';
import type {
  Currency,
  DirectoryEntry,
  PaymentGatewaySettings,
  PaymentProvider,
  PaymentProvidersConfig,
  PaymentRecord,
  PaymentStatus,
  TaskItem,
  WalletTransaction,
  WalletTransactionType,
} from '../types';

interface PaymentsViewProps {
  payments: PaymentRecord[];
  walletTransactions: WalletTransaction[];
  tasks: TaskItem[];
  directory: DirectoryEntry[];
  loading: boolean;
  paymentSettings?: PaymentGatewaySettings | null;
  onOpenSettings?: () => void;
}

const PROVIDERS = PAYMENT_PROVIDERS;
const ACTIVE_DEFAULT_GATEWAY: PaymentProvider = 'paypal';
const MAX_PROOF_BYTES = 10 * 1024 * 1024; // 10 MB

const WALLET_TX_LABEL: Record<WalletTransactionType, string> = {
  receive: 'Receive',
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
};

function makeWalletRef(type: WalletTransactionType): string {
  const prefix = type === 'deposit' ? 'DEP' : type === 'withdrawal' ? 'WDR' : 'RCV';
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${new Date().getFullYear()}-${suffix}`;
}

function validateProofImageFile(file: File): string | null {
  const isImg =
    (file.type && file.type.startsWith('image/')) ||
    /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
  if (!isImg) {
    return 'Please select an image screenshot (PNG, JPG, WebP, or GIF).';
  }
  if (file.size <= 0 || file.size > MAX_PROOF_BYTES) {
    return `Screenshot must be under 10 MB (selected file is ${formatFileSize(file.size)}).`;
  }
  return null;
}

function uploadWalletProofImage(
  uid: string,
  txId: string,
  file: File,
  onProgress?: (pct: number) => void,
): Promise<{ url: string; fileName: string }> {
  const safeName = sanitizeFileName(file.name);
  const path = `wallet/${uid}/${txId}_${Date.now()}_${safeName}`;
  const storageRef = ref(storage, path);
  const task = uploadBytesResumable(storageRef, file, {
    contentType: file.type || 'image/png',
  });

  return new Promise((resolve, reject) => {
    task.on(
      'state_changed',
      (snap) => {
        if (snap.totalBytes > 0) {
          onProgress?.(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
        }
      },
      (err) => reject(err),
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve({ url: url.slice(0, 2000), fileName: file.name.slice(0, 240) });
        } catch (err) {
          reject(err);
        }
      },
    );
  });
}

export function PaymentsView({
  payments,
  walletTransactions,
  tasks,
  directory,
  loading,
  paymentSettings,
  onOpenSettings,
}: PaymentsViewProps) {
  const { user, profile, isAdmin, getIdToken } = useAuth();
  const [gatewayConfig, setGatewayConfig] = useState<PaymentProvidersConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'wallet' | 'invoices'>('wallet');
  const [filterStatus, setFilterStatus] = useState<'all' | PaymentStatus>('all');
  const [walletFilter, setWalletFilter] = useState<'all' | 'needs_review' | WalletTransactionType>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Worker Wallet Modal ('receive' | 'deposit' | 'withdrawal' | null)
  const [walletModal, setWalletModal] = useState<WalletTransactionType | null>(null);
  const [walletProvider, setWalletProvider] = useState<PaymentProvider>(ACTIVE_DEFAULT_GATEWAY);
  const [walletAmount, setWalletAmount] = useState('');
  const [walletCurrency, setWalletCurrency] = useState<Currency>('USD');
  const [walletDestination, setWalletDestination] = useState('');
  const [walletExternalRef, setWalletExternalRef] = useState('');
  const [walletNotes, setWalletNotes] = useState('');
  const [walletProofFile, setWalletProofFile] = useState<File | null>(null);
  const [walletProofPreview, setWalletProofPreview] = useState<string | null>(null);
  const [walletUploadPct, setWalletUploadPct] = useState<number | null>(null);
  const [walletSaving, setWalletSaving] = useState(false);
  const modalProofInputRef = useRef<HTMLInputElement>(null);

  // Admin Direct Credit / Payout to Worker Modal
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payoutWorkerId, setPayoutWorkerId] = useState('');
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutCurrency, setPayoutCurrency] = useState<Currency>('USD');
  const [payoutProvider, setPayoutProvider] = useState<PaymentProvider>('paypal');
  const [payoutNotes, setPayoutNotes] = useState('');

  // Create invoice modal
  const [createOpen, setCreateOpen] = useState(false);
  const [taskId, setTaskId] = useState('');
  const [payerId, setPayerId] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [provider, setProvider] = useState<PaymentProvider>('paypal');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Checkout / Instructions drawer state
  const [checkoutItem, setCheckoutItem] = useState<PaymentRecord | null>(null);
  const [selectedGateway, setSelectedGateway] = useState<PaymentProvider>('paypal');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [checkoutInstructions, setCheckoutInstructions] = useState<string | null>(null);

  // Wallet Transaction Review & Proof Upload Modal
  const [activeTxId, setActiveTxId] = useState<string | null>(null);
  const [fallbackTx, setFallbackTx] = useState<WalletTransaction | null>(null);
  const [adminReviewNote, setAdminReviewNote] = useState('');
  const [reviewSaving, setReviewSaving] = useState(false);
  const [detailUploadPct, setDetailUploadPct] = useState<number | null>(null);
  const [detailExternalRef, setDetailExternalRef] = useState('');
  const [proofImgFailed, setProofImgFailed] = useState(false);
  const detailProofInputRef = useRef<HTMLInputElement>(null);

  const fetchGatewayStatus = useCallback(async () => {
    const token = await getIdToken();
    if (!token) return;
    try {
      const res = await fetch('/api/payments/config', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setConfigError('Unable to check payment gateway environment status.');
        return;
      }
      const data = (await res.json()) as { ok?: boolean; providers?: PaymentProvidersConfig };
      if (data.providers) {
        setGatewayConfig(data.providers);
        setConfigError(null);
      }
    } catch {
      setConfigError('Could not reach payment configuration server.');
    }
  }, [getIdToken]);

  useEffect(() => {
    void fetchGatewayStatus();
  }, [fetchGatewayStatus]);

  // Wallet balance computation strictly from Firestore walletTransactions
  const walletStats = useMemo(() => {
    const scoped = isAdmin
      ? walletTransactions
      : walletTransactions.filter((t) => t.uid === user?.uid);

    const calc = (curr: Currency) => {
      let available = 0;
      let pendingInflow = 0;
      let withdrawn = 0;
      let pendingOut = 0;

      for (const tx of scoped) {
        if (tx.currency !== curr) continue;
        if (tx.type === 'deposit' || tx.type === 'receive') {
          if (tx.status === 'completed') available += tx.amount;
          else if (tx.status === 'pending' || tx.status === 'processing') pendingInflow += tx.amount;
        } else if (tx.type === 'withdrawal') {
          if (tx.status === 'completed') {
            available -= tx.amount;
            withdrawn += tx.amount;
          } else if (tx.status === 'pending' || tx.status === 'processing') {
            available -= tx.amount;
            pendingOut += tx.amount;
          }
        }
      }

      return {
        available: Math.max(0, available),
        pendingInflow,
        withdrawn,
        pendingOut,
      };
    };

    return {
      USD: calc('USD'),
      ETB: calc('ETB'),
      pendingRequests: scoped.filter((t) => t.status === 'pending' || t.status === 'processing').length,
    };
  }, [walletTransactions, isAdmin, user?.uid]);

  const activeTx = useMemo(() => {
    if (!activeTxId) return null;
    return (
      walletTransactions.find((t) => t.id === activeTxId) ||
      (fallbackTx?.id === activeTxId ? fallbackTx : null)
    );
  }, [activeTxId, walletTransactions, fallbackTx]);

  useEffect(() => {
    return () => {
      if (walletProofPreview) URL.revokeObjectURL(walletProofPreview);
    };
  }, [walletProofPreview]);

  const pendingApprovals = useMemo(
    () => walletTransactions.filter((t) => t.status === 'pending' || t.status === 'processing'),
    [walletTransactions],
  );

  const filteredPayments =
    filterStatus === 'all' ? payments : payments.filter((p) => p.status === filterStatus);

  const filteredWalletTx = useMemo(() => {
    if (walletFilter === 'all') return walletTransactions;
    if (walletFilter === 'needs_review') {
      return walletTransactions.filter((t) => t.status === 'pending' || t.status === 'processing');
    }
    return walletTransactions.filter((t) => t.type === walletFilter);
  }, [walletTransactions, walletFilter]);

  const handleCopy = (label: string, value: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value);
    setCopiedId(label);
    window.setTimeout(() => setCopiedId((cur) => (cur === label ? null : cur)), 1800);
  };

  const clearModalProof = () => {
    if (walletProofPreview) URL.revokeObjectURL(walletProofPreview);
    setWalletProofFile(null);
    setWalletProofPreview(null);
    setWalletUploadPct(null);
    if (modalProofInputRef.current) modalProofInputRef.current.value = '';
  };

  const openTxModal = (tx: WalletTransaction) => {
    setFallbackTx(tx);
    setActiveTxId(tx.id);
    setAdminReviewNote(tx.adminNote || '');
    setDetailExternalRef(tx.externalRef || '');
    setDetailUploadPct(null);
    setProofImgFailed(false);
  };

  const closeTxModal = () => {
    setActiveTxId(null);
    setFallbackTx(null);
    setAdminReviewNote('');
    setDetailUploadPct(null);
    setProofImgFailed(false);
  };

  const openWalletModal = (type: WalletTransactionType) => {
    setErrorMsg(null);
    clearModalProof();
    const firstActive =
      PROVIDERS.find((gw) => resolveEffectiveGateway(gw, paymentSettings, gatewayConfig).enabled) ||
      ACTIVE_DEFAULT_GATEWAY;
    setWalletModal(type);
    setWalletProvider(firstActive);
    setWalletAmount('');
    setWalletCurrency(firstActive === 'cbe' || firstActive === 'telebirr' ? 'ETB' : 'USD');
    if (type === 'withdrawal') {
      const saved = getWorkerPayoutDestination(firstActive, profile);
      setWalletDestination(saved.destination);
    } else if (type === 'receive') {
      setWalletDestination(profile?.email || '');
    } else {
      setWalletDestination('');
    }
    setWalletExternalRef('');
    setWalletNotes('');
  };

  const handleModalProofSelect = (file: File | undefined) => {
    if (!file) return;
    const validationError = validateProofImageFile(file);
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }
    setErrorMsg(null);
    if (walletProofPreview) URL.revokeObjectURL(walletProofPreview);
    setWalletProofFile(file);
    setWalletProofPreview(URL.createObjectURL(file));
  };

  const handleWalletSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletModal || !user || !profile || walletSaving) return;

    const parsedAmount = Number(walletAmount);
    const limitError = validateWalletAmountLimit(walletModal, walletCurrency, parsedAmount);
    if (limitError) {
      setErrorMsg(limitError);
      return;
    }

    const gwInfo = resolveEffectiveGateway(walletProvider, paymentSettings, gatewayConfig);
    if (!gwInfo.enabled) {
      setErrorMsg(
        `${PAYMENT_PROVIDER_LABEL[walletProvider]} is disabled. Ask an administrator to enable or activate it in Admin Settings.`,
      );
      return;
    }

    if (walletModal === 'withdrawal') {
      const available = walletStats[walletCurrency].available;
      if (parsedAmount > available) {
        setErrorMsg(
          `Insufficient ${walletCurrency} wallet balance (${formatCurrency(available, walletCurrency)} available).`,
        );
        return;
      }
      if (!walletDestination.trim()) {
        setErrorMsg('Please enter your payout account, email, or wallet address.');
        return;
      }
    }

    setWalletSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);

    const txRef = doc(collection(db, 'walletTransactions'));
    const referenceNumber = makeWalletRef(walletModal);
    const defaultDest =
      walletModal === 'deposit'
        ? walletDestination.trim() || `${PAYMENT_PROVIDER_SHORT[walletProvider]} Wallet Top-Up`
        : walletModal === 'receive'
          ? walletDestination.trim() || profile.email || user.uid
          : walletDestination.trim();

    try {
      let externalRef = walletExternalRef.trim().slice(0, 200);
      let checkoutUrl = '';
      let generatedInstructions = walletNotes.trim();
      let initialStatus: PaymentStatus = 'pending';

      if (walletModal === 'deposit' || walletModal === 'receive') {
        const token = await getIdToken();
        if (token) {
          const res = await fetch('/api/payments/create', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              paymentId: txRef.id,
              invoiceNumber: referenceNumber,
              taskTitle:
                walletModal === 'deposit'
                  ? `Wallet Deposit (${profile.displayName})`
                  : `Wallet Receive (${profile.displayName})`,
              provider: walletProvider,
              amount: parsedAmount,
              currency: walletCurrency,
              transactionType: walletModal,
            }),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            configured?: boolean;
            externalRef?: string;
            checkoutUrl?: string;
            instructions?: string;
            error?: string;
          };
          if (!res.ok || !data.ok) {
            if (data.configured === false) {
              setErrorMsg(`${PAYMENT_PROVIDER_LABEL[walletProvider]} is coming soon.`);
              setWalletSaving(false);
              return;
            }
            throw new Error(data.error || 'Failed to create gateway transfer reference.');
          }
          if (!externalRef && data.externalRef) {
            externalRef = data.externalRef.slice(0, 200);
          }
          checkoutUrl =
            data.checkoutUrl && isSafeHttpUrl(data.checkoutUrl)
              ? data.checkoutUrl.slice(0, 2000)
              : '';
          generatedInstructions = [walletNotes.trim(), data.instructions || '']
            .filter(Boolean)
            .join(' — ')
            .slice(0, 1000);
          initialStatus = 'processing';
        }
      }

      let uploadedProof: { url: string; fileName: string } | null = null;
      if (walletProofFile) {
        setWalletUploadPct(0);
        uploadedProof = await uploadWalletProofImage(
          user.uid,
          txRef.id,
          walletProofFile,
          (pct) => setWalletUploadPct(pct),
        );
      }

      const newTxPayload: Record<string, unknown> = {
        referenceNumber,
        uid: user.uid,
        userName: profile.displayName.slice(0, 120),
        type: walletModal,
        amount: parsedAmount,
        currency: walletCurrency,
        provider: walletProvider,
        status: initialStatus,
        destination: defaultDest.slice(0, 240),
        externalRef,
        checkoutUrl,
        notes: generatedInstructions.slice(0, 1000),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (uploadedProof) {
        newTxPayload.proofImageUrl = uploadedProof.url;
        newTxPayload.proofFileName = uploadedProof.fileName;
        newTxPayload.proofUploadedAt = serverTimestamp();
      }

      await setDoc(txRef, newTxPayload);

      // Notify workspace admins of the new deposit, withdrawal, or receive request
      const admins = directory.filter((m) => m.role === 'admin' && m.uid !== user.uid);
      for (const adm of admins.slice(0, 5)) {
        void dispatchNotificationEvent({
          recipientId: adm.uid,
          senderName: profile.displayName,
          type: 'payment_update',
          title: uploadedProof
            ? `Wallet ${WALLET_TX_LABEL[walletModal]} + Screenshot`
            : `Wallet ${WALLET_TX_LABEL[walletModal]} Request`,
          body: `${profile.displayName} submitted ${formatCurrency(parsedAmount, walletCurrency)} via ${PAYMENT_PROVIDER_SHORT[walletProvider]}${uploadedProof ? ' with payment screenshot for review' : ''}.`,
          targetView: 'payments',
          entityId: txRef.id,
        });
      }

      clearModalProof();
      setWalletModal(null);
      openTxModal({
        id: txRef.id,
        referenceNumber,
        uid: user.uid,
        userName: profile.displayName,
        type: walletModal,
        amount: parsedAmount,
        currency: walletCurrency,
        provider: walletProvider,
        status: initialStatus,
        destination: defaultDest,
        externalRef,
        checkoutUrl,
        notes: generatedInstructions,
        proofImageUrl: uploadedProof?.url,
        proofFileName: uploadedProof?.fileName,
        createdBy: user.uid,
      });
      setStatusMsg(
        uploadedProof
          ? `${WALLET_TX_LABEL[walletModal]} ${referenceNumber} submitted with payment screenshot for admin approval.`
          : walletModal === 'withdrawal'
            ? `Withdrawal request ${referenceNumber} submitted for admin review.`
            : `${WALLET_TX_LABEL[walletModal]} reference ${referenceNumber} created.`,
      );
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setWalletSaving(false);
      setWalletUploadPct(null);
    }
  };

  const handleAttachProofToExisting = async (tx: WalletTransaction, file: File) => {
    if (!user || !profile || tx.uid !== user.uid) return;
    if (tx.status !== 'pending' && tx.status !== 'processing') return;

    const validationError = validateProofImageFile(file);
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setErrorMsg(null);
    setStatusMsg(null);
    setDetailUploadPct(0);

    try {
      const uploaded = await uploadWalletProofImage(user.uid, tx.id, file, (pct) =>
        setDetailUploadPct(pct),
      );
      const nextStatus: PaymentStatus =
        tx.type !== 'withdrawal' && tx.status === 'pending' ? 'processing' : tx.status;

      await updateDoc(doc(db, 'walletTransactions', tx.id), {
        proofImageUrl: uploaded.url,
        proofFileName: uploaded.fileName,
        proofUploadedAt: serverTimestamp(),
        externalRef: detailExternalRef.trim().slice(0, 200),
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      setProofImgFailed(false);

      const admins = directory.filter((m) => m.role === 'admin' && m.uid !== user.uid);
      for (const adm of admins.slice(0, 5)) {
        void dispatchNotificationEvent({
          recipientId: adm.uid,
          senderName: profile.displayName,
          type: 'payment_update',
          title: 'Payment Screenshot Uploaded',
          body: `${profile.displayName} attached a payment screenshot for ${tx.referenceNumber} (${formatCurrency(tx.amount, tx.currency)}).`,
          targetView: 'payments',
          entityId: tx.id,
        });
      }

      setStatusMsg(`Payment screenshot uploaded for ${tx.referenceNumber}.`);
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setDetailUploadPct(null);
      if (detailProofInputRef.current) detailProofInputRef.current.value = '';
    }
  };

  const handleAdminDirectReceive = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !user || !profile || saving) return;

    const parsedAmount = Number(payoutAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg('Payout amount must be greater than zero.');
      return;
    }

    const recipient = directory.find((m) => m.uid === payoutWorkerId) || directory[0];
    if (!recipient) {
      setErrorMsg('Please select a worker to credit.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const referenceNumber = makeWalletRef('receive');
    const txRef = doc(collection(db, 'walletTransactions'));

    try {
      await setDoc(txRef, {
        referenceNumber,
        uid: recipient.uid,
        userName: recipient.displayName.slice(0, 120),
        type: 'receive',
        amount: parsedAmount,
        currency: payoutCurrency,
        provider: payoutProvider,
        status: 'completed',
        destination: `${recipient.displayName} Wallet`.slice(0, 240),
        externalRef: referenceNumber,
        checkoutUrl: '',
        notes: (payoutNotes.trim() || `Direct wallet payout by ${profile.displayName}`).slice(0, 1000),
        reviewedBy: user.uid,
        reviewedByName: profile.displayName.slice(0, 120),
        reviewedAt: serverTimestamp(),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (recipient.uid !== user.uid) {
        void dispatchNotificationEvent({
          recipientId: recipient.uid,
          senderName: profile.displayName,
          type: 'payment_update',
          title: 'Funds Received in Wallet',
          body: `${formatCurrency(parsedAmount, payoutCurrency)} credited to your wallet via ${PAYMENT_PROVIDER_SHORT[payoutProvider]}.`,
          targetView: 'payments',
          entityId: txRef.id,
        });
      }

      setPayoutOpen(false);
      setPayoutAmount('');
      setPayoutNotes('');
      setStatusMsg(
        `Credited ${formatCurrency(parsedAmount, payoutCurrency)} to ${recipient.displayName}'s wallet.`,
      );
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleWalletStatusUpdate = async (
    tx: WalletTransaction,
    nextStatus: PaymentStatus,
    note?: string,
  ) => {
    if (!user || !profile) return;
    if (!isAdmin && !(tx.uid === user.uid && nextStatus === 'cancelled')) return;
    setErrorMsg(null);
    setReviewSaving(true);
    try {
      const updatePayload: Record<string, unknown> = {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      };

      if (isAdmin) {
        updatePayload.reviewedBy = user.uid;
        updatePayload.reviewedByName = profile.displayName.slice(0, 120);
        updatePayload.reviewedAt = serverTimestamp();
        if (typeof note === 'string') {
          updatePayload.adminNote = note.trim().slice(0, 500);
        }
      }

      await updateDoc(doc(db, 'walletTransactions', tx.id), updatePayload);

      if (isAdmin && tx.uid !== user.uid) {
        const cleanNote = note?.trim();
        void dispatchNotificationEvent({
          recipientId: tx.uid,
          senderName: profile.displayName,
          type: 'payment_update',
          title:
            nextStatus === 'completed'
              ? `Wallet ${WALLET_TX_LABEL[tx.type]} Approved`
              : `Wallet ${WALLET_TX_LABEL[tx.type]} ${PAYMENT_STATUS_LABEL[nextStatus]}`,
          body: `${tx.referenceNumber} (${formatCurrency(tx.amount, tx.currency)}) was ${nextStatus === 'completed' ? 'approved' : PAYMENT_STATUS_LABEL[nextStatus].toLowerCase()}${cleanNote ? ` — ${cleanNote}` : '.'}`,
          targetView: 'payments',
          entityId: tx.id,
        });
      }

      setStatusMsg(
        nextStatus === 'completed'
          ? `Approved ${tx.referenceNumber} (${formatCurrency(tx.amount, tx.currency)}).`
          : `Updated ${tx.referenceNumber} to ${PAYMENT_STATUS_LABEL[nextStatus]}.`,
      );
      if (activeTxId === tx.id && (nextStatus === 'completed' || nextStatus === 'failed' || nextStatus === 'cancelled')) {
        closeTxModal();
      }
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setReviewSaving(false);
    }
  };

  const handleDeleteWalletTx = async (tx: WalletTransaction) => {
    if (!isAdmin || tx.status === 'completed') return;
    try {
      await deleteDoc(doc(db, 'walletTransactions', tx.id));
      if (activeTxId === tx.id) closeTxModal();
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    }
  };

  const handleCreateInvoice = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !user || !profile || saving) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg('Amount must be greater than zero.');
      setSaving(false);
      return;
    }

    const chosenTask = tasks.find((t) => t.id === taskId);
    const chosenPayer = directory.find((m) => m.uid === payerId) || directory[0];
    if (!chosenPayer) {
      setErrorMsg('Please select a payer from the workspace directory.');
      setSaving(false);
      return;
    }

    try {
      await addDoc(collection(db, 'payments'), {
        invoiceNumber: generateInvoiceNumber(),
        taskId: chosenTask?.id || '',
        taskTitle: (chosenTask?.title || 'Freelance Service Invoice').slice(0, 160),
        payerId: chosenPayer.uid,
        payerName: chosenPayer.displayName.slice(0, 120),
        amount: parsedAmount,
        currency,
        provider,
        status: 'pending',
        externalRef: '',
        checkoutUrl: '',
        notes: notes.trim().slice(0, 1000),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (chosenPayer.uid !== user.uid) {
        void dispatchNotificationEvent({
          recipientId: chosenPayer.uid,
          senderName: profile.displayName,
          type: 'payment_update',
          title: 'New Invoice Issued',
          body: `${formatCurrency(parsedAmount, currency)} invoice for ${chosenTask?.title || 'Freelance Service Invoice'}.`,
          targetView: 'payments',
        });
      }
      setCreateOpen(false);
      setTaskId('');
      setAmount('');
      setNotes('');
      setStatusMsg('Invoice created in Firestore.');
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleInitiateCheckout = async (payment: PaymentRecord, chosenProvider: PaymentProvider) => {
    const token = await getIdToken();
    if (!token) return;
    setProcessingId(payment.id);
    setErrorMsg(null);
    setStatusMsg(null);
    setCheckoutInstructions(null);

    try {
      const res = await fetch('/api/payments/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          paymentId: payment.id,
          invoiceNumber: payment.invoiceNumber,
          taskTitle: payment.taskTitle,
          provider: chosenProvider,
          amount: payment.amount,
          currency: payment.currency,
          transactionType: 'invoice',
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        configured?: boolean;
        externalRef?: string;
        checkoutUrl?: string;
        instructions?: string;
        missingEnvVars?: string[];
        error?: string;
      };

      if (!res.ok || !data.ok) {
        if (data.configured === false) {
          setErrorMsg(`${PAYMENT_PROVIDER_LABEL[chosenProvider]} is coming soon.`);
        } else {
          setErrorMsg(data.error || 'Payment initiation failed.');
        }
        return;
      }

      await updateDoc(doc(db, 'payments', payment.id), {
        provider: chosenProvider,
        status: 'processing',
        externalRef: (data.externalRef || '').slice(0, 200),
        checkoutUrl: data.checkoutUrl && isSafeHttpUrl(data.checkoutUrl) ? data.checkoutUrl : '',
        notes: (data.instructions || payment.notes || '').slice(0, 1000),
        updatedAt: serverTimestamp(),
      });

      if (payment.createdBy && payment.createdBy !== user?.uid && profile) {
        void dispatchNotificationEvent({
          recipientId: payment.createdBy,
          senderName: profile.displayName,
          type: 'payment_update',
          title: 'Payment Checkout Started',
          body: `${profile.displayName} initiated ${PAYMENT_PROVIDER_LABEL[chosenProvider]} checkout for ${payment.invoiceNumber}.`,
          targetView: 'payments',
          entityId: payment.id,
        });
      }

      setCheckoutInstructions(data.instructions || 'Payment session initiated.');
      setStatusMsg(`${PAYMENT_PROVIDER_LABEL[chosenProvider]} session created (${data.externalRef}).`);
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setProcessingId(null);
    }
  };

  const handleVerifyPayment = async (payment: PaymentRecord) => {
    if (!payment.externalRef) return;
    const token = await getIdToken();
    if (!token) return;
    setProcessingId(payment.id);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const res = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          provider: payment.provider,
          externalRef: payment.externalRef,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        verified?: boolean;
        gatewayStatus?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Verification failed.');
        return;
      }
      setStatusMsg(`Gateway status for ${payment.invoiceNumber}: ${data.gatewayStatus}.`);
      if (data.verified && isAdmin) {
        await updateDoc(doc(db, 'payments', payment.id), {
          status: 'completed',
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setProcessingId(null);
    }
  };

  const handleAdminStatus = async (payment: PaymentRecord, status: PaymentStatus) => {
    if (!isAdmin) return;
    setErrorMsg(null);
    try {
      await updateDoc(doc(db, 'payments', payment.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      if (payment.payerId !== user?.uid && profile) {
        void dispatchNotificationEvent({
          recipientId: payment.payerId,
          senderName: profile.displayName,
          type: 'payment_update',
          title: `Payment ${PAYMENT_STATUS_LABEL[status]}`,
          body: `${payment.invoiceNumber} (${formatCurrency(payment.amount, payment.currency)}) is now ${PAYMENT_STATUS_LABEL[status]}.`,
          targetView: 'payments',
          entityId: payment.id,
        });
      }
      setStatusMsg(`Marked ${payment.invoiceNumber} as ${PAYMENT_STATUS_LABEL[status]}.`);
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    }
  };

  const handleDeletePayment = async (payment: PaymentRecord) => {
    if (!isAdmin || payment.status === 'completed') return;
    try {
      await deleteDoc(doc(db, 'payments', payment.id));
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    }
  };

  const workerDirectory = directory.filter((m) => m.role === 'user');

  return (
    <div className="space-y-6">
      {/* Wallet Balance & Quick Actions Band */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <Wallet className="w-4 h-4 text-teal-700" />
              <span>{isAdmin ? 'Workspace Wallet & Payout Ledger' : 'Available Wallet Balance'}</span>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <div className="font-mono text-3xl font-semibold text-slate-900 tabular-nums">
                {formatCurrency(walletStats.USD.available, 'USD')}
              </div>
              {(walletStats.ETB.available > 0 || walletStats.ETB.pendingInflow > 0) && (
                <div className="font-mono text-lg font-semibold text-slate-700 tabular-nums">
                  {formatCurrency(walletStats.ETB.available, 'ETB')}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 tabular-nums">
              <span>
                Pending inflow:{' '}
                <strong className="font-mono font-medium text-slate-800">
                  {formatCurrency(walletStats.USD.pendingInflow, 'USD')}
                </strong>
                {walletStats.ETB.pendingInflow > 0
                  ? ` · ${formatCurrency(walletStats.ETB.pendingInflow, 'ETB')}`
                  : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Total withdrawn:{' '}
                <strong className="font-mono font-medium text-slate-800">
                  {formatCurrency(walletStats.USD.withdrawn, 'USD')}
                </strong>
                {walletStats.ETB.withdrawn > 0
                  ? ` · ${formatCurrency(walletStats.ETB.withdrawn, 'ETB')}`
                  : ''}
              </span>
            </div>

            <div className="text-[11px] text-slate-500 tabular-nums">
              Limits: USD min deposit ${WALLET_LIMITS.deposit.USD.toFixed(2)} / withdrawal $
              {WALLET_LIMITS.withdrawal.USD} · ETB min deposit {WALLET_LIMITS.deposit.ETB} /
              withdrawal {WALLET_LIMITS.withdrawal.ETB}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openWalletModal('receive')}
              className="h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <ArrowDownLeft className="w-4 h-4 shrink-0" />
              Receive
            </button>
            <button
              type="button"
              onClick={() => openWalletModal('deposit')}
              className="h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              Deposit
            </button>
            <button
              type="button"
              onClick={() => openWalletModal('withdrawal')}
              className="h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <ArrowUpRight className="w-4 h-4 shrink-0" />
              Withdraw
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setPayoutWorkerId(workerDirectory[0]?.uid || directory[0]?.uid || '');
                  setPayoutOpen(true);
                }}
                className="h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                Send Payout
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Live Gateway Status Row */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {PROVIDERS.map((key) => {
          const resolved = resolveEffectiveGateway(key, paymentSettings, gatewayConfig);
          const details = resolved.depositDetails;
          return (
            <div key={key} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  {PAYMENT_PROVIDER_SHORT[key]}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-xs font-medium ${
                    resolved.enabled ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {resolved.enabled ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <Clock className="w-3.5 h-3.5" />
                  )}
                  {resolved.enabled ? 'Active' : 'Disabled'}
                </span>
              </div>
              <div className="text-xs text-slate-500">
                {PAYMENT_PROVIDER_LABEL[key]} · {resolved.currencies.join(', ')}
              </div>
              {!resolved.enabled ? (
                <div className="pt-2 border-t border-slate-100 text-[11px] text-amber-800 space-y-1.5">
                  <div>
                    {isAdmin
                      ? 'Disabled in workspace settings.'
                      : 'Ask an administrator to enable in Admin Settings so it appears for withdrawals.'}
                  </div>
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-800"
                    >
                      <Settings className="w-3 h-3" />
                      {isAdmin ? 'Activate in Settings' : 'View in Settings'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="pt-2 border-t border-slate-100 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-700 truncate">
                      <span className="text-slate-500">{details.primaryLabel}:</span>{' '}
                      <span className="font-mono text-slate-900">{details.primaryValue}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(`card-${key}-1`, details.primaryValue)}
                      className="text-teal-700 hover:text-teal-800 shrink-0 inline-flex items-center gap-1 font-medium"
                    >
                      {copiedId === `card-${key}-1` ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copiedId === `card-${key}-1` ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  {details.secondaryValue && (
                    <div className="flex items-center justify-between gap-2 text-slate-600">
                      <span className="font-mono truncate">{details.secondaryValue}</span>
                      <button
                        type="button"
                        onClick={() => handleCopy(`card-${key}-2`, details.secondaryValue || '')}
                        className="text-teal-700 hover:text-teal-800 shrink-0 inline-flex items-center gap-1 font-medium"
                      >
                        {copiedId === `card-${key}-2` ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedId === `card-${key}-2` ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                  {details.holderName && (
                    <div className="text-slate-500 truncate">{details.holderName}</div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>

      {configError && (
        <div className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
          {configError}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="px-4 py-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800 flex items-center justify-between gap-4"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center justify-between gap-4">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Section Switcher + Actions Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveSection('wallet')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
              activeSection === 'wallet'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Wallet Activity ({walletTransactions.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('invoices')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
              activeSection === 'invoices'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Task Invoices ({payments.length})
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchGatewayStatus()}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Status
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setPayerId(directory[0]?.uid || '');
                setCreateOpen(true);
              }}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Invoice
            </button>
          )}
        </div>
      </div>

      {/* Wallet Activity Table */}
      {activeSection === 'wallet' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg w-fit overflow-x-auto">
              {(isAdmin
                ? (['all', 'needs_review', 'receive', 'deposit', 'withdrawal'] as const)
                : (['all', 'receive', 'deposit', 'withdrawal'] as const)
              ).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setWalletFilter(t)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    walletFilter === t
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t === 'all'
                    ? 'All Transfers'
                    : t === 'needs_review'
                      ? `Pending Review (${pendingApprovals.length})`
                      : WALLET_TX_LABEL[t]}
                </button>
              ))}
            </div>

            {isAdmin && pendingApprovals.length > 0 && (
              <div className="flex items-center gap-3 px-3.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <span className="font-medium tabular-nums">
                  {pendingApprovals.length} wallet{' '}
                  {pendingApprovals.length === 1 ? 'request' : 'requests'} awaiting approval
                </span>
                <button
                  type="button"
                  onClick={() => openTxModal(pendingApprovals[0])}
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                >
                  Review Next
                </button>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredWalletTx.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <p className="text-sm font-medium text-slate-900">
                  {walletFilter === 'needs_review'
                    ? 'No pending requests to review'
                    : 'No wallet activity yet'}
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  {walletFilter === 'needs_review'
                    ? 'All submitted deposits, receive requests, and withdrawals have been reviewed.'
                    : 'Use Receive, Deposit, or Withdraw above to add funds, upload a payment screenshot, or request a payout via PayPal, Binance, or CBE.'}
                </p>
                {walletFilter !== 'needs_review' && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => openWalletModal('receive')}
                      className="px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100"
                    >
                      Receive Funds
                    </button>
                    <button
                      type="button"
                      onClick={() => openWalletModal('deposit')}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      Deposit Funds
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-3 pl-5 pr-3">Reference</th>
                      <th className="py-3 px-3">Type</th>
                      {isAdmin && <th className="py-3 px-3">Member</th>}
                      <th className="py-3 px-3">Method &amp; Account</th>
                      <th className="py-3 px-3">Proof</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3 text-right">Amount</th>
                      <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredWalletTx.map((tx) => {
                      const isCredit = tx.type === 'deposit' || tx.type === 'receive';
                      const hasProof = Boolean(tx.proofImageUrl && isSafeHttpUrl(tx.proofImageUrl));
                      const canWorkerUpload =
                        !isAdmin &&
                        tx.uid === user?.uid &&
                        (tx.status === 'pending' || tx.status === 'processing');
                      return (
                        <tr key={tx.id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-3.5 pl-5 pr-3">
                            <div className="font-mono text-xs font-medium text-slate-900">
                              {tx.referenceNumber}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                              {formatRelativeTime(tx.createdAt)}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-xs font-medium text-slate-800 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              {isCredit ? (
                                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-700" />
                              ) : (
                                <ArrowUpRight className="w-3.5 h-3.5 text-slate-600" />
                              )}
                              {WALLET_TX_LABEL[tx.type]}
                            </span>
                          </td>
                          {isAdmin && (
                            <td className="py-3.5 px-3 text-xs text-slate-700 whitespace-nowrap">
                              {tx.userName}
                            </td>
                          )}
                          <td className="py-3.5 px-3 text-xs text-slate-700">
                            <div className="font-medium text-slate-900">
                              {PAYMENT_PROVIDER_SHORT[tx.provider]}
                            </div>
                            <div className="text-slate-500 truncate max-w-[200px]">
                              {tx.destination || '—'}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                            {hasProof ? (
                              <button
                                type="button"
                                onClick={() => openTxModal(tx)}
                                className="inline-flex items-center gap-1.5 font-medium text-teal-700 hover:text-teal-800"
                              >
                                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                                Screenshot
                              </button>
                            ) : canWorkerUpload ? (
                              <button
                                type="button"
                                onClick={() => openTxModal(tx)}
                                className="inline-flex items-center gap-1 font-medium text-amber-700 hover:text-amber-800"
                              >
                                <Upload className="w-3.5 h-3.5 shrink-0" />
                                Attach Proof
                              </button>
                            ) : (
                              <span className="text-slate-400">No proof</span>
                            )}
                          </td>
                          <td
                            className={`py-3.5 px-3 text-xs font-medium whitespace-nowrap ${PAYMENT_STATUS_COLOR[tx.status]}`}
                          >
                            {PAYMENT_STATUS_LABEL[tx.status]}
                          </td>
                          <td
                            className={`py-3.5 px-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                              isCredit ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {isCredit ? '+' : '-'}
                            {formatCurrency(tx.amount, tx.currency)}
                          </td>
                          <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => openTxModal(tx)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800"
                              >
                                {isAdmin &&
                                (tx.status === 'pending' || tx.status === 'processing') ? (
                                  <>
                                    <Eye className="w-3.5 h-3.5" />
                                    Review
                                  </>
                                ) : (
                                  'Details'
                                )}
                              </button>
                              {isAdmin &&
                                (tx.status === 'pending' || tx.status === 'processing') && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleWalletStatusUpdate(tx, 'completed')}
                                      className="text-xs font-medium text-emerald-700 hover:text-emerald-800"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleWalletStatusUpdate(tx, 'failed')}
                                      className="text-xs font-medium text-rose-600 hover:text-rose-700"
                                    >
                                      Decline
                                    </button>
                                  </>
                                )}
                              {!isAdmin && tx.status === 'pending' && (
                                <button
                                  type="button"
                                  onClick={() => void handleWalletStatusUpdate(tx, 'cancelled')}
                                  className="text-xs font-medium text-slate-500 hover:text-rose-600"
                                >
                                  Cancel
                                </button>
                              )}
                              {isAdmin && tx.status !== 'completed' && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteWalletTx(tx)}
                                  className="text-slate-400 hover:text-rose-600"
                                  title="Delete entry"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Invoices Table */}
      {activeSection === 'invoices' && (
        <div className="space-y-4">
          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg w-fit overflow-x-auto">
            {(['all', 'pending', 'processing', 'completed', 'failed', 'cancelled'] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilterStatus(st)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    filterStatus === st
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'all' ? 'All Invoices' : PAYMENT_STATUS_LABEL[st]}
                </button>
              ),
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading invoices...</div>
            ) : filteredPayments.length === 0 ? (
              <div className="py-16 px-6 text-center">
                <p className="text-sm font-medium text-slate-900">No invoices yet</p>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  {isAdmin
                    ? 'Create an invoice linked to a task and let payers settle via PayPal, Binance Pay, or Commercial Bank of Ethiopia.'
                    : 'Invoices issued to your account will appear here for checkout.'}
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setPayerId(directory[0]?.uid || '');
                      setCreateOpen(true);
                    }}
                    className="mt-4 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                  >
                    Create First Invoice
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-3 pl-5 pr-3">Invoice</th>
                      <th className="py-3 px-3">Payer</th>
                      <th className="py-3 px-3">Gateway</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3 text-right">Amount</th>
                      <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredPayments.map((payment) => (
                      <tr key={payment.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3.5 pl-5 pr-3">
                          <div className="font-mono text-xs font-medium text-slate-900">
                            {payment.invoiceNumber}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate max-w-[240px]">
                            {payment.taskTitle}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-xs text-slate-700 whitespace-nowrap">
                          {payment.payerName}
                        </td>
                        <td className="py-3.5 px-3 text-xs text-slate-700 whitespace-nowrap">
                          {PAYMENT_PROVIDER_SHORT[payment.provider]}
                        </td>
                        <td
                          className={`py-3.5 px-3 text-xs font-medium whitespace-nowrap ${PAYMENT_STATUS_COLOR[payment.status]}`}
                        >
                          {PAYMENT_STATUS_LABEL[payment.status]}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatCurrency(payment.amount, payment.currency)}
                        </td>
                        <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2.5">
                            {payment.status !== 'completed' && payment.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCheckoutItem(payment);
                                  setSelectedGateway(payment.provider);
                                  setCheckoutInstructions(payment.notes || null);
                                }}
                                className="text-xs font-medium text-teal-700 hover:text-teal-800"
                              >
                                Checkout
                              </button>
                            )}
                            {payment.externalRef && payment.status === 'processing' && (
                              <button
                                type="button"
                                disabled={processingId === payment.id}
                                onClick={() => handleVerifyPayment(payment)}
                                className="text-xs font-medium text-slate-600 hover:text-slate-900"
                              >
                                Verify
                              </button>
                            )}
                            {isAdmin && payment.status === 'processing' && (
                              <button
                                type="button"
                                onClick={() => handleAdminStatus(payment, 'completed')}
                                className="text-xs font-medium text-emerald-700 hover:text-emerald-800"
                              >
                                Mark Paid
                              </button>
                            )}
                            {isAdmin && payment.status !== 'completed' && (
                              <button
                                type="button"
                                onClick={() => handleDeletePayment(payment)}
                                className="text-slate-400 hover:text-rose-600"
                                title="Delete invoice"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Receive / Deposit / Withdrawal Modal */}
      {walletModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  {walletModal === 'receive'
                    ? 'Receive Funds to Wallet'
                    : walletModal === 'deposit'
                      ? 'Deposit to Wallet'
                      : 'Withdraw from Wallet'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {walletModal === 'receive'
                    ? 'Share your Wallet ID and submit payment details for admin approval.'
                    : walletModal === 'deposit'
                      ? 'Top up your wallet and attach a payment screenshot for fast verification.'
                      : `Available balance: ${formatCurrency(walletStats[walletCurrency].available, walletCurrency)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearModalProof();
                  setWalletModal(null);
                }}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleWalletSubmit} className="px-6 py-5 space-y-4">
              {walletModal === 'receive' && user && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600">Your Wallet ID</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('wallet-id', user.uid)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800"
                    >
                      {copiedId === 'wallet-id' ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy ID
                        </>
                      )}
                    </button>
                  </div>
                  <div className="font-mono text-xs text-slate-900 break-all">{user.uid}</div>
                </div>
              )}

              <div>
                <div className="text-xs font-medium text-slate-700 mb-2">
                  {walletModal === 'withdrawal' ? 'Payout Method' : 'Payment Gateway'}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {PROVIDERS.map((gw) => {
                    const resolved = resolveEffectiveGateway(gw, paymentSettings, gatewayConfig);
                    const isConfigured = resolved.enabled;
                    const selected = walletProvider === gw;
                    return (
                      <button
                        key={gw}
                        type="button"
                        disabled={!isConfigured}
                        onClick={() => {
                          setWalletProvider(gw);
                          setWalletCurrency(gw === 'cbe' || gw === 'telebirr' ? 'ETB' : 'USD');
                          if (walletModal === 'withdrawal') {
                            const saved = getWorkerPayoutDestination(gw, profile);
                            setWalletDestination(saved.destination);
                          }
                        }}
                        className={`text-left p-3 rounded-lg border transition-colors disabled:opacity-50 ${
                          selected
                            ? 'border-teal-700 bg-teal-50/70'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="text-sm font-semibold text-slate-900">
                          {PAYMENT_PROVIDER_SHORT[gw]}
                        </div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            isConfigured ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {isConfigured ? 'Active' : 'Disabled by Admin'}
                        </div>
                      </button>
                    );
                  })}
                </div>
                {PROVIDERS.some(
                  (gw) => !resolveEffectiveGateway(gw, paymentSettings, gatewayConfig).enabled,
                ) && (
                  <div className="mt-2 text-[11px] text-amber-800 flex items-center justify-between gap-2">
                    <span>
                      Disabled methods require an administrator to enable them in Admin Settings.
                    </span>
                    {onOpenSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setWalletModal(null);
                          onOpenSettings();
                        }}
                        className="font-semibold text-teal-700 hover:underline shrink-0"
                      >
                        Open Settings
                      </button>
                    )}
                  </div>
                )}
              </div>

              {walletModal !== 'withdrawal' &&
                (() => {
                  const gwDetails = resolveEffectiveGateway(
                    walletProvider,
                    paymentSettings,
                    gatewayConfig,
                  ).depositDetails;
                  return (
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs">
                      <div className="font-semibold text-slate-900">
                        Send Funds To ({PAYMENT_PROVIDER_SHORT[walletProvider]})
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600">{gwDetails.primaryLabel}:</span>
                        <button
                          type="button"
                          onClick={() => handleCopy('modal-gw-1', gwDetails.primaryValue)}
                          className="font-mono font-medium text-teal-700 hover:underline inline-flex items-center gap-1"
                        >
                          {gwDetails.primaryValue}
                          {copiedId === 'modal-gw-1' ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      {gwDetails.secondaryValue && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">
                            {gwDetails.secondaryLabel || 'Secondary'}:
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy('modal-gw-2', gwDetails.secondaryValue || '')
                            }
                            className="font-mono font-medium text-teal-700 hover:underline inline-flex items-center gap-1"
                          >
                            {gwDetails.secondaryValue}
                            {copiedId === 'modal-gw-2' ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )}
                      {gwDetails.holderName && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">Account Holder:</span>
                          <span className="font-medium text-slate-900">{gwDetails.holderName}</span>
                        </div>
                      )}
                      {gwDetails.note && (
                        <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200">
                          {gwDetails.note}
                        </p>
                      )}
                    </div>
                  );
                })()}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount</label>
                  <input
                    type="number"
                    required
                    min={String(getMinimumWalletAmount(walletModal, walletCurrency) ?? 0.01)}
                    step="0.01"
                    value={walletAmount}
                    onChange={(e) => setWalletAmount(e.target.value)}
                    placeholder={
                      getMinimumWalletAmount(walletModal, walletCurrency) !== null
                        ? `Min ${getMinimumWalletAmount(walletModal, walletCurrency)}`
                        : '0.00'
                    }
                    className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                  {getMinimumWalletAmount(walletModal, walletCurrency) !== null && (
                    <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                      Minimum {walletModal === 'deposit' ? 'deposit' : 'withdrawal'}:{' '}
                      {walletCurrency === 'USD'
                        ? `$${getMinimumWalletAmount(walletModal, walletCurrency)!.toFixed(walletModal === 'deposit' ? 2 : 0)}`
                        : `${getMinimumWalletAmount(walletModal, walletCurrency)} ETB`}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                  <select
                    value={walletCurrency}
                    onChange={(e) => setWalletCurrency(e.target.value as Currency)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    <option value="USD">USD</option>
                    <option value="ETB">ETB</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    {walletModal === 'withdrawal'
                      ? walletProvider === 'paypal'
                        ? 'PayPal Email Address'
                        : walletProvider === 'binance'
                          ? 'Binance Pay ID / UID / Wallet Address'
                          : walletProvider === 'telebirr'
                            ? 'Telebirr Wallet Phone Number'
                            : 'CBE Account & Account Holder Name'
                      : walletModal === 'receive'
                        ? 'Sender Name or Receiving Account Label'
                        : 'Deposit Source / Account (optional)'}
                  </label>
                  {walletModal === 'withdrawal' && onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setWalletModal(null);
                        onOpenSettings();
                      }}
                      className="text-[11px] font-medium text-teal-700 hover:underline whitespace-nowrap"
                    >
                      {getWorkerPayoutDestination(walletProvider, profile).hasSaved
                        ? 'Edit Saved Details'
                        : 'Save in Settings'}
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  required={walletModal === 'withdrawal'}
                  maxLength={240}
                  value={walletDestination}
                  onChange={(e) => setWalletDestination(e.target.value)}
                  placeholder={
                    walletModal === 'withdrawal'
                      ? walletProvider === 'paypal'
                        ? 'you@example.com'
                        : walletProvider === 'binance'
                          ? 'Binance Pay ID or TRC20/BEP20 address'
                          : walletProvider === 'telebirr'
                            ? '09XXXXXXXX'
                            : '1000XXXXXXXXX — Full Name'
                      : walletModal === 'receive'
                        ? 'Client / Payer name or email'
                        : 'Optional sender account or transfer label'
                  }
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                />
                {walletModal === 'withdrawal' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    {getWorkerPayoutDestination(walletProvider, profile).hasSaved
                      ? `Loaded from your saved ${PAYMENT_PROVIDER_SHORT[walletProvider]} details in Profile Settings.`
                      : `No saved ${PAYMENT_PROVIDER_SHORT[walletProvider]} payout details found in Profile Settings yet.`}
                  </p>
                )}
              </div>

              {walletModal !== 'withdrawal' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Transaction / Gateway Reference ID (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={walletExternalRef}
                    onChange={(e) => setWalletExternalRef(e.target.value)}
                    placeholder="PayPal Tx ID, Binance Order ID, Telebirr Ref, or CBE FT Ref"
                    className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Screenshot / Proof (optional, max 10 MB)
                </label>
                <input
                  ref={modalProofInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleModalProofSelect(e.target.files?.[0])}
                />
                {walletProofFile && walletProofPreview ? (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-3">
                    <img
                      src={walletProofPreview}
                      alt="Selected payment screenshot preview"
                      className="w-16 h-16 rounded-md object-cover border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-slate-900 truncate">
                        {walletProofFile.name}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        {formatFileSize(walletProofFile.size)}
                      </div>
                      <div className="mt-1.5 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => modalProofInputRef.current?.click()}
                          className="text-xs font-medium text-teal-700 hover:text-teal-800"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={clearModalProof}
                          className="text-xs font-medium text-rose-600 hover:text-rose-700"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => modalProofInputRef.current?.click()}
                    className="w-full py-3 px-4 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-100/70 text-xs text-slate-600 flex items-center justify-center gap-2 transition-colors"
                  >
                    <Upload className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>Upload Payment Receipt Screenshot (PNG, JPG, WebP)</span>
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Memo / Notes (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={800}
                  value={walletNotes}
                  onChange={(e) => setWalletNotes(e.target.value)}
                  placeholder="Optional reference or payout note"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 resize-none"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    clearModalProof();
                    setWalletModal(null);
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={walletSaving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
                >
                  {walletSaving
                    ? walletUploadPct !== null
                      ? `Uploading screenshot (${walletUploadPct}%)...`
                      : 'Submitting...'
                    : walletModal === 'receive'
                      ? 'Submit Receive Request'
                      : walletModal === 'deposit'
                        ? `Submit Deposit (${PAYMENT_PROVIDER_SHORT[walletProvider]})`
                        : `Request Withdrawal (${PAYMENT_PROVIDER_SHORT[walletProvider]})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Wallet Transaction Review, Screenshot Proof & Details Modal */}
      {activeTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <div className="font-mono text-xs text-slate-500">{activeTx.referenceNumber}</div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  {WALLET_TX_LABEL[activeTx.type]} via {PAYMENT_PROVIDER_LABEL[activeTx.provider]}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeTxModal}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-5">
              <div className="flex items-baseline justify-between pb-3 border-b border-slate-100">
                <span className="text-xs text-slate-500">Transaction Amount</span>
                <span className="font-mono text-xl font-semibold text-slate-900 tabular-nums">
                  {formatCurrency(activeTx.amount, activeTx.currency)}
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500">Status</span>
                  <span className={`font-semibold ${PAYMENT_STATUS_COLOR[activeTx.status]}`}>
                    {PAYMENT_STATUS_LABEL[activeTx.status]}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500">Worker</span>
                  <span className="text-slate-900 font-medium">{activeTx.userName}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500">Account / Destination</span>
                  <span className="text-slate-900 text-right break-all">
                    {activeTx.destination || '—'}
                  </span>
                </div>
                {activeTx.externalRef && (
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-500">Gateway Ref</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('ext-ref', activeTx.externalRef || '')}
                      className="font-mono text-teal-700 hover:underline inline-flex items-center gap-1"
                    >
                      {activeTx.externalRef}
                      {copiedId === 'ext-ref' ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                )}
              </div>

              {activeTx.notes && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                  {activeTx.notes}
                </div>
              )}

              {activeTx.type !== 'withdrawal' &&
                (activeTx.status === 'pending' || activeTx.status === 'processing') &&
                (() => {
                  const gwDetails = resolveEffectiveGateway(
                    activeTx.provider,
                    paymentSettings,
                    gatewayConfig,
                  ).depositDetails;
                  return (
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                      <div className="font-semibold text-slate-900">
                        Receiving Account ({PAYMENT_PROVIDER_SHORT[activeTx.provider]})
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600">{gwDetails.primaryLabel}:</span>
                        <button
                          type="button"
                          onClick={() => handleCopy('detail-gw-1', gwDetails.primaryValue)}
                          className="font-mono font-medium text-teal-700 hover:underline inline-flex items-center gap-1"
                        >
                          {gwDetails.primaryValue}
                          {copiedId === 'detail-gw-1' ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      {gwDetails.secondaryValue && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">
                            {gwDetails.secondaryLabel || 'Secondary'}:
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy('detail-gw-2', gwDetails.secondaryValue || '')
                            }
                            className="font-mono font-medium text-teal-700 hover:underline inline-flex items-center gap-1"
                          >
                            {gwDetails.secondaryValue}
                            {copiedId === 'detail-gw-2' ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )}
                      {gwDetails.holderName && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">Account Holder:</span>
                          <span className="font-medium text-slate-900">{gwDetails.holderName}</span>
                        </div>
                      )}
                    </div>
                  );
                })()}

              {activeTx.checkoutUrl && isSafeHttpUrl(activeTx.checkoutUrl) && (
                <a
                  href={activeTx.checkoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-10 inline-flex items-center justify-center gap-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100"
                >
                  Open Gateway Checkout
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}

              {/* Payment Screenshot Section */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">
                    Payment Proof Screenshot
                  </span>
                  {activeTx.proofImageUrl && isSafeHttpUrl(activeTx.proofImageUrl) && (
                    <a
                      href={activeTx.proofImageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
                    >
                      Open Full Image
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {activeTx.proofImageUrl && isSafeHttpUrl(activeTx.proofImageUrl) ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
                    {!proofImgFailed ? (
                      <img
                        src={activeTx.proofImageUrl}
                        alt={`Payment proof screenshot for ${activeTx.referenceNumber}`}
                        referrerPolicy="no-referrer"
                        onError={() => setProofImgFailed(true)}
                        className="w-full max-h-72 object-contain bg-slate-100"
                      />
                    ) : (
                      <div className="py-10 px-4 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                        <ImageIcon className="w-6 h-6 text-slate-400" />
                        <span>Preview unavailable. Use Open Full Image above to inspect file.</span>
                      </div>
                    )}
                    {activeTx.proofFileName && (
                      <div className="px-3 py-2 border-t border-slate-200 text-[11px] text-slate-600 flex items-center justify-between gap-2">
                        <span className="truncate">{activeTx.proofFileName}</span>
                        {activeTx.proofUploadedAt && (
                          <span className="text-slate-400 shrink-0 tabular-nums">
                            {formatRelativeTime(activeTx.proofUploadedAt)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-6 px-4 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 text-center text-xs text-slate-500">
                    No payment screenshot attached yet.
                  </div>
                )}

                {/* Worker Proof Upload / Replace while Pending or Processing */}
                {activeTx.uid === user?.uid &&
                  (activeTx.status === 'pending' || activeTx.status === 'processing') && (
                    <div className="pt-2 space-y-2.5">
                      <input
                        ref={detailProofInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleAttachProofToExisting(activeTx, f);
                        }}
                      />
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Gateway / Transfer Reference (saved with screenshot)
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={detailExternalRef}
                          onChange={(e) => setDetailExternalRef(e.target.value)}
                          placeholder="Optional PayPal, Binance, or CBE reference"
                          className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={detailUploadPct !== null}
                        onClick={() => detailProofInputRef.current?.click()}
                        className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg disabled:opacity-60 transition-colors"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {detailUploadPct !== null
                          ? `Uploading screenshot (${detailUploadPct}%)...`
                          : activeTx.proofImageUrl
                            ? 'Replace Payment Screenshot'
                            : 'Upload Payment Screenshot'}
                      </button>
                    </div>
                  )}
              </div>

              {/* Admin Review Outcome (shown to both worker & admin once reviewed) */}
              {(activeTx.reviewedByName || activeTx.adminNote) && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2 text-slate-900 font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                      {activeTx.status === 'completed'
                        ? 'Approved'
                        : activeTx.status === 'failed'
                          ? 'Declined'
                          : 'Admin Review'}
                      {activeTx.reviewedByName ? ` by ${activeTx.reviewedByName}` : ''}
                    </span>
                    {activeTx.reviewedAt && (
                      <span className="font-normal text-slate-500 tabular-nums">
                        {formatRelativeTime(activeTx.reviewedAt)}
                      </span>
                    )}
                  </div>
                  {activeTx.adminNote && (
                    <p className="text-slate-700 leading-relaxed">{activeTx.adminNote}</p>
                  )}
                </div>
              )}

              {/* Admin Approval Controls */}
              {isAdmin &&
                (activeTx.status === 'pending' || activeTx.status === 'processing') && (
                  <div className="pt-3 border-t border-slate-200 space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Admin Review Note / Reason (optional)
                      </label>
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={adminReviewNote}
                        onChange={(e) => setAdminReviewNote(e.target.value)}
                        placeholder="Add verification remarks or a reason if declining..."
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 resize-none"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={reviewSaving}
                        onClick={() =>
                          void handleWalletStatusUpdate(activeTx, 'failed', adminReviewNote)
                        }
                        className="h-10 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg disabled:opacity-60 whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Decline Request
                      </button>
                      <button
                        type="button"
                        disabled={reviewSaving}
                        onClick={() =>
                          void handleWalletStatusUpdate(activeTx, 'completed', adminReviewNote)
                        }
                        className="h-10 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {reviewSaving ? 'Saving...' : 'Approve & Settle'}
                      </button>
                    </div>
                  </div>
                )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={closeTxModal}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Direct Wallet Payout (Receive) Modal */}
      {payoutOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Send Wallet Payout to Worker
              </h3>
              <button
                type="button"
                onClick={() => setPayoutOpen(false)}
                className="text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAdminDirectReceive} className="px-6 py-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Worker</label>
                <select
                  required
                  value={payoutWorkerId}
                  onChange={(e) => setPayoutWorkerId(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                >
                  {directory.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName} ({m.role === 'admin' ? 'Admin' : 'Worker'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount</label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={payoutAmount}
                    onChange={(e) => setPayoutAmount(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                  <select
                    value={payoutCurrency}
                    onChange={(e) => setPayoutCurrency(e.target.value as Currency)}
                    className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    <option value="USD">USD</option>
                    <option value="ETB">ETB</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                  <select
                    value={payoutProvider}
                    onChange={(e) => setPayoutProvider(e.target.value as PaymentProvider)}
                    className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    {(['paypal', 'binance', 'telebirr', 'cbe'] as PaymentProvider[]).map((p) => (
                      <option key={p} value={p}>
                        {PAYMENT_PROVIDER_SHORT[p]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Memo</label>
                <textarea
                  rows={2}
                  maxLength={800}
                  value={payoutNotes}
                  onChange={(e) => setPayoutNotes(e.target.value)}
                  placeholder="Task completion bonus or milestone payout"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 resize-none"
                />
              </div>
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPayoutOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Crediting...' : 'Credit Worker Wallet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Invoice Modal (Admin) */}
      {createOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Create Invoice
              </h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateInvoice} className="px-6 py-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Linked Task (optional)
                </label>
                <select
                  value={taskId}
                  onChange={(e) => {
                    setTaskId(e.target.value);
                    const found = tasks.find((t) => t.id === e.target.value);
                    if (found) {
                      setAmount(String(found.budget || ''));
                      setCurrency(found.currency);
                      if (found.assigneeId) setPayerId(found.assigneeId);
                    }
                  }}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                >
                  <option value="">Standalone invoice</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} ({formatCurrency(t.budget, t.currency)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payer / Member</label>
                <select
                  required
                  value={payerId}
                  onChange={(e) => setPayerId(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                >
                  {directory.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName} ({m.role === 'admin' ? 'Admin' : 'Freelancer'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount</label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as Currency)}
                    className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    <option value="USD">USD</option>
                    <option value="ETB">ETB</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Gateway</label>
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as PaymentProvider)}
                    className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    {PROVIDERS.map((p) => (
                      <option key={p} value={p}>
                        {PAYMENT_PROVIDER_SHORT[p]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional payment instructions or milestone memo"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 resize-none"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Creating...' : 'Create Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Checkout Drawer */}
      {checkoutItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <div className="font-mono text-xs text-slate-500">
                  {checkoutItem.invoiceNumber}
                </div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  {checkoutItem.taskTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutItem(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-5">
              <div className="flex items-baseline justify-between pb-4 border-b border-slate-100">
                <span className="text-sm text-slate-600">Amount Due</span>
                <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {formatCurrency(checkoutItem.amount, checkoutItem.currency)}
                </span>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-700 mb-2">
                  Select Payment Gateway
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {PROVIDERS.map((gw) => {
                    const resolved = resolveEffectiveGateway(gw, paymentSettings, gatewayConfig);
                    const selected = selectedGateway === gw;
                    return (
                      <button
                        key={gw}
                        type="button"
                        onClick={() => setSelectedGateway(gw)}
                        className={`text-left p-3 rounded-lg border transition-colors ${
                          selected
                            ? 'border-teal-700 bg-teal-50/70'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="text-sm font-semibold text-slate-900">
                          {PAYMENT_PROVIDER_SHORT[gw]}
                        </div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            resolved.enabled ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {resolved.enabled ? 'Ready' : 'Disabled by Admin'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {(() => {
                const gwDetails = resolveEffectiveGateway(
                  selectedGateway,
                  paymentSettings,
                  gatewayConfig,
                ).depositDetails;
                return (
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                    <div className="font-semibold text-slate-900">
                      Send Funds To ({PAYMENT_PROVIDER_SHORT[selectedGateway]})
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">{gwDetails.primaryLabel}:</span>
                      <button
                        type="button"
                        onClick={() => handleCopy('chk-gw-1', gwDetails.primaryValue)}
                        className="font-mono font-medium text-teal-700 hover:underline inline-flex items-center gap-1"
                      >
                        {gwDetails.primaryValue}
                        {copiedId === 'chk-gw-1' ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                    {gwDetails.secondaryValue && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600">
                          {gwDetails.secondaryLabel || 'Secondary'}:
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy('chk-gw-2', gwDetails.secondaryValue || '')
                          }
                          className="font-mono font-medium text-teal-700 hover:underline inline-flex items-center gap-1"
                        >
                          {gwDetails.secondaryValue}
                          {copiedId === 'chk-gw-2' ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    )}
                    {gwDetails.holderName && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600">Account Holder:</span>
                        <span className="font-medium text-slate-900">{gwDetails.holderName}</span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {checkoutInstructions && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                  {checkoutInstructions}
                </div>
              )}

              {checkoutItem.checkoutUrl && isSafeHttpUrl(checkoutItem.checkoutUrl) && (
                <a
                  href={checkoutItem.checkoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-10 inline-flex items-center justify-center gap-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100"
                >
                  Open Gateway Approval Page
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCheckoutItem(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={
                    processingId === checkoutItem.id ||
                    !resolveEffectiveGateway(selectedGateway, paymentSettings, gatewayConfig)
                      .enabled
                  }
                  onClick={() => handleInitiateCheckout(checkoutItem, selectedGateway)}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60 disabled:bg-slate-400"
                >
                  {processingId === checkoutItem.id
                    ? 'Contacting gateway...'
                    : resolveEffectiveGateway(selectedGateway, paymentSettings, gatewayConfig)
                        .enabled
                      ? `Pay with ${PAYMENT_PROVIDER_SHORT[selectedGateway]}`
                      : `${PAYMENT_PROVIDER_SHORT[selectedGateway]} — Disabled`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
