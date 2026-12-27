import { useEffect, useRef, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { Bell, BellRing, Check, X } from 'lucide-react';
import { db } from '../lib/firebase';
import { formatRelativeTime } from '../lib/utils';
import type { AppNotification, AppView } from '../types';

interface NotificationsBellProps {
  notifications: AppNotification[];
  onNavigate: (view: AppView) => void;
  onEnablePush: () => Promise<void>;
  pushStatus: string | null;
}

export function NotificationsBell({
  notifications,
  onNavigate,
  onEnablePush,
  pushStatus,
}: NotificationsBellProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = notifications.filter((n) => !n.read);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const markRead = async (item: AppNotification) => {
    if (!item.read) {
      await updateDoc(doc(db, 'notifications', item.id), { read: true }).catch(() => {});
    }
    setOpen(false);
    onNavigate(item.targetView);
  };

  const markAllRead = async () => {
    await Promise.all(
      unread.slice(0, 20).map((n) =>
        updateDoc(doc(db, 'notifications', n.id), { read: true }).catch(() => {}),
      ),
    );
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:border-slate-300 transition-colors"
        aria-label="Notifications"
      >
        <Bell className="w-4 h-4" />
        {unread.length > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-teal-700 text-white font-mono text-[10px] font-semibold flex items-center justify-center tabular-nums">
            {unread.length > 9 ? '9+' : unread.length}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed sm:absolute right-4 sm:right-0 left-4 sm:left-auto top-16 sm:top-11 sm:w-96 z-50 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="font-display text-sm font-semibold text-slate-900">
              Notifications
            </span>
            <div className="flex items-center gap-2">
              {unread.length > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllRead()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800"
                >
                  <Check className="w-3.5 h-3.5" />
                  Mark all read
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-600">
              {pushStatus || 'Enable real-time FCM push alerts'}
            </span>
            <button
              type="button"
              onClick={() => void onEnablePush()}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0"
            >
              <BellRing className="w-3.5 h-3.5" />
              Enable Push
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500">
                No notifications yet. New tasks, chat messages, uploads, and payment updates will
                appear here.
              </div>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void markRead(n)}
                  className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${
                    !n.read ? 'bg-teal-50/40' : 'bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-xs font-semibold text-slate-900">{n.title}</span>
                    <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap tabular-nums">
                      {formatRelativeTime(n.createdAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 line-clamp-2">{n.body}</p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
