import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable, type UploadTask } from 'firebase/storage';
import {
  ArrowLeft,
  Download,
  FileArchive,
  FileAudio,
  FileText,
  FileVideo,
  Image as ImageIcon,
  Paperclip,
  Search,
  Send,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { useAuth } from '../contexts/AuthContext';
import {
  db,
  formatReadableFirestoreError,
  handleFirestoreError,
  OperationType,
  storage,
} from '../lib/firebase';
import { dispatchNotificationEvent } from '../lib/notifications';
import {
  detectMediaKind,
  formatFileSize,
  formatRelativeTime,
  formatTimeShort,
  isPresenceActive,
  isSafeHttpUrl,
  MAX_UPLOAD_BYTES,
  sanitizeFileName,
} from '../lib/utils';
import type { ChatMessage, Conversation, DirectoryEntry, MediaKind, PresenceRecord } from '../types';

interface ChatViewProps {
  conversations: Conversation[];
  directory: DirectoryEntry[];
  presenceList: PresenceRecord[];
  initialUserId?: string | null;
  onClearInitialUser: () => void;
}

function messagePreviewText(kind: MediaKind, fileName: string): string {
  switch (kind) {
    case 'image':
      return `Image: ${fileName}`;
    case 'video':
      return `Video: ${fileName}`;
    case 'audio':
      return `Audio: ${fileName}`;
    case 'zip':
      return `ZIP Archive: ${fileName}`;
    default:
      return `File: ${fileName}`;
  }
}

export function ChatView({
  conversations,
  directory,
  presenceList,
  initialUserId,
  onClearInitialUser,
}: ChatViewProps) {
  const { user, profile, isAdmin } = useAuth();
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<{
    fileName: string;
    progress: number;
    kind: MediaKind;
  } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; name: string } | null>(null);

  const uploadTaskRef = useRef<UploadTask | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const presenceMap = useMemo(() => {
    const map = new Map<string, PresenceRecord>();
    for (const p of presenceList) map.set(p.uid, p);
    return map;
  }, [presenceList]);

  const ensureConversation = async (targetUserId: string, targetName: string, photoURL = '') => {
    const convRef = doc(db, 'conversations', targetUserId);
    const snap = await getDoc(convRef);
    if (!snap.exists()) {
      await setDoc(convRef, {
        userId: targetUserId,
        userName: targetName.slice(0, 120) || 'Member',
        userPhotoURL: photoURL.startsWith('https://') ? photoURL.slice(0, 1000) : '',
        lastMessage: '',
        lastMessageType: 'text',
        lastSenderId: '',
        unreadByAdmin: 0,
        unreadByUser: 0,
        lastMessageAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return targetUserId;
  };

  // Auto-open thread when coming from "Message" button or for regular users
  useEffect(() => {
    if (!user || !profile) return;

    if (!isAdmin) {
      void ensureConversation(user.uid, profile.displayName, profile.photoURL || '')
        .then((id) => setSelectedConvId(id))
        .catch((err) => setErrorMsg(formatReadableFirestoreError(err)));
      return;
    }

    if (initialUserId) {
      const target = directory.find((m) => m.uid === initialUserId);
      const name = target?.displayName || 'Member';
      void ensureConversation(initialUserId, name, target?.photoURL || '')
        .then((id) => {
          setSelectedConvId(id);
          onClearInitialUser();
        })
        .catch((err) => setErrorMsg(formatReadableFirestoreError(err)));
    } else if (!selectedConvId && conversations.length > 0) {
      setSelectedConvId(conversations[0].id);
    }
  }, [isAdmin, user, profile, initialUserId, directory, conversations.length]);

  // Listen to messages in active conversation (bounded to 60 latest)
  useEffect(() => {
    if (!selectedConvId || !user) {
      setMessages([]);
      return;
    }

    const q = query(
      collection(db, 'conversations', selectedConvId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: ChatMessage[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ChatMessage, 'id'>),
        }));
        setMessages(list);
      },
      (err) => {
        setErrorMsg(formatReadableFirestoreError(err));
      },
    );

    // Clear unread count for current viewer
    const conv = conversations.find((c) => c.id === selectedConvId);
    if (conv) {
      if (isAdmin && conv.unreadByAdmin > 0) {
        void updateDoc(doc(db, 'conversations', selectedConvId), {
          unreadByAdmin: 0,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else if (!isAdmin && conv.unreadByUser > 0) {
        void updateDoc(doc(db, 'conversations', selectedConvId), {
          unreadByUser: 0,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }

    return unsub;
  }, [selectedConvId, user?.uid, isAdmin]);

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedConvId]);

  const sendMessageRecord = async (payload: {
    type: 'text' | MediaKind;
    text: string;
    fileUrl?: string;
    fileName?: string;
    fileSize?: number;
    mimeType?: string;
  }) => {
    if (!user || !profile || !selectedConvId) return;
    const targetName =
      conversations.find((c) => c.id === selectedConvId)?.userName ||
      directory.find((d) => d.uid === selectedConvId)?.displayName ||
      profile.displayName;

    await ensureConversation(selectedConvId, targetName);

    const msgData: Record<string, unknown> = {
      conversationId: selectedConvId,
      senderId: user.uid,
      senderName: profile.displayName.slice(0, 120),
      senderRole: isAdmin ? 'admin' : 'user',
      type: payload.type,
      text: payload.text.slice(0, 4000),
      createdAt: serverTimestamp(),
    };

    if (payload.fileUrl) msgData.fileUrl = payload.fileUrl.slice(0, 2000);
    if (payload.fileName) msgData.fileName = payload.fileName.slice(0, 240);
    if (typeof payload.fileSize === 'number') msgData.fileSize = payload.fileSize;
    if (payload.mimeType) msgData.mimeType = payload.mimeType.slice(0, 160);

    try {
      await addDoc(collection(db, 'conversations', selectedConvId, 'messages'), msgData);
      await updateDoc(doc(db, 'conversations', selectedConvId), {
        lastMessage: payload.text.slice(0, 500) || (payload.fileName || 'Attachment').slice(0, 500),
        lastMessageType: payload.type,
        lastSenderId: user.uid,
        unreadByAdmin: isAdmin ? 0 : increment(1),
        unreadByUser: isAdmin ? increment(1) : 0,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const notifType = payload.type === 'text' ? 'chat_message' : 'file_uploaded';
      if (isAdmin && selectedConvId !== user.uid) {
        void dispatchNotificationEvent({
          recipientId: selectedConvId,
          senderName: profile.displayName,
          type: notifType,
          title: payload.type === 'text' ? `Message from ${profile.displayName}` : 'New File Shared',
          body: (payload.text || payload.fileName || 'New message').slice(0, 200),
          targetView: 'chat',
          entityId: selectedConvId,
        });
      } else if (!isAdmin) {
        const adminRecipients = directory.filter((m) => m.role === 'admin' && m.uid !== user.uid);
        for (const adm of adminRecipients.slice(0, 5)) {
          void dispatchNotificationEvent({
            recipientId: adm.uid,
            senderName: profile.displayName,
            type: notifType,
            title: payload.type === 'text' ? `Message from ${profile.displayName}` : 'New Media Upload',
            body: (payload.text || payload.fileName || 'New attachment').slice(0, 200),
            targetView: 'chat',
            entityId: selectedConvId,
          });
        }
      }
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
      handleFirestoreError(err, OperationType.CREATE, `conversations/${selectedConvId}/messages`);
    }
  };

  const handleSendText = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !selectedConvId || sending) return;
    setSending(true);
    setErrorMsg(null);
    setText('');
    try {
      await sendMessageRecord({ type: 'text', text: trimmed });
    } catch {
      setText(trimmed);
    } finally {
      setSending(false);
    }
  };

  const handleFileSelect = (file: File) => {
    if (!selectedConvId || !user) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg(`File exceeds the 50 MB limit (${formatFileSize(file.size)}).`);
      return;
    }

    setErrorMsg(null);
    const kind = detectMediaKind(file);
    const safeName = sanitizeFileName(file.name);
    const storagePath = `chat/${selectedConvId}/${Date.now()}_${safeName}`;
    const storageRef = ref(storage, storagePath);
    const uploadTask = uploadBytesResumable(storageRef, file, {
      contentType: file.type || 'application/octet-stream',
    });
    uploadTaskRef.current = uploadTask;

    setUploadState({ fileName: file.name, progress: 0, kind });

    uploadTask.on(
      'state_changed',
      (snap) => {
        const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
        setUploadState({ fileName: file.name, progress: pct, kind });
      },
      (err) => {
        uploadTaskRef.current = null;
        setUploadState(null);
        if (err.code !== 'storage/canceled') {
          setErrorMsg(`Upload failed: ${err.message}`);
        }
      },
      async () => {
        try {
          const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
          await sendMessageRecord({
            type: kind,
            text: messagePreviewText(kind, file.name),
            fileUrl: downloadUrl,
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type || 'application/octet-stream',
          });
        } catch (err) {
          setErrorMsg(formatReadableFirestoreError(err));
        } finally {
          uploadTaskRef.current = null;
          setUploadState(null);
        }
      },
    );
  };

  const cancelUpload = () => {
    uploadTaskRef.current?.cancel();
    uploadTaskRef.current = null;
    setUploadState(null);
  };

  // Merge existing conversations + non-admin directory members for admins
  const sidebarItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!isAdmin) return conversations;
    const convById = new Map<string, Conversation>();
    for (const c of conversations) convById.set(c.id, c);

    const combined: Array<{
      id: string;
      name: string;
      photoURL?: string;
      lastMessage: string;
      unread: number;
      presence?: PresenceRecord;
      lastMessageAt?: Conversation['lastMessageAt'];
    }> = [];

    for (const c of conversations) {
      combined.push({
        id: c.id,
        name: c.userName,
        photoURL: c.userPhotoURL,
        lastMessage: c.lastMessage || 'No messages yet',
        unread: c.unreadByAdmin,
        presence: presenceMap.get(c.userId),
        lastMessageAt: c.lastMessageAt,
      });
    }

    for (const member of directory) {
      if (member.uid === user?.uid || convById.has(member.uid)) continue;
      combined.push({
        id: member.uid,
        name: member.displayName,
        photoURL: member.photoURL,
        lastMessage: 'Start a conversation',
        unread: 0,
        presence: presenceMap.get(member.uid),
      });
    }

    if (!q) return combined;
    return combined.filter((item) => item.name.toLowerCase().includes(q));
  }, [isAdmin, conversations, directory, presenceMap, search, user?.uid]);

  const activeParticipant = useMemo(() => {
    if (!selectedConvId) return null;
    if (!isAdmin) {
      const onlineAdmin = presenceList.find(
        (p) => p.role === 'admin' && isPresenceActive(p.status, p.lastSeen),
      );
      return {
        name: 'Workspace Admin Team',
        subtitle: onlineAdmin ? 'Online · Replies in real time' : 'Offline · Messages delivered',
        online: Boolean(onlineAdmin),
        photoURL: onlineAdmin?.photoURL || '',
      };
    }
    const conv = conversations.find((c) => c.id === selectedConvId);
    const dir = directory.find((d) => d.uid === selectedConvId);
    const pres = presenceMap.get(selectedConvId);
    const online = pres ? isPresenceActive(pres.status, pres.lastSeen) : false;
    return {
      name: conv?.userName || dir?.displayName || 'Member',
      subtitle: online
        ? 'Online'
        : pres?.lastSeen
          ? `Last seen ${formatRelativeTime(pres.lastSeen)}`
          : 'Offline',
      online,
      photoURL: conv?.userPhotoURL || dir?.photoURL || '',
    };
  }, [selectedConvId, isAdmin, presenceList, conversations, directory, presenceMap]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex h-[calc(100vh-148px)] min-h-[540px]">
      {/* Left Conversations List (Admins see all members; users see Support/Admin thread) */}
      {isAdmin && (
        <aside
          className={`${
            selectedConvId ? 'hidden md:flex' : 'flex'
          } w-full md:w-80 border-r border-slate-200 flex-col shrink-0`}
        >
          <div className="p-3.5 border-b border-slate-200">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search freelancers..."
                className="w-full h-9 pl-9 pr-3 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {sidebarItems.length === 0 ? (
              <div className="px-4 py-12 text-center text-xs text-slate-500">
                No conversations yet. Users appear here once they sign in.
              </div>
            ) : (
              (
                sidebarItems as Array<{
                  id: string;
                  name: string;
                  photoURL?: string;
                  lastMessage: string;
                  unread: number;
                  presence?: PresenceRecord;
                  lastMessageAt?: Conversation['lastMessageAt'];
                }>
              ).map((item) => {
                const online = item.presence
                  ? isPresenceActive(item.presence.status, item.presence.lastSeen)
                  : false;
                const active = selectedConvId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={async () => {
                      await ensureConversation(item.id, item.name, item.photoURL || '');
                      setSelectedConvId(item.id);
                    }}
                    className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors ${
                      active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <Avatar
                      name={item.name}
                      photoURL={item.photoURL}
                      size="md"
                      presence={online ? 'online' : 'offline'}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900 truncate">
                          {item.name}
                        </span>
                        {item.lastMessageAt && (
                          <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                            {formatRelativeTime(item.lastMessageAt)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="text-xs text-slate-500 truncate">{item.lastMessage}</span>
                        {item.unread > 0 && (
                          <span className="px-1.5 py-0.5 text-[11px] font-mono font-semibold text-white bg-teal-700 rounded-full tabular-nums">
                            {item.unread}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Right Active Thread */}
      <section className="flex-1 flex flex-col min-w-0">
        {!selectedConvId || !activeParticipant ? (
          <div className="flex-1 flex items-center justify-center p-8 text-center">
            <div>
              <p className="text-sm font-medium text-slate-800">Select a conversation</p>
              <p className="text-xs text-slate-500 mt-1">
                Send text messages, images, videos, MP3 audio, ZIP archives, and project files.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <header className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-3 shrink-0">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setSelectedConvId(null)}
                  className="md:hidden p-1.5 text-slate-500 hover:text-slate-900 -ml-1.5"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
              )}
              <Avatar
                name={activeParticipant.name}
                photoURL={activeParticipant.photoURL}
                size="md"
                presence={activeParticipant.online ? 'online' : 'offline'}
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {activeParticipant.name}
                </div>
                <div
                  className={`text-xs ${
                    activeParticipant.online ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {activeParticipant.subtitle}
                </div>
              </div>
            </header>

            {errorMsg && (
              <div className="mx-5 mt-3 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-3">
                <span>{errorMsg}</span>
                <button type="button" onClick={() => setErrorMsg(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Messages Stream */}
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4 bg-slate-50/60">
              {messages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-center text-xs text-slate-500">
                  No messages yet. Start the conversation below or attach media files (up to 50
                  MB).
                </div>
              ) : (
                messages.map((msg) => {
                  const mine = msg.senderId === user?.uid;
                  const safeUrl = isSafeHttpUrl(msg.fileUrl) ? msg.fileUrl : undefined;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      <div className="text-[11px] text-slate-500 mb-1 px-1">
                        {msg.senderName} · {msg.senderRole === 'admin' ? 'Admin' : 'Freelancer'} ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatTimeShort(msg.createdAt)}
                        </span>
                      </div>

                      <div
                        className={`max-w-[85%] sm:max-w-[70%] rounded-xl overflow-hidden border ${
                          mine
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-white text-slate-900 border-slate-200'
                        }`}
                      >
                        {msg.type === 'text' && (
                          <div className="px-4 py-2.5 text-sm whitespace-pre-wrap break-words leading-relaxed">
                            {msg.text}
                          </div>
                        )}

                        {msg.type === 'image' && safeUrl && (
                          <div className="p-2">
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxUrl({ url: safeUrl, name: msg.fileName || 'Image' })
                              }
                              className="block rounded-lg overflow-hidden"
                            >
                              <img
                                src={safeUrl}
                                alt={msg.fileName || 'Chat image'}
                                referrerPolicy="no-referrer"
                                className="max-h-64 w-auto object-cover rounded-lg"
                              />
                            </button>
                            <div
                              className={`mt-2 px-1 flex items-center justify-between gap-4 text-xs ${
                                mine ? 'text-teal-50' : 'text-slate-600'
                              }`}
                            >
                              <span className="truncate">{msg.fileName}</span>
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 underline shrink-0"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Download
                              </a>
                            </div>
                          </div>
                        )}

                        {msg.type === 'video' && safeUrl && (
                          <div className="p-2">
                            <video
                              src={safeUrl}
                              controls
                              preload="metadata"
                              className="max-h-64 rounded-lg bg-slate-950 w-full"
                            />
                            <div
                              className={`mt-2 px-1 flex items-center justify-between gap-4 text-xs ${
                                mine ? 'text-teal-50' : 'text-slate-600'
                              }`}
                            >
                              <span className="truncate flex items-center gap-1.5">
                                <FileVideo className="w-3.5 h-3.5 shrink-0" />
                                {msg.fileName} · {formatFileSize(msg.fileSize)}
                              </span>
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline shrink-0"
                              >
                                Download
                              </a>
                            </div>
                          </div>
                        )}

                        {msg.type === 'audio' && safeUrl && (
                          <div className="p-3.5 min-w-[260px]">
                            <div
                              className={`flex items-center gap-2 text-xs font-medium mb-2 ${
                                mine ? 'text-teal-50' : 'text-slate-800'
                              }`}
                            >
                              <FileAudio className="w-4 h-4 shrink-0" />
                              <span className="truncate">{msg.fileName || 'Audio track'}</span>
                            </div>
                            <audio src={safeUrl} controls preload="metadata" className="w-full h-9" />
                            <div
                              className={`mt-2 flex items-center justify-between text-[11px] ${
                                mine ? 'text-teal-100' : 'text-slate-500'
                              }`}
                            >
                              <span className="font-mono tabular-nums">
                                {formatFileSize(msg.fileSize)}
                              </span>
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline"
                              >
                                Download MP3
                              </a>
                            </div>
                          </div>
                        )}

                        {(msg.type === 'zip' || msg.type === 'file') && safeUrl && (
                          <div className="px-4 py-3 flex items-center justify-between gap-4 min-w-[240px]">
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                                  mine
                                    ? 'bg-teal-600 text-white'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {msg.type === 'zip' ? (
                                  <FileArchive className="w-4 h-4" />
                                ) : (
                                  <FileText className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-medium truncate">
                                  {msg.fileName || 'Attachment'}
                                </div>
                                <div
                                  className={`text-xs font-mono tabular-nums ${
                                    mine ? 'text-teal-100' : 'text-slate-500'
                                  }`}
                                >
                                  {msg.type === 'zip' ? 'ZIP Archive' : 'Document'} ·{' '}
                                  {formatFileSize(msg.fileSize)}
                                </div>
                              </div>
                            </div>
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`p-2 rounded-lg shrink-0 ${
                                mine
                                  ? 'bg-teal-600 hover:bg-teal-500 text-white'
                                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                              }`}
                              title="Download file"
                            >
                              <Download className="w-4 h-4" />
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {/* Active Upload Progress Bar */}
            {uploadState && (
              <div className="px-5 py-3 border-t border-slate-200 bg-teal-50/70">
                <div className="flex items-center justify-between gap-3 text-xs text-slate-800 mb-1.5">
                  <span className="inline-flex items-center gap-2 truncate">
                    {uploadState.kind === 'image' && <ImageIcon className="w-4 h-4 text-teal-700" />}
                    {uploadState.kind === 'video' && <FileVideo className="w-4 h-4 text-teal-700" />}
                    {uploadState.kind === 'audio' && <FileAudio className="w-4 h-4 text-teal-700" />}
                    {uploadState.kind === 'zip' && <FileArchive className="w-4 h-4 text-teal-700" />}
                    {uploadState.kind === 'file' && <FileText className="w-4 h-4 text-teal-700" />}
                    <span className="truncate font-medium">Uploading {uploadState.fileName}</span>
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono tabular-nums">{uploadState.progress}%</span>
                    <button
                      type="button"
                      onClick={cancelUpload}
                      className="text-slate-500 hover:text-rose-600"
                      title="Cancel upload"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="h-1.5 bg-teal-200/70 rounded-full overflow-hidden">
                  <div
                    style={{ width: `${uploadState.progress}%` }}
                    className="h-full bg-teal-700 transition-all"
                  />
                </div>
              </div>
            )}

            {/* Composer */}
            <form
              onSubmit={handleSendText}
              className="px-4 py-3 border-t border-slate-200 bg-white flex items-center gap-2 shrink-0"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*,audio/*,.mp3,.zip,.rar,.7z,.tar,.gz,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.fig"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileSelect(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={Boolean(uploadState)}
                onClick={() => fileInputRef.current?.click()}
                className="h-10 w-10 flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:text-teal-700 hover:border-teal-300 transition-colors shrink-0 disabled:opacity-50"
                title="Attach image, video, MP3 audio, ZIP folder, or document"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              <input
                type="text"
                value={text}
                maxLength={4000}
                onChange={(e) => setText(e.target.value)}
                placeholder="Write a message or attach media, MP3, ZIP, or files..."
                className="flex-1 h-10 px-3.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-700 min-w-0"
              />

              <button
                type="submit"
                disabled={!text.trim() || sending}
                className="h-10 px-4 inline-flex items-center gap-1.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg transition-colors shrink-0 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          </>
        )}
      </section>

      {/* Lightbox Preview */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-6"
          onClick={() => setLightboxUrl(null)}
        >
          <div className="max-w-4xl w-full flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <div className="w-full flex items-center justify-between text-white text-sm">
              <span className="truncate">{lightboxUrl.name}</span>
              <div className="flex items-center gap-3">
                <a
                  href={lightboxUrl.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs underline"
                >
                  <Download className="w-4 h-4" />
                  Download
                </a>
                <button type="button" onClick={() => setLightboxUrl(null)}>
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <img
              src={lightboxUrl.url}
              alt={lightboxUrl.name}
              referrerPolicy="no-referrer"
              className="max-h-[80vh] w-auto rounded-lg"
            />
          </div>
        </div>
      )}
    </div>
  );
}
