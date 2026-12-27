import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import {
  Download,
  FileArchive,
  FileAudio,
  FileText,
  FileVideo,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Paperclip,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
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
  formatCurrency,
  isSafeHttpUrl,
  MAX_UPLOAD_BYTES,
  sanitizeFileName,
  TASK_PRIORITY_COLOR,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_COLOR,
  TASK_STATUS_LABEL,
} from '../lib/utils';
import type {
  Currency,
  DirectoryEntry,
  TaskAttachment,
  TaskItem,
  TaskPriority,
  TaskStatus,
} from '../types';

interface TasksViewProps {
  tasks: TaskItem[];
  directory: DirectoryEntry[];
  loading: boolean;
  createSignal: number;
}

const STATUS_OPTIONS: TaskStatus[] = ['open', 'in_progress', 'in_review', 'completed', 'cancelled'];
const PRIORITY_OPTIONS: TaskPriority[] = ['low', 'medium', 'high', 'urgent'];

function KindIcon({ kind }: { kind: TaskAttachment['kind'] }) {
  switch (kind) {
    case 'image':
      return <ImageIcon className="w-4 h-4 text-teal-700" />;
    case 'video':
      return <FileVideo className="w-4 h-4 text-slate-700" />;
    case 'audio':
      return <FileAudio className="w-4 h-4 text-amber-700" />;
    case 'zip':
      return <FileArchive className="w-4 h-4 text-slate-700" />;
    default:
      return <FileText className="w-4 h-4 text-slate-600" />;
  }
}

