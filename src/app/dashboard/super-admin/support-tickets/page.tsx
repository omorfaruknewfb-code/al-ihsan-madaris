'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, query, orderBy, updateDoc, doc,
  addDoc, serverTimestamp
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  Ticket, Clock, CheckCircle, AlertCircle,
  User, Calendar, RefreshCw, Send, ChevronDown, ChevronUp
} from 'lucide-react';

interface SupportTicket {
  id: string;
  subject: string;
  description: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  userId: string;
  userName?: string;
  madrasahId?: string;
  madrasaName?: string;
  createdAt: { seconds: number } | string;
  updatedAt?: { seconds: number } | string;
  replies?: TicketReply[];
  resolvedAt?: { seconds: number } | string;
}

interface TicketReply {
  id: string;
  message: string;
  authorId: string;
  authorName: string;
  isAdmin: boolean;
  createdAt: { seconds: number } | string;
}

function formatDate(val: unknown): string {
  if (!val) return '—';
  if (typeof val === 'object' && val !== null && 'seconds' in (val as Record<string, unknown>)) {
    return new Date((val as { seconds: number }).seconds * 1000).toLocaleString('bn-BD');
  }
  return new Date(val as string).toLocaleString('bn-BD');
}

export default function SupportTicketsPage() {
  const t = useTranslations('superAdmin.supportTicketsPage');
  const tSA = useTranslations('superAdmin');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [fetching, setFetching] = useState(true);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [expandedTicket, setExpandedTicket] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replying, setReplying] = useState(true);

  const STATUS_CONFIG = {
    open:        { label: t('statusOpen'),        color: 'bg-blue-100 text-blue-700',     icon: <AlertCircle size={12} /> },
    in_progress: { label: t('statusInProgress'),  color: 'bg-yellow-100 text-yellow-700', icon: <Clock size={12} /> },
    resolved:    { label: t('statusResolved'),    color: 'bg-green-100 text-green-700',   icon: <CheckCircle size={12} /> },
    closed:      { label: t('statusClosed'),      color: 'bg-gray-100 text-gray-600',     icon: <CheckCircle size={12} /> },
  };

  const PRIORITY_CONFIG = {
    low:    { label: t('priorityLow'),    color: 'bg-gray-100 text-gray-600' },
    medium: { label: t('priorityMedium'), color: 'bg-blue-100 text-blue-700' },
    high:   { label: t('priorityHigh'),   color: 'bg-orange-100 text-orange-700' },
    urgent: { label: t('priorityUrgent'), color: 'bg-red-100 text-red-700' },
  };

  useEffect(() => {
    if (!loading && !hasRole('super_admin', 'platform_admin')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  const fetchTickets = useCallback(async () => {
    try {
      const q = query(collection(db, 'support_tickets'), orderBy('createdAt', 'desc'));
      const snap = await getDocs(q);
      setTickets(snap.docs.map(d => ({ id: d.id, ...d.data() } as SupportTicket)));
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    fetchTickets().catch(e => console.error(e));
  }, [fetchTickets]);

  const updateStatus = async (ticketId: string, status: SupportTicket['status']) => {
    try {
      await updateDoc(doc(db, 'support_tickets', ticketId), {
        status,
        updatedAt: serverTimestamp(),
        ...(status === 'resolved' ? { resolvedAt: serverTimestamp() } : {}),
      });
      setTickets(prev => prev.map(t => t.id === ticketId ? { ...t, status } : t));
    } catch (e) { console.error(e); }
  };

  const sendReply = async (ticketId: string) => {
    if (!replyText.trim() || !userData) return;
    try {
      const reply: Omit<TicketReply, 'id'> = {
        message: replyText.trim(),
        authorId: userData.id,
        authorName: userData.name,
        isAdmin: true,
        createdAt: new Date().toISOString(),
      };
      // Store reply in ticket's replies subcollection
      await addDoc(collection(db, 'support_tickets', ticketId, 'replies'), {
        ...reply,
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'support_tickets', ticketId), {
        status: 'in_progress',
        updatedAt: serverTimestamp(),
      });
      setReplyText('');
      setTickets(prev => prev.map(t =>
        t.id === ticketId ? { ...t, status: 'in_progress' } : t
      ));
    } catch (e) { console.error(e); }
    setReplying(false);
  };

  const filtered = filterStatus === 'all'
    ? tickets
    : tickets.filter(t => t.status === filterStatus);

  const counts = {
    open: tickets.filter(t => t.status === 'open').length,
    in_progress: tickets.filter(t => t.status === 'in_progress').length,
    resolved: tickets.filter(t => t.status === 'resolved').length,
  };

  if (loading || fetching) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center h-64">
          <div className="w-10 h-10 border-4 border-[#1B4F72] border-t-transparent rounded-full animate-spin" />
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{tSA('supportTickets')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('headerSubtitle')}</p>
          </div>
          <button
            onClick={fetchTickets}
            className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg hover:bg-[#154060] text-sm"
          >
            <RefreshCw size={14} /> {t('refresh')}
          </button>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-3 gap-4">
          {[
            { label: tSA('openTickets'), value: counts.open, color: 'text-blue-600', bg: 'bg-blue-50' },
            { label: t('inProgressLabel'), value: counts.in_progress, color: 'text-yellow-600', bg: 'bg-yellow-50' },
            { label: tSA('resolvedTickets'), value: counts.resolved, color: 'text-green-600', bg: 'bg-green-50' },
          ].map(s => (
            <div key={s.label} className={`${s.bg} rounded-xl p-4`}>
              <p className="text-sm text-gray-600">{s.label}</p>
              <p className={`text-3xl font-bold ${s.color} mt-1`}>{s.value}</p>
            </div>
          ))}
        </div>

        {/* Filter */}
        <div className="flex gap-2">
          {[
            { val: 'all', label: t('filterAll') },
            { val: 'open', label: t('statusOpen') },
            { val: 'in_progress', label: t('inProgressLabel') },
            { val: 'resolved', label: t('filterResolved') },
            { val: 'closed', label: t('statusClosed') },
          ].map(f => (
            <button
              key={f.val}
              onClick={() => setFilterStatus(f.val)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                filterStatus === f.val
                  ? 'bg-[#1B4F72] text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Tickets List */}
        {filtered.length === 0 ? (
          <EmptyState icon={Ticket} title={t('noTickets')} />
        ) : (
          <div className="space-y-3">
            {filtered.map(ticket => {
              const sc = STATUS_CONFIG[ticket.status] || STATUS_CONFIG.open;
              const pc = PRIORITY_CONFIG[ticket.priority] || PRIORITY_CONFIG.medium;
              const isExpanded = expandedTicket === ticket.id;

              return (
                <div key={ticket.id} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                  {/* Ticket Header */}
                  <div
                    className="p-4 cursor-pointer hover:bg-gray-50"
                    onClick={() => setExpandedTicket(isExpanded ? null : ticket.id)}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${sc.color}`}>
                            {sc.icon} {sc.label}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${pc.color}`}>
                            {pc.label}
                          </span>
                        </div>
                        <h3 className="font-semibold text-gray-900 truncate">{ticket.subject}</h3>
                        <div className="flex items-center gap-3 mt-1 text-xs text-gray-500">
                          <span className="flex items-center gap-1">
                            <User size={11} /> {ticket.userName || ticket.userId}
                          </span>
                          {ticket.madrasaName && (
                            <span>{ticket.madrasaName}</span>
                          )}
                          <span className="flex items-center gap-1">
                            <Calendar size={11} /> {formatDate(ticket.createdAt)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {/* Status Update */}
                        <select
                          value={ticket.status}
                          onChange={e => updateStatus(ticket.id, e.target.value as SupportTicket['status'])}
                          onClick={e => e.stopPropagation()}
                          className="text-xs border border-gray-200 rounded-lg px-2 py-1 bg-white"
                        >
                          <option value="open">{t('statusOpen')}</option>
                          <option value="in_progress">{t('inProgressLabel')}</option>
                          <option value="resolved">{t('filterResolved')}</option>
                          <option value="closed">{t('statusClosed')}</option>
                        </select>
                        {isExpanded ? <ChevronUp size={16} className="text-gray-400" /> : <ChevronDown size={16} className="text-gray-400" />}
                      </div>
                    </div>
                  </div>

                  {/* Expanded Content */}
                  {isExpanded && (
                    <div className="border-t border-gray-100 p-4 space-y-4">
                      <p className="text-sm text-gray-700 bg-gray-50 rounded-lg p-3">{ticket.description}</p>

                      {/* Reply Box */}
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-gray-700">{t('replyLabel')}</label>
                        <textarea
                          value={replyText}
                          onChange={e => setReplyText(e.target.value)}
                          rows={3}
                          className="w-full border border-gray-200 rounded-lg p-3 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-[#1B4F72]"
                          placeholder={t('replyPlaceholder')}
                        />
                        <button
                          onClick={() => sendReply(ticket.id)}
                          disabled={replying || !replyText.trim()}
                          className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm disabled:opacity-50"
                        >
                          <Send size={14} />
                          {replying ? t('sending') : t('sendReply')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
