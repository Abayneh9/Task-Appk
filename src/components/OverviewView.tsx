import { ArrowUpRight, CheckSquare, CreditCard, MessageSquare, Users } from 'lucide-react';
import { Avatar } from './Avatar';
import {
  formatCurrency,
  formatRelativeTime,
  isPresenceActive,
  TASK_PRIORITY_COLOR,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_COLOR,
  TASK_STATUS_LABEL,
} from '../lib/utils';
import type { AppView, PaymentRecord, PresenceRecord, TaskItem, TaskStatus } from '../types';

interface OverviewViewProps {
  isAdmin: boolean;
  tasks: TaskItem[];
  payments: PaymentRecord[];
  presenceList: PresenceRecord[];
  unreadMessages: number;
  loading: boolean;
  onNavigate: (view: AppView) => void;
  onCreateTask: () => void;
  onOpenChatWithUser: (userId: string) => void;
}

const STATUS_BAR_COLOR: Record<TaskStatus, string> = {
  open: 'bg-slate-400',
  in_progress: 'bg-teal-600',
  in_review: 'bg-amber-500',
  completed: 'bg-emerald-600',
  cancelled: 'bg-rose-500',
};

export function OverviewView({
  isAdmin,
  tasks,
  payments,
  presenceList,
  unreadMessages,
  loading,
  onNavigate,
  onCreateTask,
  onOpenChatWithUser,
}: OverviewViewProps) {
  const activeTasks = tasks.filter(
    (t) => t.status === 'open' || t.status === 'in_progress' || t.status === 'in_review',
  );
  const completedTasks = tasks.filter((t) => t.status === 'completed');

  const usdCompleted = payments
    .filter((p) => p.status === 'completed' && p.currency === 'USD')
    .reduce((acc, p) => acc + p.amount, 0);
  const etbCompleted = payments
    .filter((p) => p.status === 'completed' && p.currency === 'ETB')
    .reduce((acc, p) => acc + p.amount, 0);
  const pendingPaymentsCount = payments.filter(
    (p) => p.status === 'pending' || p.status === 'processing',
  ).length;

  const onlineMembers = presenceList.filter((p) => isPresenceActive(p.status, p.lastSeen));

  const statusCounts: Record<TaskStatus, number> = {
    open: tasks.filter((t) => t.status === 'open').length,
    in_progress: tasks.filter((t) => t.status === 'in_progress').length,
    in_review: tasks.filter((t) => t.status === 'in_review').length,
    completed: completedTasks.length,
    cancelled: tasks.filter((t) => t.status === 'cancelled').length,
  };

  const recentTasks = [...tasks].slice(0, 6);

  return (
    <div className="space-y-8">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('tasks')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors group"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Active Tasks</span>
            <CheckSquare className="w-4 h-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <div className="mt-3 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : activeTasks.length}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {completedTasks.length} completed · {tasks.length} total
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('payments')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors group"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Settled Volume (USD)</span>
            <CreditCard className="w-4 h-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <div className="mt-3 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : formatCurrency(usdCompleted, 'USD')}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {etbCompleted > 0 ? `${formatCurrency(etbCompleted, 'ETB')} · ` : ''}
            {pendingPaymentsCount} open invoices
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('chat')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors group"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Unread Messages</span>
            <MessageSquare className="w-4 h-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <div className="mt-3 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : unreadMessages}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Direct real-time media threads</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate(isAdmin ? 'team' : 'chat')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors group"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Online Now</span>
            <Users className="w-4 h-4 text-slate-400 group-hover:text-teal-700 transition-colors" />
          </div>
          <div className="mt-3 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : onlineMembers.length}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {presenceList.length} registered members
          </div>
        </button>
      </section>

      {/* Main Split: Recent Tasks & Live Presence */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Task Pipeline
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live breakdown and latest assignments from Firestore
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0"
            >
              View all
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Segmented Distribution Bar */}
          <div className="px-6 py-4 border-b border-slate-100">
            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
              {tasks.length > 0 &&
                (Object.keys(statusCounts) as TaskStatus[]).map((status) => {
                  const count = statusCounts[status];
                  if (count === 0) return null;
                  const pct = (count / tasks.length) * 100;
                  return (
                    <div
                      key={status}
                      style={{ width: `${pct}%` }}
                      className={`${STATUS_BAR_COLOR[status]} h-full transition-all duration-300`}
                      title={`${TASK_STATUS_LABEL[status]}: ${count}`}
                    />
                  );
                })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600 tabular-nums">
              {(Object.keys(statusCounts) as TaskStatus[]).map((status) => (
                <span key={status} className="inline-flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${STATUS_BAR_COLOR[status]}`} />
                  <span>{TASK_STATUS_LABEL[status]}</span>
                  <span className="font-mono text-slate-900 font-medium">
                    {statusCounts[status]}
                  </span>
                </span>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="divide-y divide-slate-100">
              {[0, 1, 2].map((i) => (
                <div key={i} className="px-6 py-4 flex items-center justify-between gap-4">
                  <div className="h-4 w-56 bg-slate-100 rounded animate-pulse" />
                  <div className="h-4 w-24 bg-slate-100 rounded animate-pulse" />
                </div>
              ))}
            </div>
          ) : recentTasks.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-sm font-medium text-slate-800">No tasks created yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                {isAdmin
                  ? 'Create your first freelance task to assign work, track deliverables, and link invoices.'
                  : 'Tasks assigned to you or opened for claiming will appear here in real time.'}
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={onCreateTask}
                  className="mt-4 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                >
                  Create First Task
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                    <th className="py-3 pl-6 pr-3">Task</th>
                    <th className="py-3 px-3">Assignee</th>
                    <th className="py-3 px-3">Priority</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 pl-3 pr-6 text-right">Budget</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {recentTasks.map((task) => (
                    <tr
                      key={task.id}
                      onClick={() => onNavigate('tasks')}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 pl-6 pr-3">
                        <div className="font-medium text-slate-900 truncate max-w-[260px]">
                          {task.title}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">{task.category}</div>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-700 whitespace-nowrap">
                        {task.assigneeName || 'Unassigned'}
                      </td>
                      <td
                        className={`py-3 px-3 text-xs font-medium whitespace-nowrap ${TASK_PRIORITY_COLOR[task.priority]}`}
                      >
                        {TASK_PRIORITY_LABEL[task.priority]}
                      </td>
                      <td
                        className={`py-3 px-3 text-xs font-medium whitespace-nowrap ${TASK_STATUS_COLOR[task.status]}`}
                      >
                        {TASK_STATUS_LABEL[task.status]}
                      </td>
                      <td className="py-3 pl-3 pr-6 text-right font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrency(task.budget, task.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Live Presence Directory */}
        <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Live Presence
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {onlineMembers.length} online · {presenceList.length} total
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('team')}
                className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0"
              >
                Manage
              </button>
            )}
          </div>

          {presenceList.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500">
              Members appear here once they sign in.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {[...presenceList]
                .sort((a, b) => {
                  const aOn = isPresenceActive(a.status, a.lastSeen) ? 1 : 0;
                  const bOn = isPresenceActive(b.status, b.lastSeen) ? 1 : 0;
                  return bOn - aOn;
                })
                .slice(0, 7)
                .map((member) => {
                  const online = isPresenceActive(member.status, member.lastSeen);
                  return (
                    <li
                      key={member.uid}
                      className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          name={member.displayName}
                          photoURL={member.photoURL}
                          size="sm"
                          presence={online ? 'online' : 'offline'}
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">
                            {member.displayName}
                          </div>
                          <div className="text-xs text-slate-500">
                            {member.role === 'admin' ? 'Admin' : 'Freelancer'} ·{' '}
                            <span className={online ? 'text-emerald-700 font-medium' : ''}>
                              {online ? 'Online' : formatRelativeTime(member.lastSeen)}
                            </span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenChatWithUser(member.uid)}
                        className="p-1.5 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors shrink-0"
                        title={`Message ${member.displayName}`}
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>
                    </li>
                  );
                })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
