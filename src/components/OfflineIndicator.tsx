import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium shadow-sm"
    >
      <WifiOff className="w-3.5 h-3.5" />
      Offline Mode — Cached view active
    </div>
  );
}
