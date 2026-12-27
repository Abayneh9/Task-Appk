import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import {
  BellRing,
  Briefcase,
  CheckSquare,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MailCheck,
  Menu,
  MessageSquare,
  Plus,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { Avatar } from './components/Avatar';
import { ChatView } from './components/ChatView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NotificationsBell } from './components/NotificationsBell';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OverviewView } from './components/OverviewView';
import { PaymentsView } from './components/PaymentsView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RoleMismatchScreen } from './components/RoleMismatchScreen';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import { TeamView } from './components/TeamView';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from './lib/firebase';
import {
  isPushPermissionAlreadyGranted,
  registerPushNotifications,
  showBrowserNotification,
  type ForegroundPushPayload,
} from './lib/notifications';
import type {
  AppNotification,
  AppView,
  Conversation,
  DirectoryEntry,
  PaymentGatewaySettings,
  PaymentRecord,
  PresenceRecord,
  TaskItem,
  WalletTransaction,
} from './types';

const ADMIN_VIEW_TITLE: Record<AppView, string> = {
  overview: 'Admin Overview',
  tasks: 'Task Assignments',
  chat: 'Freelancer Messages',
  payments: 'Wallet & Invoices',
  team: 'Team & Presence',
  settings: 'Admin Settings',
};

const WORKER_VIEW_TITLE: Record<Exclude<AppView, 'team'>, string> = {
  overview: 'Worker Dashboard',
  tasks: 'My Tasks',
  chat: 'Admin Chat',
  payments: 'My Wallet',
  settings: 'My Profile',
};

function WorkspaceShell() {
  const {
    user,
    profile,
    isAdmin,
    intendedPortal,
    setIntendedPortal,
    authReady,
    logout,
    resendVerification,
    setPresenceView,
  } = useAuth();

  const [view, setView] = useState<AppView>(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('view');
      if (
        param === 'overview' ||
        param === 'tasks' ||
        param === 'chat' ||
        param === 'payments' ||
        param === 'team' ||
        param === 'settings'
      ) {
        return param;
      }
    } catch {
      // ignore invalid URL environments
    }
    return 'overview';
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [createTaskSignal, setCreateTaskSignal] = useState(0);
  const [chatTargetUserId, setChatTargetUserId] = useState<string | null>(null);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [toast, setToast] = useState<ForegroundPushPayload | null>(null);
  const seenNotifIds = useRef<Set<string>>(new Set());
  const firstNotifSnapshot = useRef(true);

  // Real-time Firestore collections
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [paymentSettings, setPaymentSettings] = useState<PaymentGatewaySettings | null>(null);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [presenceList, setPresenceList] = useState<PresenceRecord[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const handleNavigate = (next: AppView) => {
    // Hard guard: non-admin accounts can never navigate to team/admin route
    const safeView: AppView = !isAdmin && next === 'team' ? 'overview' : next;
    setView(safeView);
    setSidebarOpen(false);
    setPresenceView(safeView);
    const prefix = isAdmin ? '/admin' : '/worker';
    try {
      window.history.replaceState(null, '', `${prefix}/${safeView}`);
    } catch {
      // ignore inside restricted frames
    }
  };

  // Sync initial URL route cleanly once authenticated role is confirmed
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      try {
        window.history.replaceState(null, '', '/login');
      } catch {
        // ignore
      }
      return;
    }
    const prefix = isAdmin ? '/admin' : '/worker';
    const allowedView: AppView = !isAdmin && view === 'team' ? 'overview' : view;
    try {
      window.history.replaceState(null, '', `${prefix}/${allowedView}`);
    } catch {
      // ignore
    }
  }, [authReady, user?.uid, isAdmin]);

  // Listen for SW notification click deep-links
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; targetView?: AppView };
      if (data?.type === 'FCM_NOTIFICATION_CLICK' && data.targetView) {
        handleNavigate(data.targetView);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [isAdmin]);

  // Subscribe to tasks (bounded, role-scoped)
  useEffect(() => {
    if (!authReady || !user) return;
    setTasksLoading(true);
    const q = isAdmin
      ? query(collection(db, 'tasks'), orderBy('createdAt', 'desc'), limit(100))
      : query(collection(db, 'tasks'), where('assigneeId', 'in', [user.uid, '']), limit(100));

    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: TaskItem[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TaskItem, 'id'>),
        }));
        items.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setTasks(items);
        setTasksLoading(false);
      },
      (err) => {
        setTasksLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'tasks');
      },
    );
    return unsub;
  }, [authReady, user?.uid, isAdmin]);

  // Subscribe to payments (bounded, role-scoped)
  useEffect(() => {
    if (!authReady || !user) return;
    setPaymentsLoading(true);
    const q = isAdmin
      ? query(collection(db, 'payments'), orderBy('createdAt', 'desc'), limit(100))
      : query(collection(db, 'payments'), where('payerId', '==', user.uid), limit(100));

    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: PaymentRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PaymentRecord, 'id'>),
        }));
        items.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setPayments(items);
        setPaymentsLoading(false);
      },
      (err) => {
        setPaymentsLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'payments');
      },
    );
    return unsub;
  }, [authReady, user?.uid, isAdmin]);

  // Subscribe to worker wallet transactions (deposit, withdrawal, receive)
  useEffect(() => {
    if (!authReady || !user) return;
    const q = isAdmin
      ? query(collection(db, 'walletTransactions'), orderBy('createdAt', 'desc'), limit(100))
      : query(collection(db, 'walletTransactions'), where('uid', '==', user.uid), limit(100));

    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: WalletTransaction[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<WalletTransaction, 'id'>),
        }));
        items.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setWalletTransactions(items);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'walletTransactions'),
    );
    return unsub;
  }, [authReady, user?.uid, isAdmin]);

  // Subscribe to workspace payment gateway settings (/workspaceSettings/payments)
  useEffect(() => {
    if (!authReady || !user) return;
    const unsub = onSnapshot(
      doc(db, 'workspaceSettings', 'payments'),
      (snap) => {
        if (snap.exists()) {
          setPaymentSettings(snap.data() as PaymentGatewaySettings);
        } else {
          setPaymentSettings(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'workspaceSettings/payments'),
    );
    return unsub;
  }, [authReady, user?.uid]);

  // Subscribe to non-PII directory
  useEffect(() => {
    if (!authReady || !user) return;
    const unsub = onSnapshot(
      query(collection(db, 'directory'), where('role', 'in', ['admin', 'user']), limit(100)),
      (snap) => {
        setDirectory(
          snap.docs.map((d) => ({
            uid: d.id,
            ...(d.data() as Omit<DirectoryEntry, 'uid'>),
          })),
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'directory'),
    );
    return unsub;
  }, [authReady, user?.uid]);

  // Subscribe to live presence
  useEffect(() => {
    if (!authReady || !user) return;
    const unsub = onSnapshot(
      query(
        collection(db, 'presence'),
        where('status', 'in', ['online', 'offline']),
        limit(100),
      ),
      (snap) => {
        setPresenceList(
          snap.docs.map((d) => ({
            uid: d.id,
            ...(d.data() as Omit<PresenceRecord, 'uid'>),
          })),
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'presence'),
    );
    return unsub;
  }, [authReady, user?.uid]);

  // Subscribe to conversations (role-scoped)
  useEffect(() => {
    if (!authReady || !user) return;
    const q = isAdmin
      ? query(collection(db, 'conversations'), orderBy('lastMessageAt', 'desc'), limit(100))
      : query(collection(db, 'conversations'), where('userId', '==', user.uid), limit(10));

    const unsub = onSnapshot(
      q,
      (snap) => {
        setConversations(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Conversation, 'id'>),
          })),
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'conversations'),
    );
    return unsub;
  }, [authReady, user?.uid, isAdmin]);

  // Subscribe to real-time notifications for current user + trigger foreground toast / OS alert
  useEffect(() => {
    if (!authReady || !user) {
      setNotifications([]);
      firstNotifSnapshot.current = true;
      seenNotifIds.current.clear();
      return;
    }

    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', user.uid),
      limit(40),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: AppNotification[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AppNotification, 'id'>),
        }));
        items.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setNotifications(items);

        if (firstNotifSnapshot.current) {
          items.forEach((n) => seenNotifIds.current.add(n.id));
          firstNotifSnapshot.current = false;
          return;
        }

        for (const item of items) {
          if (!seenNotifIds.current.has(item.id) && !item.read) {
            seenNotifIds.current.add(item.id);
            setToast({
              title: item.title,
              body: item.body,
              targetView: item.targetView,
            });
            showBrowserNotification(item.title, item.body, item.targetView);
            break;
          }
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications'),
    );
    return unsub;
  }, [authReady, user?.uid]);

  // Auto-dismiss foreground toast
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleEnablePush = async () => {
    if (!user) return;
    const res = await registerPushNotifications(
      user.uid,
      (payload) => setToast(payload),
      (targetView) => handleNavigate(targetView),
    );
    setPushStatus(res.message);
  };

  // Silently re-attach push listeners / refresh FCM token if permission was already granted
  useEffect(() => {
    if (!authReady || !user) return;
    let active = true;
    void isPushPermissionAlreadyGranted().then((granted) => {
      if (!granted || !active) return;
      void registerPushNotifications(
        user.uid,
        (payload) => setToast(payload),
        (targetView) => handleNavigate(targetView),
      ).then((res) => {
        if (active) setPushStatus(res.message);
      });
    });
    return () => {
      active = false;
    };
  }, [authReady, user?.uid, isAdmin]);

  const unreadMessages = useMemo(
    () =>
      conversations.reduce(
        (sum, c) => sum + (isAdmin ? c.unreadByAdmin || 0 : c.unreadByUser || 0),
        0,
      ),
    [conversations, isAdmin],
  );

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-sm text-slate-500">Connecting to Workledger...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  // Strict Role-Based Entry Guard: prevent Worker <-> Admin portal mixing
  if (intendedPortal === 'admin' && !isAdmin) {
    return (
      <RoleMismatchScreen
        email={user.email || ''}
        intendedPortal="admin"
        actualRole="user"
        onContinueActual={() => setIntendedPortal('worker')}
        onSwitchAccount={() => void logout()}
      />
    );
  }

  if (intendedPortal === 'worker' && isAdmin) {
    return (
      <RoleMismatchScreen
        email={user.email || ''}
        intendedPortal="worker"
        actualRole="admin"
        onContinueActual={() => setIntendedPortal('admin')}
        onSwitchAccount={() => void logout()}
      />
    );
  }

  const navItems: Array<{
    id: AppView;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
    adminOnly?: boolean;
  }> = [
    { id: 'overview', label: isAdmin ? 'Admin Overview' : 'Dashboard', icon: LayoutDashboard },
    { id: 'tasks', label: isAdmin ? 'Task Assignments' : 'My Tasks', icon: CheckSquare },
    {
      id: 'chat',
      label: isAdmin ? 'Freelancer Chat' : 'Admin Chat',
      icon: MessageSquare,
      badge: unreadMessages,
    },
    { id: 'payments', label: isAdmin ? 'Wallet & Invoices' : 'My Wallet', icon: CreditCard },
    { id: 'team', label: 'Team & Presence', icon: Users, adminOnly: true },
    { id: 'settings', label: isAdmin ? 'Admin Settings' : 'My Profile', icon: Settings },
  ];

  const visibleNav = navItems.filter((item) => !item.adminOnly || isAdmin);
  const pageTitle = isAdmin
    ? ADMIN_VIEW_TITLE[view]
    : WORKER_VIEW_TITLE[view === 'team' ? 'overview' : view];

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Role-Specific Sidebar Rail */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-6 border-b border-slate-200 flex items-center justify-between shrink-0">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Workledger
          </span>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Dedicated Portal Identifier */}
        <div className="px-4 pt-4 pb-2">
          <div
            className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${
              isAdmin
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-teal-50 text-teal-900 border-teal-200'
            }`}
          >
            {isAdmin ? (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Briefcase className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">
              {isAdmin ? 'Job Assigner / Admin Panel' : 'Worker Dashboard'}
            </span>
          </div>
        </div>

        <nav className="flex-1 px-3 py-2 space-y-1 overflow-y-auto">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full px-3 py-2.5 rounded-lg flex items-center justify-between text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-teal-50 text-teal-800'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <span className="inline-flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {item.badge && item.badge > 0 ? (
                  <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-teal-700 text-white tabular-nums">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2.5 shrink-0">
          <PWAInstallButton />

          <div className="flex items-center gap-3 pt-1">
            <Avatar
              name={profile?.displayName || user.email || 'Member'}
              photoURL={profile?.photoURL}
              size="md"
              presence="online"
            />
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 truncate">
                {profile?.displayName || user.email}
              </div>
              <div className="text-xs text-slate-500">
                {isAdmin ? 'Admin' : 'Worker'} · Online
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            className="w-full h-9 px-3 inline-flex items-center justify-center gap-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-4 sm:px-8 bg-white border-b border-slate-200 flex items-center justify-between gap-4 sticky top-0 z-30 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-slate-400 hidden sm:inline">
              {isAdmin ? 'Admin' : 'Worker'}
            </span>
            <span className="text-slate-300 hidden sm:inline">/</span>
            <h1 className="font-display text-base sm:text-lg font-semibold text-slate-900 truncate">
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <NotificationsBell
              notifications={notifications}
              onNavigate={handleNavigate}
              onEnablePush={handleEnablePush}
              pushStatus={pushStatus}
            />
            {isAdmin && view !== 'chat' && (
              <button
                type="button"
                onClick={() => {
                  handleNavigate('tasks');
                  setCreateTaskSignal((n) => n + 1);
                }}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">Assign Task</span>
              </button>
            )}
          </div>
        </header>

        {!user.emailVerified && (
          <div className="mx-4 sm:mx-8 mt-4 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
            <span className="inline-flex items-center gap-2">
              <MailCheck className="w-4 h-4 text-amber-700 shrink-0" />
              Please verify your email address ({user.email}) to unlock full role checks.
              {verifyNotice && <span className="font-medium ml-1">{verifyNotice}</span>}
            </span>
            <button
              type="button"
              onClick={async () => {
                try {
                  await resendVerification();
                  setVerifyNotice('Verification email sent.');
                } catch {
                  setVerifyNotice('Please wait a moment before resending.');
                }
              }}
              className="font-medium underline whitespace-nowrap"
            >
              Resend Email
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-8 min-w-0">
          {view === 'overview' && (
            <OverviewView
              isAdmin={isAdmin}
              tasks={tasks}
              payments={payments}
              presenceList={presenceList}
              unreadMessages={unreadMessages}
              loading={tasksLoading || paymentsLoading}
              onNavigate={handleNavigate}
              onCreateTask={() => {
                if (!isAdmin) return;
                handleNavigate('tasks');
                setCreateTaskSignal((n) => n + 1);
              }}
              onOpenChatWithUser={(uid) => {
                setChatTargetUserId(uid);
                handleNavigate('chat');
              }}
            />
          )}

          {view === 'tasks' && (
            <TasksView
              tasks={tasks}
              directory={directory}
              loading={tasksLoading}
              createSignal={createTaskSignal}
            />
          )}

          {view === 'chat' && (
            <ChatView
              conversations={conversations}
              directory={directory}
              presenceList={presenceList}
              initialUserId={chatTargetUserId}
              onClearInitialUser={() => setChatTargetUserId(null)}
            />
          )}

          {view === 'payments' && (
            <PaymentsView
              payments={payments}
              walletTransactions={walletTransactions}
              tasks={tasks}
              directory={directory}
              loading={paymentsLoading}
              paymentSettings={paymentSettings}
              onOpenSettings={() => handleNavigate('settings')}
            />
          )}

          {view === 'team' && isAdmin && (
            <TeamView
              directory={directory}
              presenceList={presenceList}
              onOpenChatWithUser={(uid) => {
                setChatTargetUserId(uid);
                handleNavigate('chat');
              }}
            />
          )}

          {view === 'settings' && (
            <SettingsView
              onEnablePush={handleEnablePush}
              pushStatus={pushStatus}
              paymentSettings={paymentSettings}
              onOpenWallet={() => handleNavigate('payments')}
            />
          )}
        </main>
      </div>

      {/* Real-time Foreground Push Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 max-w-sm w-[calc(100%-2rem)] bg-white border border-slate-200 rounded-xl shadow-lg p-4 flex items-start gap-3"
        >
          <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
            <BellRing className="w-4 h-4" />
          </div>
          <button
            type="button"
            onClick={() => {
              const target = toast.targetView;
              setToast(null);
              handleNavigate(target);
            }}
            className="text-left min-w-0 flex-1"
          >
            <div className="text-xs font-semibold text-slate-900 truncate">{toast.title}</div>
            <div className="text-xs text-slate-600 mt-0.5 line-clamp-2">{toast.body}</div>
          </button>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <WorkspaceShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
