'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, doc, writeBatch, query, where, orderBy, limit, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/Toast';
import { useTranslations } from 'next-intl';
import { useLocale } from '@/contexts/LocaleContext';
import { LogIn, LogOut, Clock } from 'lucide-react';

interface GateLog {
  id?: string;
  teacherId: string;
  type: 'entry' | 'exit';
  timestamp: { seconds: number } | null;
  date: string;
}

export default function TeacherDashboard() {
  const { userData } = useAuth();
  const { showToast } = useToast();
  const { locale } = useLocale();
  const t = useTranslations('teacher');
  const [lastLog, setLastLog] = useState<GateLog | null>(null);
  const [recentLogs, setRecentLogs] = useState<GateLog[]>([]);
  const [logging, setLogging] = useState(true);
  const [currentTime, setCurrentTime] = useState(new Date());

  useEffect(() => {
    const t = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const [logsLoaded, setLogsLoaded] = useState(false);

  const fetchLogs = useCallback(async () => {
    if (!userData?.id || !userData?.madrasahId) return;
    try {
      const snap = await getDocs(query(
        collection(db, 'teacher_gate_log'),
        where('madrasahId', '==', userData.madrasahId),
        where('teacherId', '==', userData.id),
        where('status', '==', 'active'),
        orderBy('date', 'desc'),
        limit(10),
      ));
      const logs = snap.docs.map(d => ({ id: d.id, ...d.data() })) as GateLog[];
      setRecentLogs(logs);
      if (logs.length > 0) setLastLog(logs[0]);
    } finally {
      setLogsLoaded(true);
    }
  }, [userData]);

  useEffect(() => {
    if (userData?.id) fetchLogs().catch(e => console.error(e));
  }, [userData?.id, fetchLogs]);

  const isCurrentlyIn = lastLog?.type === 'entry';
  const today = new Date().toISOString().split('T')[0];

  const handleGateLog = async () => {
    if (!userData?.id || !userData?.madrasahId) return;
    // Duplicate block: can't do same type twice in a row.
    // বাগ ফিক্স — আগে এই check শুধু client-side ছিল (lastLog state-এর উপর নির্ভর
    // করে), তাই race condition (দুই ট্যাব/ডিভাইস) বা modified client দিয়ে
    // duplicate তৈরি সম্ভব ছিল। এখন teacher_gate_status doc-ও একই batch-এ
    // আপডেট হয়, আর firestore.rules সেই batch-কে getAfter() দিয়ে verify করে —
    // পুরনো ও নতুন type একই হলে পুরো batch commit ব্যর্থ হবে (server-enforced)।
    const newType: 'entry' | 'exit' = isCurrentlyIn ? 'exit' : 'entry';
    try {
      // Blueprint T47: milliseconds for unique ID, server timestamp
      const logId = `GATE_${userData.id}_${Date.now()}`;
      const batch = writeBatch(db);
      batch.set(doc(db, 'teacher_gate_log', logId), {
        id: logId,
        madrasahId: userData.madrasahId,
        teacherId: userData.id,
        teacherName: userData.name,
        type: newType,
        timestamp: serverTimestamp(), // Server timestamp — not client (Blueprint §5 T47)
        date: today,
        status: 'active',
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'teacher_gate_status', userData.id), {
        teacherId: userData.id,
        madrasahId: userData.madrasahId,
        lastType: newType,
        lastLogId: logId,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      showToast('success', newType === 'entry' ? t('recordSuccessEntry') : t('recordSuccessExit'));
      fetchLogs();
    } catch { showToast('error', t('recordError')); }
    finally { setLogging(false); }
  };

  const formatTime = (ts: { seconds: number } | null) => {
    if (!ts?.seconds) return '—';
    return new Date(ts.seconds * 1000).toLocaleTimeString(locale === 'bn' ? 'bn-BD' : 'en-US', { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <DashboardLayout>
      <div className="space-y-6 max-w-lg mx-auto">
        <h1 className="text-2xl font-bold text-gray-900">{t('gateLog')}</h1>
        {/* Gate Log — Most prominent (Blueprint §2.7 Teacher Dashboard) */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 text-center">
          <p className="text-sm text-gray-500 mb-1">{t('currentTime')}</p>
          <p className="text-3xl font-bold text-gray-900 font-mono">{currentTime.toLocaleTimeString(locale === 'bn' ? 'bn-BD' : 'en-US')}</p>
          <p className="text-sm text-gray-400 mb-6">{today}</p>

          <div className={`text-sm font-medium mb-4 px-4 py-2 rounded-full inline-block ${isCurrentlyIn ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
            {isCurrentlyIn ? t('statusInsideNow') : t('statusOutsideNow')}
          </div>

          {/* Big Gate Button (Blueprint min 80px height) */}
          <button
            onClick={handleGateLog}
            disabled={logging}
            style={{ minHeight: '80px' }}
            className={`w-full rounded-2xl text-white font-bold text-xl flex items-center justify-center gap-3 transition-all active:scale-95 disabled:opacity-60 shadow-lg ${
              isCurrentlyIn
                ? 'bg-red-500 hover:bg-red-600 shadow-red-200'
                : 'bg-green-600 hover:bg-green-700 shadow-green-200'
            }`}
          >
            {logging ? (
              <span className="flex items-center gap-2">
                <svg className="animate-spin w-6 h-6" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                {t('recording')}
              </span>
            ) : isCurrentlyIn ? (
              <><LogOut size={28} /> {t('gateExit')}</>
            ) : (
              <><LogIn size={28} /> {t('gateEntry')}</>
            )}
          </button>

          {lastLog && (
            <p className="text-xs text-gray-400 mt-3">
              {t('mostRecent')}: {lastLog.type === 'entry' ? t('gateEntry') : t('gateExit')} — {formatTime(lastLog.timestamp)}
            </p>
          )}
        </div>

        {/* Recent Gate Logs */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100">
          <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
            <Clock size={18} className="text-[#1B4F72]" />
            <h2 className="font-semibold text-gray-900">{t('recentRecords')}</h2>
          </div>
          <div className="divide-y divide-gray-50">
            {!logsLoaded ? (
              <div className="px-5 py-3 space-y-2">{[...Array(3)].map((_, i) => <div key={i} className="h-10 skeleton rounded-lg" />)}</div>
            ) : recentLogs.length === 0 ? (
              <EmptyState title={t('noRecords')} compact />
            ) : recentLogs.map(log => (
              <div key={log.id} className="flex items-center gap-3 px-5 py-3">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center ${log.type === 'entry' ? 'bg-green-100' : 'bg-red-100'}`}>
                  {log.type === 'entry' ? <LogIn size={14} className="text-green-600" /> : <LogOut size={14} className="text-red-600" />}
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium text-gray-900">{log.type === 'entry' ? t('gateEntry') : t('gateExit')}</p>
                  <p className="text-xs text-gray-400">{log.date}</p>
                </div>
                <span className="text-sm text-gray-600 font-mono">{formatTime(log.timestamp)}</span>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs text-center text-gray-400">{t('editDeleteWarning')}</p>
      </div>
    </DashboardLayout>
  );
}
