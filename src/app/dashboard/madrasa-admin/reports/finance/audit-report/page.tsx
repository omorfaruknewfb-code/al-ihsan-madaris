'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where, orderBy, limit, Timestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Shield, Search } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface AuditLog {
  id: string;
  action: string;
  collection?: string;
  documentId?: string;
  performedBy: string;
  performedByName?: string;
  performedByRole?: string;
  ip?: string;
  details?: string;
  madrasahId: string;
  createdAt: Timestamp;
  status: string;
}

const ACTION_COLOR: Record<string, string> = {
  create: 'bg-green-100 text-green-700',
  update: 'bg-blue-100 text-blue-700',
  delete: 'bg-red-100 text-red-700',
  login:  'bg-purple-100 text-purple-700',
  logout: 'bg-gray-100 text-gray-600',
  export: 'bg-yellow-100 text-yellow-700',
  void:   'bg-orange-100 text-orange-700',
};

const ACTION_KEY: Record<string, string> = {
  create: 'actionCreate', update: 'actionUpdate', delete: 'actionDelete',
  login: 'actionLogin', logout: 'actionLogout', export: 'actionExport', void: 'actionVoid',
};

export default function AuditReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [fetching, setFetching] = useState(false);
  const [search, setSearch] = useState('');
  const [filterAction, setFilterAction] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  useEffect(() => {
    if (!userData?.madrasahId) return;
    getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId)))
      .then(setSnap => {
        if (setSnap.docs.length > 0) {
          setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
        }
      });
  }, [userData?.madrasahId]);

  function formatDate(ts: Timestamp | undefined): string {
    if (!ts) return '';
    try {
      return ts.toDate().toISOString().slice(0, 10);
    } catch { return ''; }
  }

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    setFetching(true);
    setLogs([]);
    try {
      const q = query(
        collection(db, COLLECTIONS.AUDIT_LOGS),
        where('madrasahId', '==', userData.madrasahId),
        orderBy('createdAt', 'desc'),
        limit(200),
      );
      const snap = await getDocs(q);
      let data = snap.docs.map(d => ({ id: d.id, ...d.data() })) as AuditLog[];

      // Client-side filter for date & action (to avoid composite index requirement)
      if (startDate) data = data.filter(l => formatDate(l.createdAt) >= startDate);
      if (endDate)   data = data.filter(l => formatDate(l.createdAt) <= endDate);
      if (filterAction) data = data.filter(l => l.action === filterAction);

      setLogs(data);
    } catch {
      // Fallback without orderBy
      const snap = await getDocs(query(
        collection(db, COLLECTIONS.AUDIT_LOGS),
        where('madrasahId', '==', userData.madrasahId),
        limit(200),
      ));
      setLogs(snap.docs.map(d => ({ id: d.id, ...d.data() })) as AuditLog[]);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, startDate, endDate, filterAction]);

  function formatDateTime(ts: Timestamp | undefined): string {
    if (!ts) return '—';
    try {
      return ts.toDate().toLocaleString('bn-BD');
    } catch { return '—'; }
  }

  const filtered = logs.filter(l =>
    !search ||
    (l.performedByName || '').toLowerCase().includes(search.toLowerCase()) ||
    (l.details || '').toLowerCase().includes(search.toLowerCase()) ||
    (l.collection || '').toLowerCase().includes(search.toLowerCase())
  );

  const getActionLabel = (a: string) => ACTION_KEY[a] ? t(`pages.audit-report.${ACTION_KEY[a]}`) : a;

  const auditExcelColumns: ExportColumn<AuditLog>[] = [
    { header: t('pages.audit-report.colTime'), accessor: r => formatDateTime(r.createdAt) },
    { header: t('pages.audit-report.colAction'), accessor: r => getActionLabel(r.action) },
    { header: t('pages.audit-report.colCollection'), accessor: r => r.collection || '—' },
    { header: t('pages.audit-report.colPerformedBy'), accessor: r => r.performedByName || r.performedBy },
    { header: t('pages.audit-report.colRole'), accessor: r => r.performedByRole || '—' },
    { header: t('pages.audit-report.colDetails'), accessor: r => r.details || '—' },
    { header: 'IP', accessor: r => r.ip || '—' },
  ];

  const actionCounts = Object.keys(ACTION_KEY).map(a => ({
    action: a,
    count: logs.filter(l => l.action === a).length,
  })).filter(a => a.count > 0);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.audit-report.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.audit-report.subtitle')}</p>
          </div>
          {filtered.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-audit-report"
                filename="audit-report"
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={filtered}
                columns={auditExcelColumns}
              />
            </div>
          )}
        </div>

        {/* Blueprint note */}
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-3">
          <Shield size={18} className="text-amber-600 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-700">
            <strong>{t('pages.audit-report.blueprintRuleLabel')}:</strong> {t('pages.audit-report.blueprintRuleText')}
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 print:hidden">
          <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          <select value={filterAction} onChange={e => setFilterAction(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            <option value="">{t('pages.audit-report.allActions')}</option>
            {Object.entries(ACTION_KEY).map(([v, k]) => (
              <option key={v} value={v}>{t(`pages.audit-report.${k}`)}</option>
            ))}
          </select>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder={t('pages.audit-report.searchPlaceholder')}
              className="pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </div>
          <button onClick={fetchData}
            className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]">
            {t('pages.audit-report.viewReport')}
          </button>
        </div>

        {/* Action count chips */}
        {actionCounts.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {actionCounts.map(a => (
              <span key={a.action} className={`text-xs px-3 py-1 rounded-full font-medium ${ACTION_COLOR[a.action] || 'bg-gray-100 text-gray-600'}`}>
                {getActionLabel(a.action)}: {a.count}
              </span>
            ))}
          </div>
        )}

        {fetching ? (
          <SkeletonList count={5} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : filtered.length === 0 ? (
          <EmptyState title={logs.length === 0 ? t('pages.audit-report.prompt') : t('noRecords')} />
        ) : (
          <div id="printable-audit-report" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.audit-report.colTime')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.audit-report.colAction')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.audit-report.colCollection')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.audit-report.colPerformedBy')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.audit-report.colRole')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.audit-report.colDetails')}</th>
                  <th className="px-4 py-3 text-left">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((log, i) => (
                  <tr key={log.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 text-gray-400 text-xs sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                    <td className="px-4 py-3 text-gray-600 text-xs whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                    <td className="px-4 py-3">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${ACTION_COLOR[log.action] || 'bg-gray-100 text-gray-600'}`}>
                        {getActionLabel(log.action)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs font-mono">{log.collection || '—'}</td>
                    <td className="px-4 py-3 text-gray-700 text-xs">{log.performedByName || log.performedBy}</td>
                    <td className="px-4 py-3 text-gray-500 text-xs">{log.performedByRole || '—'}</td>
                    <td className="px-4 py-3 text-gray-600 text-xs max-w-[200px] truncate">{log.details || '—'}</td>
                    <td className="px-4 py-3 text-gray-400 text-xs font-mono">{log.ip || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 text-xs text-gray-500 border-t">
              {t('pages.audit-report.showingCount', { count: filtered.length })}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
