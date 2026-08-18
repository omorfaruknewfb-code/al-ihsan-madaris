'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, query, orderBy, limit, startAfter,
  QueryDocumentSnapshot, DocumentData, where, Timestamp
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  Shield, Search,
  Download, Filter, AlertTriangle, CheckCircle,
  Edit, Trash2, Plus, LogIn, LogOut
} from 'lucide-react';

interface AuditLog {
  id: string;
  action: string;
  collection: string;
  docId?: string;
  userId: string;
  userName?: string;
  userRole?: string;
  madrasahId?: string;
  madrasaName?: string;
  ipAddress?: string;
  device?: string;
  details?: Record<string, unknown>;
  createdAt: Timestamp | { seconds: number } | string;
  severity: 'info' | 'warning' | 'critical';
}

function formatDate(val: unknown): string {
  if (!val) return '—';
  if (val instanceof Timestamp) return val.toDate().toLocaleString('bn-BD');
  if (typeof val === 'object' && val !== null && 'seconds' in (val as Record<string, unknown>)) {
    return new Date((val as { seconds: number }).seconds * 1000).toLocaleString('bn-BD');
  }
  return new Date(val as string).toLocaleString('bn-BD');
}

const PAGE_SIZE = 50;

export default function AuditLogPage() {
  const t = useTranslations('superAdmin.auditLogPage');
  const { loading, hasRole } = useAuth();

  const ACTION_CONFIG: Record<string, { label: string; icon: React.ReactNode; color: string }> = {
    create:          { label: t('actions.create'),        icon: <Plus size={12} />,       color: 'text-green-600 bg-green-50' },
    update:          { label: t('actions.update'),        icon: <Edit size={12} />,       color: 'text-blue-600 bg-blue-50' },
    soft_delete:     { label: t('actions.soft_delete'),   icon: <Trash2 size={12} />,     color: 'text-orange-600 bg-orange-50' },
    hard_delete:     { label: t('actions.hard_delete'),   icon: <Trash2 size={12} />,     color: 'text-red-600 bg-red-50' },
    login:           { label: t('actions.login'),         icon: <LogIn size={12} />,      color: 'text-indigo-600 bg-indigo-50' },
    logout:          { label: t('actions.logout'),        icon: <LogOut size={12} />,     color: 'text-gray-600 bg-gray-50' },
    login_failed:    { label: t('actions.login_failed'),  icon: <AlertTriangle size={12} />, color: 'text-red-600 bg-red-50' },
    export:          { label: t('actions.export'),        icon: <Download size={12} />,  color: 'text-purple-600 bg-purple-50' },
    void:            { label: 'Void',                     icon: <AlertTriangle size={12} />, color: 'text-orange-600 bg-orange-50' },
    approve:         { label: t('actions.approve'),        icon: <CheckCircle size={12} />, color: 'text-green-600 bg-green-50' },
    publish:         { label: t('actions.publish'),        icon: <CheckCircle size={12} />, color: 'text-blue-600 bg-blue-50' },
  };
  const router = useRouter();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [fetching, setFetching] = useState(true);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [searchUser, setSearchUser] = useState('');
  const [filterAction, setFilterAction] = useState('all');
  const [filterSeverity, setFilterSeverity] = useState('all');
  const [activeColl, setActiveColl] = useState<'platform_audit_logs' | 'audit_logs'>('platform_audit_logs');

  useEffect(() => {
    if (!loading && !hasRole('super_admin', 'platform_admin')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  const fetchLogs = useCallback(async (after?: QueryDocumentSnapshot<DocumentData>) => {
    try {
      // Blueprint v1.0 R11: Audit Log কেউ Delete করতে পারবে না
      // We only read — never allow delete in this UI
      const constraints: Parameters<typeof query>[1][] = [
        orderBy('createdAt', 'desc'),
        limit(PAGE_SIZE + 1),
      ];
      if (after) constraints.push(startAfter(after));
      if (filterAction !== 'all') constraints.push(where('action', '==', filterAction));
      if (filterSeverity !== 'all') constraints.push(where('severity', '==', filterSeverity));

      const q = query(collection(db, activeColl), ...constraints);
      const snap = await getDocs(q);
      const docs = snap.docs;
      setHasMore(docs.length > PAGE_SIZE);
      const items = docs.slice(0, PAGE_SIZE).map(d => ({ id: d.id, ...d.data() } as AuditLog));
      if (after) {
        setLogs(prev => [...prev, ...items]);
      } else {
        setLogs(items);
      }
      setLastDoc(docs[PAGE_SIZE - 1] || null);
    } finally {
      setFetching(false);
    }
  }, [activeColl, filterAction, filterSeverity]);

  useEffect(() => {
    // fetchLogs() (after ছাড়া) নিজেই setLogs(items) দিয়ে replace করে —
    // আলাদা করে setLogs([]) রিসেট দরকার নেই
    fetchLogs().catch(e => console.error(e));
  }, [fetchLogs]);

  const filtered = searchUser
    ? logs.filter(l =>
        l.userName?.toLowerCase().includes(searchUser.toLowerCase()) ||
        l.userId?.toLowerCase().includes(searchUser.toLowerCase())
      )
    : logs;

  if (loading) {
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
            <h1 className="text-2xl font-bold text-gray-900">Audit Log</h1>
            <p className="text-sm text-gray-500 mt-1 flex items-center gap-1">
              <Shield size={14} className="text-red-500" />
              {t('noDeleteWarning')}
            </p>
          </div>
        </div>

        {/* Collection Toggle */}
        <div className="flex gap-2">
          {[
            { val: 'platform_audit_logs' as const, label: t('platformLogsTab') },
            { val: 'audit_logs' as const, label: t('madrasaLogsTab') },
          ].map(c => (
            <button
              key={c.val}
              onClick={() => setActiveColl(c.val)}
              className={`px-4 py-2 rounded-lg text-sm font-medium ${
                activeColl === c.val
                  ? 'bg-[#1B4F72] text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Filters */}
        <div className="flex gap-3 flex-wrap">
          <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-lg px-3 py-2">
            <Search size={14} className="text-gray-400" />
            <input
              value={searchUser}
              onChange={e => setSearchUser(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="text-sm outline-none w-48"
            />
          </div>
          <div className="flex items-center gap-2">
            <Filter size={14} className="text-gray-400" />
            <select
              value={filterAction}
              onChange={e => setFilterAction(e.target.value)}
              className="text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white"
            >
              <option value="all">{t('allActions')}</option>
              {Object.entries(ACTION_CONFIG).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
          </div>
          <select
            value={filterSeverity}
            onChange={e => setFilterSeverity(e.target.value)}
            className="text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white"
          >
            <option value="all">{t('allSeverity')}</option>
            <option value="info">Info</option>
            <option value="warning">Warning</option>
            <option value="critical">Critical</option>
          </select>
        </div>

        {/* Log Table */}
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium sticky left-0 z-10 bg-gray-50">{t('table.dateTime')}</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">Action</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">Collection</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">{t('table.user')}</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">{t('table.role')}</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">{t('table.madrasa')}</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {fetching && logs.length === 0 ? (
                  [...Array(8)].map((_, i) => (
                    <tr key={i}>
                      {[...Array(7)].map((__, j) => (
                        <td key={j} className="px-4 py-3">
                          <Skeleton height="h-4" rounded="rounded" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-0">
                      <EmptyState title={t('noLogs')} compact />
                    </td>
                  </tr>
                ) : filtered.map(log => {
                  const ac = ACTION_CONFIG[log.action] || { label: log.action, icon: null, color: 'text-gray-600 bg-gray-50' };
                  return (
                    <tr key={log.id} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 text-gray-500 whitespace-nowrap text-xs sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                        {formatDate(log.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${ac.color}`}>
                          {ac.icon} {ac.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-600 text-xs font-mono">{log.collection}</td>
                      <td className="px-4 py-3 text-gray-700">{log.userName || log.userId}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{log.userRole}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{log.madrasaName || log.madrasahId || '—'}</td>
                      <td className="px-4 py-3 text-gray-400 text-xs font-mono">{log.ipAddress || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {hasMore && (
            <div className="px-4 py-3 border-t border-gray-100 flex justify-center">
              <button
                onClick={() => lastDoc && fetchLogs(lastDoc).catch(e => console.error(e))}
                disabled={fetching}
                className="flex items-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 rounded-lg text-sm hover:bg-gray-200 disabled:opacity-50"
              >
                {fetching ? t('loading') : t('loadMore')}
              </button>
            </div>
          )}
        </div>

        {/* No-delete notice */}
        <div className="flex items-start gap-3 bg-red-50 border border-red-200 rounded-xl p-4">
          <Shield size={18} className="text-red-500 mt-0.5 flex-shrink-0" />
          <p className="text-sm text-red-700">
            {t('hardConstraintNotice')}
          </p>
        </div>
      </div>
    </DashboardLayout>
  );
}
