import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { MessageSquare, Shield, ShieldOff, X } from 'lucide-react';
import { Avatar } from './Avatar';
import { useAuth } from '../contexts/AuthContext';
import { db, formatReadableFirestoreError } from '../lib/firebase';
import { formatRelativeTime, isPresenceActive } from '../lib/utils';
import type { DirectoryEntry, PresenceRecord, UserProfile } from '../types';

interface TeamViewProps {
  directory: DirectoryEntry[];
  presenceList: PresenceRecord[];
  onOpenChatWithUser: (userId: string) => void;
}

export function TeamView({ directory, presenceList, onOpenChatWithUser }: TeamViewProps) {
  const { user, profile, isAdmin } = useAuth();
  const [usersMap, setUsersMap] = useState<Map<string, UserProfile>>(new Map());
  const [adminIds, setAdminIds] = useState<Set<string>>(new Set());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), where('role', 'in', ['admin', 'user']), limit(100)),
      (snap) => {
        const next = new Map<string, UserProfile>();
        snap.docs.forEach((d) => {
          next.set(d.id, d.data() as UserProfile);
        });
        setUsersMap(next);
      },
      (err) => setErrorMsg(formatReadableFirestoreError(err)),
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(100)),
      (snap) => {
        const ids = new Set<string>();
        snap.docs.forEach((d) => ids.add(d.id));
        setAdminIds(ids);
      },
      (err) => setErrorMsg(formatReadableFirestoreError(err)),
    );

    return () => {
      unsubUsers();
      unsubAdmins();
    };
  }, [isAdmin]);

  const presenceMap = useMemo(() => {
    const map = new Map<string, PresenceRecord>();
    presenceList.forEach((p) => map.set(p.uid, p));
    return map;
  }, [presenceList]);

  const onlineCount = useMemo(
    () =>
      directory.filter((m) => {
        const p = presenceMap.get(m.uid);
        return p ? isPresenceActive(p.status, p.lastSeen) : false;
      }).length,
    [directory, presenceMap],
  );

  const handleToggleAdmin = async (member: DirectoryEntry, makeAdmin: boolean) => {
    if (!user || !profile || !isAdmin) return;
    if (member.uid === user.uid && !makeAdmin) {
      setErrorMsg('You cannot revoke your own admin role while signed in.');
      return;
    }
    setBusyUid(member.uid);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const targetProfile = usersMap.get(member.uid);
      if (makeAdmin) {
        await setDoc(doc(db, 'admins', member.uid), {
          uid: member.uid,
          email: (targetProfile?.email || `${member.uid}@workspace.local`).slice(0, 200),
          displayName: member.displayName.slice(0, 120),
          grantedBy: user.uid,
          createdAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'users', member.uid), {
          role: 'admin',
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'directory', member.uid), {
          role: 'admin',
          updatedAt: serverTimestamp(),
        });
        setStatusMsg(`${member.displayName} granted Admin access.`);
      } else {
        await deleteDoc(doc(db, 'admins', member.uid));
        await updateDoc(doc(db, 'users', member.uid), {
          role: 'user',
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'directory', member.uid), {
          role: 'user',
          updatedAt: serverTimestamp(),
        });
        setStatusMsg(`${member.displayName} moved to Freelancer role.`);
      }
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    } finally {
      setBusyUid(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <p className="text-sm font-medium text-slate-900">Admin access required</p>
        <p className="text-xs text-slate-500 mt-1">
          Only workspace administrators can manage roles and inspect team presence.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div
          role="alert"
          className="px-4 py-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800 flex items-center justify-between"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center justify-between">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Registered Accounts</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {directory.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Online Right Now</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {onlineCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Administrators</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {directory.filter((m) => m.role === 'admin' || adminIds.has(m.uid)).length}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 pl-5 pr-3">Member</th>
                <th className="py-3 px-3">Email</th>
                <th className="py-3 px-3">Role</th>
                <th className="py-3 px-3">Presence</th>
                <th className="py-3 px-3">Last Seen</th>
                <th className="py-3 pl-3 pr-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {directory.map((member) => {
                const pres = presenceMap.get(member.uid);
                const online = pres ? isPresenceActive(pres.status, pres.lastSeen) : false;
                const memberIsAdmin = member.role === 'admin' || adminIds.has(member.uid);
                const email = usersMap.get(member.uid)?.email || '—';

                return (
                  <tr key={member.uid} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3.5 pl-5 pr-3">
                      <div className="flex items-center gap-3">
                        <Avatar
                          name={member.displayName}
                          photoURL={member.photoURL}
                          size="sm"
                          presence={online ? 'online' : 'offline'}
                        />
                        <div>
                          <div className="font-medium text-slate-900">{member.displayName}</div>
                          <div className="text-xs text-slate-500">
                            {member.specialty || (memberIsAdmin ? 'Administrator' : 'Freelancer')}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-xs text-slate-600 font-mono">{email}</td>
                    <td className="py-3.5 px-3 text-xs font-medium text-slate-800 whitespace-nowrap">
                      {memberIsAdmin ? 'Admin' : 'Freelancer'}
                    </td>
                    <td
                      className={`py-3.5 px-3 text-xs font-medium whitespace-nowrap ${
                        online ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {online ? 'Online' : 'Offline'}
                    </td>
                    <td className="py-3.5 px-3 text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                      {pres?.lastSeen ? formatRelativeTime(pres.lastSeen) : '—'}
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenChatWithUser(member.uid)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Message
                        </button>
                        {member.uid !== user?.uid && (
                          <button
                            type="button"
                            disabled={busyUid === member.uid}
                            onClick={() => handleToggleAdmin(member, !memberIsAdmin)}
                            className={`inline-flex items-center gap-1 text-xs font-medium disabled:opacity-50 ${
                              memberIsAdmin
                                ? 'text-rose-600 hover:text-rose-700'
                                : 'text-slate-700 hover:text-slate-900'
                            }`}
                          >
                            {memberIsAdmin ? (
                              <>
                                <ShieldOff className="w-3.5 h-3.5" />
                                Revoke Admin
                              </>
                            ) : (
                              <>
                                <Shield className="w-3.5 h-3.5" />
                                Make Admin
                              </>
                            )}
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
      </div>
    </div>
  );
}