export function TasksView({ tasks, directory, loading, createSignal }: TasksViewProps) {
  const { user, profile, isAdmin } = useAuth();
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create / Edit drawer state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Design & Engineering');
  const [status, setStatus] = useState<TaskStatus>('open');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [budget, setBudget] = useState('');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [dueDate, setDueDate] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [saving, setSaving] = useState(false);

  // Selected task detail drawer (attachments & quick status actions)
  const [detailTask, setDetailTask] = useState<TaskItem | null>(null);
  const [attachments, setAttachments] = useState<TaskAttachment[]>([]);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const openCreateModal = () => {
    setEditingTask(null);
    setTitle('');
    setDescription('');
    setCategory('Development');
    setStatus('open');
    setPriority('medium');
    setBudget('250');
    setCurrency('USD');
    setDueDate('');
    setAssigneeId('');
    setErrorMsg(null);
    setEditorOpen(true);
  };

  useEffect(() => {
    if (createSignal > 0 && isAdmin) {
      openCreateModal();
    }
  }, [createSignal, isAdmin]);

  // Keep detailTask synced with live updates
  useEffect(() => {
    if (!detailTask) return;
    const latest = tasks.find((t) => t.id === detailTask.id);
    if (latest) {
      setDetailTask(latest);
    } else {
      setDetailTask(null);
    }
  }, [tasks, detailTask]);

  // Subscribe to task attachments when a task drawer is open
  useEffect(() => {
    if (!detailTask) {
      setAttachments([]);
      return;
    }
    const attQuery = query(
      collection(db, 'tasks', detailTask.id, 'attachments'),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const unsub = onSnapshot(
      attQuery,
      (snap) => {
        const items: TaskAttachment[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TaskAttachment, 'id'>),
        }));
        setAttachments(items);
      },
      (err) => {
        setErrorMsg(formatReadableFirestoreError(err));
      },
    );
    return unsub;
  }, [detailTask?.id]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((task) => {
      if (statusFilter !== 'all' && task.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
      if (!q) return true;
      return (
        task.title.toLowerCase().includes(q) ||
        task.category.toLowerCase().includes(q) ||
        task.assigneeName.toLowerCase().includes(q) ||
        task.description.toLowerCase().includes(q)
      );
    });
  }, [tasks, search, statusFilter, priorityFilter]);

  const openEditModal = (task: TaskItem) => {
    setEditingTask(task);
    setTitle(task.title);
    setDescription(task.description);
    setCategory(task.category);
    setStatus(task.status);
    setPriority(task.priority);
    setBudget(String(task.budget));
    setCurrency(task.currency);
    setDueDate(task.dueDate || '');
    setAssigneeId(task.assigneeId);
    setErrorMsg(null);
    setEditorOpen(true);
  };

  const handleSaveTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !isAdmin || saving) return;
    setSaving(true);
    setErrorMsg(null);

    const parsedBudget = Number(budget);
    if (!Number.isFinite(parsedBudget) || parsedBudget < 0) {
      setErrorMsg('Please enter a valid non-negative budget.');
      setSaving(false);
      return;
    }

    const assignee = directory.find((m) => m.uid === assigneeId);
    const payload = {
      title: title.trim().slice(0, 160),
      description: description.trim().slice(0, 4000),
      category: category.trim().slice(0, 80) || 'General',
      status,
      priority,
      budget: parsedBudget,
      currency,
      dueDate: dueDate.trim().slice(0, 32),
      assigneeId: assignee ? assignee.uid : '',
      assigneeName: assignee ? assignee.displayName.slice(0, 120) : '',
      updatedAt: serverTimestamp(),
    };

    try {
      if (editingTask) {
        await updateDoc(doc(db, 'tasks', editingTask.id), payload);
        if (assignee && assignee.uid !== user.uid) {
          void dispatchNotificationEvent({
            recipientId: assignee.uid,
            senderName: profile.displayName,
            type: 'task_updated',
            title: 'Task Updated',
            body: `${payload.title} was updated (${TASK_STATUS_LABEL[status]}).`,
            targetView: 'tasks',
            entityId: editingTask.id,
          });
        }
      } else {
        const created = await addDoc(collection(db, 'tasks'), {
          ...payload,
          createdBy: user.uid,
          createdByName: profile.displayName.slice(0, 120),
          createdAt: serverTimestamp(),
        });
        if (assignee && assignee.uid !== user.uid) {
          void dispatchNotificationEvent({
            recipientId: assignee.uid,
            senderName: profile.displayName,
            type: 'task_assigned',
            title: 'New Task Assigned',
            body: `${payload.title} (${formatCurrency(parsedBudget, currency)})`,
            targetView: 'tasks',
            entityId: created.id,
          });
        }
      }
      setEditorOpen(false);
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
      handleFirestoreError(
        err,
        editingTask ? OperationType.UPDATE : OperationType.CREATE,
        editingTask ? `tasks/${editingTask.id}` : 'tasks',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTask = async (task: TaskItem) => {
    if (!isAdmin) return;
    setErrorMsg(null);
    try {
      await deleteDoc(doc(db, 'tasks', task.id));
      if (detailTask?.id === task.id) setDetailTask(null);
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    }
  };

  const handleClaimTask = async (task: TaskItem) => {
    if (!user || !profile) return;
    setErrorMsg(null);
    try {
      await updateDoc(doc(db, 'tasks', task.id), {
        assigneeId: user.uid,
        assigneeName: profile.displayName.slice(0, 120),
        status: 'in_progress',
        updatedAt: serverTimestamp(),
      });
      if (task.createdBy && task.createdBy !== user.uid) {
        void dispatchNotificationEvent({
          recipientId: task.createdBy,
          senderName: profile.displayName,
          type: 'task_updated',
          title: 'Task Claimed',
          body: `${profile.displayName} started working on ${task.title}.`,
          targetView: 'tasks',
          entityId: task.id,
        });
      }
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    }
  };

  const handleStatusTransition = async (task: TaskItem, nextStatus: TaskStatus) => {
    if (!user || !profile) return;
    setErrorMsg(null);
    try {
      await updateDoc(doc(db, 'tasks', task.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      const notifyUid = isAdmin ? task.assigneeId : task.createdBy;
      if (notifyUid && notifyUid !== user.uid) {
        void dispatchNotificationEvent({
          recipientId: notifyUid,
          senderName: profile.displayName,
          type: 'task_updated',
          title: `Task ${TASK_STATUS_LABEL[nextStatus]}`,
          body: `${task.title} moved to ${TASK_STATUS_LABEL[nextStatus]}.`,
          targetView: 'tasks',
          entityId: task.id,
        });
      }
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    }
  };

  const handleUploadDeliverable = (file: File) => {
    if (!detailTask || !user || !profile) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg(`File exceeds the 50 MB upload limit (${formatFileSize(file.size)}).`);
      return;
    }
    setErrorMsg(null);
    const safeName = sanitizeFileName(file.name);
    const storagePath = `tasks/${detailTask.id}/${Date.now()}_${safeName}`;
    const storageRef = ref(storage, storagePath);
    const task = uploadBytesResumable(storageRef, file, {
      contentType: file.type || 'application/octet-stream',
    });

    setUploadPct(0);
    task.on(
      'state_changed',
      (snap) => {
        setUploadPct(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
      },
      (err) => {
        setUploadPct(null);
        setErrorMsg(`Upload failed: ${err.message}`);
      },
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          await addDoc(collection(db, 'tasks', detailTask.id, 'attachments'), {
            taskId: detailTask.id,
            uploaderId: user.uid,
            uploaderName: profile.displayName.slice(0, 120),
            fileName: file.name.slice(0, 240),
            fileUrl: url,
            fileSize: file.size,
            mimeType: (file.type || 'application/octet-stream').slice(0, 160),
            kind: detectMediaKind(file),
            createdAt: serverTimestamp(),
          });
          const recipient = isAdmin ? detailTask.assigneeId : detailTask.createdBy;
          if (recipient && recipient !== user.uid) {
            void dispatchNotificationEvent({
              recipientId: recipient,
              senderName: profile.displayName,
              type: 'file_uploaded',
              title: 'Deliverable Uploaded',
              body: `${profile.displayName} uploaded ${file.name} on ${detailTask.title}.`,
              targetView: 'tasks',
              entityId: detailTask.id,
            });
          }
        } catch (err) {
          setErrorMsg(formatReadableFirestoreError(err));
        } finally {
          setUploadPct(null);
        }
      },
    );
  };

  const handleDeleteAttachment = async (att: TaskAttachment) => {
    if (!detailTask) return;
    try {
      await deleteDoc(doc(db, 'tasks', detailTask.id, 'attachments', att.id));
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err));
    }
  };

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div
          role="alert"
          className="px-4 py-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800 flex items-center justify-between gap-4"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks..."
              className="h-9 pl-9 pr-3 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 w-56"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg overflow-x-auto">
            {(['all', ...STATUS_OPTIONS] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'all' ? 'All' : TASK_STATUS_LABEL[st]}
              </button>
            ))}
          </div>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | TaskPriority)}
            className="h-9 px-2.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-teal-700"
          >
            <option value="all">All Priorities</option>
            {PRIORITY_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {TASK_PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
              title="List view"
            >
              <List className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'board' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
              title="Board view"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={openCreateModal}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Task
            </button>
          )}
        </div>
      </div>

      {/* Empty / Loading / Content */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading tasks from Firestore...
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center">
          <p className="text-sm font-medium text-slate-900">
            {tasks.length === 0 ? 'No tasks in this workspace yet' : 'No matching tasks found'}
          </p>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            {tasks.length === 0
              ? isAdmin
                ? 'Start by creating a task with budget, due date, and assignee.'
                : 'Once an admin publishes or assigns tasks, they will sync here automatically.'
              : 'Try adjusting your search or filter selections.'}
          </p>
          {isAdmin && tasks.length === 0 && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              Create First Task
            </button>
          )}
        </div>
      ) : viewMode === 'list' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-3 pl-5 pr-3">Task</th>
                  <th className="py-3 px-3">Assignee</th>
                  <th className="py-3 px-3">Priority</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Due</th>
                  <th className="py-3 px-3 text-right">Budget</th>
                  <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredTasks.map((task) => {
                  const canClaim = !isAdmin && task.status === 'open' && !task.assigneeId;
                  return (
                    <tr
                      key={task.id}
                      onClick={() => setDetailTask(task)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 pl-5 pr-3">
                        <div className="font-medium text-slate-900">{task.title}</div>
                        <div className="text-xs text-slate-500 mt-0.5">{task.category}</div>
                      </td>
                      <td className="py-3.5 px-3 text-xs text-slate-700 whitespace-nowrap">
                        {task.assigneeName || 'Unassigned'}
                      </td>
                      <td
                        className={`py-3.5 px-3 text-xs font-medium whitespace-nowrap ${TASK_PRIORITY_COLOR[task.priority]}`}
                      >
                        {TASK_PRIORITY_LABEL[task.priority]}
                      </td>
                      <td
                        className={`py-3.5 px-3 text-xs font-medium whitespace-nowrap ${TASK_STATUS_COLOR[task.status]}`}
                      >
                        {TASK_STATUS_LABEL[task.status]}
                      </td>
                      <td className="py-3.5 px-3 text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                        {task.dueDate || '—'}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrency(task.budget, task.currency)}
                      </td>
                      <td
                        className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isAdmin ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditModal(task)}
                              className="text-xs font-medium text-teal-700 hover:text-teal-800"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteTask(task)}
                              className="text-xs text-rose-600 hover:text-rose-700"
                              title="Delete task"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : canClaim ? (
                          <button
                            type="button"
                            onClick={() => handleClaimTask(task)}
                            className="text-xs font-medium text-teal-700 hover:text-teal-800"
                          >
                            Claim
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setDetailTask(task)}
                            className="text-xs text-slate-500 hover:text-slate-900"
                          >
                            Open
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {(['open', 'in_progress', 'in_review', 'completed'] as TaskStatus[]).map((col) => {
            const colTasks = filteredTasks.filter((t) => t.status === col);
            return (
              <div key={col} className="bg-slate-100/70 border border-slate-200 rounded-xl p-3">
                <div className="flex items-center justify-between px-1 mb-3">
                  <span className="text-xs font-semibold text-slate-700">
                    {TASK_STATUS_LABEL[col]}
                  </span>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    {colTasks.length}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {colTasks.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => setDetailTask(task)}
                      className="w-full text-left bg-white border border-slate-200 hover:border-slate-300 rounded-lg p-3.5 transition-colors"
                    >
                      <div className="text-xs text-slate-500">
                        {task.category} ·{' '}
                        <span className={TASK_PRIORITY_COLOR[task.priority]}>
                          {TASK_PRIORITY_LABEL[task.priority]}
                        </span>
                      </div>
                      <div className="mt-1 text-sm font-medium text-slate-900 line-clamp-2">
                        {task.title}
                      </div>
                      <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                        <span className="truncate max-w-[120px]">
                          {task.assigneeName || 'Unassigned'}
                        </span>
                        <span className="font-mono font-medium text-slate-900 tabular-nums">
                          {formatCurrency(task.budget, task.currency)}
                        </span>
                      </div>
                    </button>
                  ))}
                  {colTasks.length === 0 && (
                    <div className="py-6 text-center text-xs text-slate-400">No tasks</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Task Detail Drawer */}
      {detailTask && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
          <div className="w-full max-w-lg bg-white h-full border-l border-slate-200 flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs text-slate-500">
                  {detailTask.category} ·{' '}
                  <span className={TASK_PRIORITY_COLOR[detailTask.priority]}>
                    {TASK_PRIORITY_LABEL[detailTask.priority]} Priority
                  </span>
                </div>
                <h3 className="mt-1 font-display text-lg font-semibold text-slate-900 break-words">
                  {detailTask.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailTask(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              <div className="grid grid-cols-2 gap-4 text-xs pb-5 border-b border-slate-100">
                <div>
                  <div className="text-slate-500">Budget</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                    {formatCurrency(detailTask.budget, detailTask.currency)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Due Date</div>
                  <div className="mt-1 font-mono text-sm text-slate-900 tabular-nums">
                    {detailTask.dueDate || 'Not set'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Assignee</div>
                  <div className="mt-1 text-sm text-slate-900">
                    {detailTask.assigneeName || 'Unassigned'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Current Status</div>
                  <div className={`mt-1 text-sm font-medium ${TASK_STATUS_COLOR[detailTask.status]}`}>
                    {TASK_STATUS_LABEL[detailTask.status]}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-700 mb-2">Brief & Scope</h4>
                <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                  {detailTask.description || 'No description provided.'}
                </p>
              </div>

              {/* Workflow Actions */}
              <div className="pt-4 border-t border-slate-100">
                <h4 className="text-xs font-semibold text-slate-700 mb-2.5">Update Status</h4>
                <div className="flex flex-wrap gap-2">
                  {isAdmin ? (
                    STATUS_OPTIONS.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleStatusTransition(detailTask, st)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          detailTask.status === st
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {TASK_STATUS_LABEL[st]}
                      </button>
                    ))
                  ) : detailTask.status === 'open' && !detailTask.assigneeId ? (
                    <button
                      type="button"
                      onClick={() => handleClaimTask(detailTask)}
                      className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      Claim Task & Start Work
                    </button>
                  ) : detailTask.assigneeId === user?.uid &&
                    detailTask.status !== 'completed' &&
                    detailTask.status !== 'cancelled' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleStatusTransition(detailTask, 'in_progress')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                          detailTask.status === 'in_progress'
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        In Progress
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusTransition(detailTask, 'in_review')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                          detailTask.status === 'in_review'
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        Submit for Review
                      </button>
                    </>
                  ) : (
                    <span className="text-xs text-slate-500">
                      This task is currently {TASK_STATUS_LABEL[detailTask.status].toLowerCase()}.
                    </span>
                  )}
                </div>
              </div>

              {/* Deliverables & Attachments */}
              <div className="pt-4 border-t border-slate-100">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-semibold text-slate-700">
                    Deliverables & Files ({attachments.length})
                  </h4>
                  {(isAdmin || detailTask.assigneeId === user?.uid) && (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadDeliverable(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadPct !== null}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:text-teal-800 disabled:opacity-50"
                      >
                        <Paperclip className="w-3.5 h-3.5" />
                        Upload File
                      </button>
                    </>
                  )}
                </div>

                {uploadPct !== null && (
                  <div className="mb-3">
                    <div className="flex justify-between text-xs text-slate-600 mb-1">
                      <span>Uploading to Firebase Storage...</span>
                      <span className="font-mono tabular-nums">{uploadPct}%</span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${uploadPct}%` }}
                        className="h-full bg-teal-600 transition-all"
                      />
                    </div>
                  </div>
                )}

                {attachments.length === 0 ? (
                  <p className="text-xs text-slate-400">No files attached yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                    {attachments.map((att) => (
                      <li
                        key={att.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <KindIcon kind={att.kind} />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-900 truncate">
                              {att.fileName}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {formatFileSize(att.fileSize)} · {att.uploaderName}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {isSafeHttpUrl(att.fileUrl) && (
                            <a
                              href={att.fileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1 text-slate-500 hover:text-teal-700"
                              title="Download file"
                            >
                              <Download className="w-4 h-4" />
                            </a>
                          )}
                          {(isAdmin || att.uploaderId === user?.uid) && (
                            <button
                              type="button"
                              onClick={() => handleDeleteAttachment(att)}
                              className="p-1 text-slate-400 hover:text-rose-600"
                              title="Remove file"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {isAdmin && (
              <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => handleDeleteTask(detailTask)}
                  className="text-xs font-medium text-rose-600 hover:text-rose-700"
                >
                  Delete Task
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = detailTask;
                    setDetailTask(null);
                    openEditModal(target);
                  }}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  Edit Task
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Admin Task Create / Edit Modal */}
      {editorOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {editingTask ? 'Edit Task' : 'Create Task'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTask} className="overflow-y-auto px-6 py-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Task Title</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Landing page responsive redesign"
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description & Deliverables
                </label>
                <textarea
                  rows={4}
                  maxLength={4000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Outline scope, requirements, and acceptance criteria..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assignee</label>
                  <select
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    <option value="">Unassigned (Open to claim)</option>
                    {directory.map((member) => (
                      <option key={member.uid} value={member.uid}>
                        {member.displayName} ({member.role === 'admin' ? 'Admin' : 'Freelancer'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TaskStatus)}
                    className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {TASK_STATUS_LABEL[st]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriority)}
                    className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                  >
                    {PRIORITY_OPTIONS.map((p) => (
                      <option key={p} value={p}>
                        {TASK_PRIORITY_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Budget</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    className="w-full h-10 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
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
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingTask ? 'Save Changes' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
