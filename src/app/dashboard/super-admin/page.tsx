'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { collection, getDocs, query, orderBy, limit } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { FirebaseCostMonitorWidget } from '@/components/FirebaseCostMonitorWidget';
import { useTranslations } from 'next-intl';
import { useLocale } from '@/contexts/LocaleContext';
import {
  School, Package, TrendingUp, Clock,
  CheckCircle, AlertTriangle, PhoneCall, MessageSquare, Mail,
  ArrowRight, Users, BarChart3, Activity,
} from 'lucide-react';
import Link from 'next/link';
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ICON_CHIP, ICON_SOLID } from '@/constants/iconColors';

interface MadrasaData {
  status: string;
  subscriptionType?: string;
  packageId?: string;
  createdAt?: { seconds: number };
  nameBangla?: string;
  name?: string;
  district?: string;
  signupSource?: string;
}

interface AuditEntry {
  id: string;
  action: string;
  madrasaName?: string;
  madrasaId?: string;
  packageId?: string;
  performedByRole?: string;
  timestamp?: { seconds: number };
}

// Simple bar chart drawn with divs — no external library needed
function RevenueBarChart({ data }: { data: { label: string; basic: number; premium: number }[] }) {
  const maxVal = Math.max(...data.map(d => d.basic + d.premium), 1);
  return (
    <div className="flex items-end gap-1 h-32 w-full">
      {data.map((d, i) => {
        const totalH = Math.round(((d.basic + d.premium) / maxVal) * 100);
        const basicH = Math.round((d.basic / (d.basic + d.premium || 1)) * totalH);
        const premiumH = totalH - basicH;
        return (
          <div key={i} className="flex-1 flex flex-col items-center gap-1">
            <div className="flex flex-col justify-end w-full" style={{ height: '112px' }}>
              <div title={`Premium: ${d.premium}`} className="w-full bg-[#1B4F72] rounded-t-sm" style={{ height: `${premiumH}%` }} />
              <div title={`Basic: ${d.basic}`} className="w-full bg-[#2E86AB]" style={{ height: `${basicH}%` }} />
            </div>
            <span className="text-[9px] text-gray-400 text-center leading-tight">{d.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function SuperAdminDashboard() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { locale } = useLocale();
  const t = useTranslations('superAdmin');
  const tNav = useTranslations('nav');
  const tc = useTranslations('common');
  const tDash = useTranslations('dashboard');
  const [madrasas, setMadrasas] = useState<MadrasaData[]>([]);
  const [recentActivity, setRecentActivity] = useState<AuditEntry[]>([]);
  const [fetching, setFetching] = useState(true);

  useEffect(() => {
    if (!loading && !hasRole('super_admin', 'platform_admin')) {
      router.push('/dashboard');
    }
  }, [userData, loading, hasRole, router]);

  const fetchData = useCallback(async () => {
    try {
      const [madrasaSnap, auditSnap] = await Promise.all([
        getDocs(query(collection(db, 'madrasas'))),
        getDocs(query(collection(db, 'platform_audit_logs'), orderBy('timestamp', 'desc'), limit(10))).catch(() => null),
      ]);
      const madrasasData = madrasaSnap.docs.map(d => d.data() as MadrasaData);
      setMadrasas(madrasasData);

      if (auditSnap) {
        setRecentActivity(auditSnap.docs.map(d => ({ id: d.id, ...d.data() } as AuditEntry)));
      }
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    fetchData().catch(e => console.error(e));
  }, [fetchData]);

  // Derived stats
  const stats = {
    totalMadrasas: madrasas.length,
    activeMadrasas: madrasas.filter(m => m.status === 'active').length,
    pendingApprovals: madrasas.filter(m => m.status === 'pending_approval').length,
    trialMadrasas: madrasas.filter(m => m.subscriptionType === 'trial').length,
    basicCount: madrasas.filter(m => m.subscriptionType === 'basic').length,
    premiumCount: madrasas.filter(m => m.subscriptionType === 'premium').length,
    selfSignup: madrasas.filter(m => m.signupSource !== 'admin_created').length,
    adminCreated: madrasas.filter(m => m.signupSource === 'admin_created').length,
  };

  // Revenue chart — last 6 months (simulated from createdAt data)
  const chartData = (() => {
    const months: { label: string; basic: number; premium: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      const label = d.toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-US', { month: 'short' });
      const yearMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const monthMadrasas = madrasas.filter(m => {
        if (!m.createdAt) return false;
        const created = new Date(m.createdAt.seconds * 1000);
        return `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}` === yearMonth;
      });
      months.push({
        label,
        basic: monthMadrasas.filter(m => m.subscriptionType === 'basic').length,
        premium: monthMadrasas.filter(m => m.subscriptionType === 'premium').length,
      });
    }
    return months;
  })();

  const AUDIT_LABELS: Record<string, string> = {
    madrasa_activated: t('auditActions.madrasa_activated'),
    madrasa_suspended: t('auditActions.madrasa_suspended'),
    madrasa_created_by_admin: t('auditActions.madrasa_created_by_admin'),
    grace_period_added: t('auditActions.grace_period_added'),
    hard_delete: t('auditActions.hard_delete'),
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center h-64">
          <div className="w-10 h-10 border-4 border-[#1B4F72] border-t-transparent rounded-full animate-spin" />
        </div>
      </DashboardLayout>
    );
  }

  const statCards = [
    { label: t('totalMadrasas'), value: stats.totalMadrasas, icon: <School size={22} />, color: ICON_SOLID.primary, href: '/dashboard/super-admin/madrasas' },
    { label: t('activeMadrasas'), value: stats.activeMadrasas, icon: <CheckCircle size={22} />, color: ICON_SOLID.success, href: '/dashboard/super-admin/madrasas' },
    { label: t('pendingApprovals'), value: stats.pendingApprovals, icon: <AlertTriangle size={22} />, color: ICON_SOLID.warning, href: '/dashboard/super-admin/madrasas' },
    { label: t('trialMadrasas'), value: stats.trialMadrasas, icon: <Clock size={22} />, color: ICON_SOLID.accent, href: '/dashboard/super-admin/madrasas' },
  ];

  return (
    <DashboardLayout>
      <div className="space-y-5">

        {/* Welcome Banner */}
        <div className="bg-gradient-to-r from-[#1B4F72] to-[#2E86AB] rounded-2xl p-6 text-white">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-xl font-bold mb-1">{t('panelTitle')}</h1>
              <p className="text-blue-200 text-sm">{t('platformWelcome', { appName: tc('appName'), name: userData?.name?.split(' ')[0] || tDash('adminDefaultName') })}</p>
              <p className="text-blue-300 text-xs mt-2">
                {new Date().toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
              </p>
            </div>
            <div className="hidden sm:block opacity-20"><School size={64} /></div>
          </div>
        </div>

        {/* Stats Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {statCards.map((card, i) => (
            <Link key={i} href={card.href}
              className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 hover:shadow-md transition-shadow group">
              <div className={`w-10 h-10 ${card.color} rounded-lg flex items-center justify-center text-white mb-3 group-hover:scale-110 transition-transform`}>
                {card.icon}
              </div>
              <p className="text-2xl font-bold text-gray-900">
                {fetching ? <Skeleton width="w-12" height="h-7" rounded="rounded" className="inline-block" /> : card.value}
              </p>
              <p className="text-xs text-gray-500 mt-1">{card.label}</p>
            </Link>
          ))}
        </div>

        {/* Pending Alert */}
        {stats.pendingApprovals > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-amber-100 rounded-lg flex items-center justify-center flex-shrink-0">
                  <AlertTriangle size={18} className="text-amber-600" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-amber-800">{t('approvalNeededTitle')}</p>
                  <p className="text-xs text-amber-700 mt-0.5">{t('approvalNeededBody', { count: stats.pendingApprovals })}</p>
                </div>
              </div>
              <Link href="/dashboard/super-admin/madrasas"
                className="flex items-center gap-1.5 bg-amber-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-amber-700 flex-shrink-0">
                {t('viewLink')} <ArrowRight size={14} />
              </Link>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════
            GLOBAL ANALYTICS — Blueprint M02 Dashboard Design
            ═══════════════════════════════════════════════════ */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">

          {/* Revenue / Subscription Chart */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-semibold text-gray-900 text-sm">{t('subscriptionChartTitle')}</h2>
                <p className="text-xs text-gray-400">{t('subscriptionChartSubtitle')}</p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#2E86AB] inline-block" />Basic</span>
                <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#1B4F72] inline-block" />Premium</span>
              </div>
            </div>
            {fetching ? (
              <Skeleton height="h-32" />
            ) : (
              <RevenueBarChart data={chartData} />
            )}
            {/* Summary Row */}
            <div className="mt-3 pt-3 border-t grid grid-cols-3 gap-2 text-center">
              <div>
                <p className="text-lg font-bold text-[#2E86AB]">{stats.basicCount}</p>
                <p className="text-xs text-gray-400">Basic</p>
              </div>
              <div>
                <p className="text-lg font-bold text-[#1B4F72]">{stats.premiumCount}</p>
                <p className="text-xs text-gray-400">Premium</p>
              </div>
              <div>
                <p className="text-lg font-bold text-blue-400">{stats.trialMadrasas}</p>
                <p className="text-xs text-gray-400">Trial</p>
              </div>
            </div>
          </div>

          {/* Onboarding Activity Feed */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-semibold text-gray-900 text-sm">{tDash('recentActivity')}</h2>
                <p className="text-xs text-gray-400">{t('auditLogSubtitle')}</p>
              </div>
              <Link href="/dashboard/super-admin/audit-log"
                className="text-xs text-[#1B4F72] hover:underline">{t('viewAll')}</Link>
            </div>
            {fetching ? (
              <SkeletonList count={3} height="h-10" />
            ) : recentActivity.length === 0 ? (
              <EmptyState icon={Activity} title={t('noActivity')} compact />
            ) : (
              <div className="space-y-2">
                {recentActivity.map(entry => (
                  <div key={entry.id} className="flex items-center gap-3 p-2.5 rounded-lg bg-gray-50 hover:bg-gray-100 transition-colors">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-gray-900 truncate">
                        {AUDIT_LABELS[entry.action] || entry.action}
                        {entry.madrasaName && ` — ${entry.madrasaName}`}
                      </p>
                      <p className="text-xs text-gray-400">
                        {entry.timestamp ? new Date(entry.timestamp.seconds * 1000).toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-US', {
                          day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
                        }) : '—'}
                      </p>
                    </div>
                    {entry.packageId && (
                      <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${
                        entry.packageId === 'premium' ? 'bg-[#1B4F72]/10 text-[#1B4F72]' : 'bg-blue-100 text-blue-700'
                      }`}>
                        {entry.packageId}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Firebase Cost Monitor — Blueprint v1.0 M02 (Scheduled Function snapshot, no live billing call per visit) */}
        <FirebaseCostMonitorWidget />

        {/* District Distribution — Platform Analytics */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
          <h2 className="font-semibold text-gray-900 text-sm mb-4">{t('platformStatsTitle')}</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="text-center p-3 bg-green-50 rounded-xl">
              <p className="text-2xl font-bold text-green-700">{stats.activeMadrasas}</p>
              <p className="text-xs text-green-600 mt-1">{t('activeMadrasaLabel')}</p>
            </div>
            <div className="text-center p-3 bg-blue-50 rounded-xl">
              <p className="text-2xl font-bold text-blue-700">{stats.selfSignup}</p>
              <p className="text-xs text-blue-600 mt-1">{t('signupSource.self_signup')}</p>
            </div>
            <div className="text-center p-3 bg-indigo-50 rounded-xl">
              <p className="text-2xl font-bold text-indigo-700">{stats.adminCreated}</p>
              <p className="text-xs text-indigo-600 mt-1">{t('adminCreatedLabel')}</p>
            </div>
            <div className="text-center p-3 bg-orange-50 rounded-xl">
              <p className="text-2xl font-bold text-orange-700">
                {madrasas.length > 0 ? Math.round((stats.activeMadrasas / madrasas.length) * 100) : 0}%
              </p>
              <p className="text-xs text-orange-600 mt-1">{t('activeRateLabel')}</p>
            </div>
          </div>

          {/* Signup source bar */}
          {madrasas.length > 0 && (
            <div className="mt-4">
              <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
                <span>{t('selfSignupVsAdmin')}</span>
                <span>{stats.selfSignup} / {stats.adminCreated}</span>
              </div>
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#2E86AB] to-[#1B4F72] rounded-full"
                  style={{ width: `${(stats.selfSignup / madrasas.length) * 100}%` }}
                />
              </div>
              <div className="flex justify-between text-xs text-gray-400 mt-1">
                <span className="text-[#2E86AB]">{t('selfSignupDot')}</span>
                <span className="text-[#1B4F72]">{t('adminCreatedDot')}</span>
              </div>
            </div>
          )}
        </div>

        {/* Quick Links Grid */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
          <h2 className="font-semibold text-gray-900 mb-4">{t('quickAccessTitle')}</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { href: '/dashboard/super-admin/madrasas', label: tNav('madrasas'), desc: t('madrasasDesc'), icon: <School size={20} />, color: ICON_CHIP.primary, badge: stats.pendingApprovals > 0 ? stats.pendingApprovals : undefined },
              { href: '/dashboard/super-admin/packages', label: tNav('packages'), desc: t('packagesDesc'), icon: <Package size={20} />, color: ICON_CHIP.accent },
              { href: '/dashboard/super-admin/support-tickets', label: tNav('supportTickets'), desc: t('supportTicketsDesc'), icon: <MessageSquare size={20} />, color: ICON_CHIP.success },
              { href: '/dashboard/super-admin/audit-log', label: tNav('auditLog'), desc: t('auditLogDesc'), icon: <BarChart3 size={20} />, color: ICON_CHIP.islamicGreen },
              { href: '/dashboard/super-admin/platform-settings', label: tNav('platformSettings'), desc: t('platformSettingsDesc'), icon: <TrendingUp size={20} />, color: ICON_CHIP.warning },
              { href: '/dashboard/super-admin/madrasas', label: t('usersLabel'), desc: t('usersDesc'), icon: <Users size={20} />, color: ICON_CHIP.danger },
            ].map((link, i) => (
              <Link key={i} href={link.href}
                className="relative flex items-center gap-3 p-3.5 rounded-xl border border-gray-100 hover:border-gray-200 hover:shadow-sm transition-all group">
                {link.badge ? (
                  <span className="absolute -top-2 -right-2 bg-red-500 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center font-bold z-10">
                    {link.badge}
                  </span>
                ) : null}
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${link.color}`}>
                  {link.icon}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900 truncate">{link.label}</p>
                  <p className="text-xs text-gray-400 truncate">{link.desc}</p>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* Contact Card */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
          <h2 className="font-semibold text-gray-900 mb-1">{t('technicalSupportTitle')}</h2>
          <p className="text-xs text-gray-500 mb-4">{t('technicalSupportBody')}</p>
          <div className="flex flex-wrap gap-3">
            <a href="tel:+8801752564338"
              className="flex items-center gap-2 border border-gray-200 text-gray-700 text-sm font-medium px-4 py-2.5 rounded-lg hover:bg-gray-50">
              <PhoneCall size={15} className="text-[#1B4F72]" /> 01752-564338
            </a>
            <a href="https://wa.me/8801752564338" target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-2 border border-green-200 text-green-700 bg-green-50 text-sm font-medium px-4 py-2.5 rounded-lg hover:bg-green-100">
              <MessageSquare size={15} /> WhatsApp
            </a>
            <a href="mailto:omorfaruknewfb@gmail.com"
              className="flex items-center gap-2 border border-blue-200 text-blue-700 bg-blue-50 text-sm font-medium px-4 py-2.5 rounded-lg hover:bg-blue-100">
              <Mail size={15} /> {tc('email')}
            </a>
          </div>
          <p className="text-xs text-gray-400 mt-3">{t('supportOfficeHoursValue')}</p>
        </div>

      </div>
    </DashboardLayout>
  );
}
