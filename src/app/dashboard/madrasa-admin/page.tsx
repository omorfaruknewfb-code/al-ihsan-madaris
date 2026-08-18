'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getAggregateSum, getAggregateCount } from '@/lib/stats';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useTranslations } from 'next-intl';
import { useLocale } from '@/contexts/LocaleContext';
import {
  Users, GraduationCap, DollarSign, ClipboardList,
  AlertTriangle, TrendingUp, Bell, CheckCircle,
} from 'lucide-react';
import Link from 'next/link';
import { SyncStatus } from '@/components/SyncStatus';
import { InstallPWA } from '@/components/InstallPWA';
import { OnboardingChecklist } from '@/components/OnboardingChecklist';
import { AccountantDashboard } from '@/components/dashboard/AccountantDashboard';
import { ICON_CHIP, ICON_SOLID } from '@/constants/iconColors';

interface Stats {
  totalStudents: number;
  totalTeachers: number;
  todayFees: number;
  pendingFees: number;
  totalNotices: number;
}

export default function MadrasaAdminDashboard() {
  const { userData, loading } = useAuth();
  const router = useRouter();
  const { locale } = useLocale();
  const t = useTranslations('dashboard');
  const tNav = useTranslations('nav');
  const tc = useTranslations('common');
  const [stats, setStats] = useState<Stats>({ totalStudents: 0, totalTeachers: 0, todayFees: 0, pendingFees: 0, totalNotices: 0 });
  const [fetching, setFetching] = useState(true);

  useEffect(() => {
    if (!loading && !userData) router.push('/login');
  }, [loading, userData, router]);

  const fetchStats = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const today = new Date().toISOString().split('T')[0];
      // C2 ফিক্স — পুরো student_fees collection fetch করে client-side reduce() করার বদলে
      // Firestore Aggregation Query (server-side sum) ব্যবহার — count()-এর জন্যও count() aggregate,
      // পূর্ণ document fetch নয় (Blueprint M21 — সব জায়গায় server-side aggregation)
      const [studentCount, teacherCount, todayFeesAgg, pendingFeesAgg, noticeCount] = await Promise.all([
        getAggregateCount(db, 'students', mid),
        getAggregateCount(db, 'teachers', mid),
        getAggregateSum(db, 'student_fees', mid, 'paidAmount', [where('paymentDate', '==', today)]),
        getAggregateSum(db, 'student_fees', mid, 'dueAmount', [where('paymentStatus', '!=', 'paid')]),
        getAggregateCount(db, 'notices', mid),
      ]);
      const todayFees = todayFeesAgg.total;
      const pendingFees = pendingFeesAgg.total;
      setStats({
        totalStudents: studentCount,
        totalTeachers: teacherCount,
        todayFees,
        pendingFees,
        totalNotices: noticeCount,
      });
    } finally { setFetching(false); }
  }, [userData]);

  useEffect(() => {
    if (userData?.madrasahId && userData.role !== 'accountant') fetchStats().catch(e => console.error(e));
  }, [userData?.madrasahId, userData?.role, fetchStats]);

  const statCards = [
    { label: t('totalStudents'), value: stats.totalStudents, icon: <GraduationCap size={22} />, color: ICON_SOLID.primary, href: '/dashboard/madrasa-admin/students' },
    { label: t('totalTeachers'), value: stats.totalTeachers, icon: <Users size={22} />, color: ICON_SOLID.accent, href: '/dashboard/madrasa-admin/teachers' },
    { label: t('todayCollection'), value: `৳${stats.todayFees.toLocaleString()}`, icon: <DollarSign size={22} />, color: ICON_SOLID.success, href: '/dashboard/madrasa-admin/fees' },
    { label: t('totalDue'), value: `৳${stats.pendingFees.toLocaleString()}`, icon: <AlertTriangle size={22} />, color: 'bg-red-500', href: '/dashboard/madrasa-admin/fees' },
  ];

  const quickLinks = [
    { href: '/dashboard/madrasa-admin/students', label: t('addStudent'), icon: <GraduationCap size={18} />, color: ICON_CHIP.primary },
    { href: '/dashboard/madrasa-admin/attendance', label: t('takeAttendance'), icon: <ClipboardList size={18} />, color: ICON_CHIP.success },
    { href: '/dashboard/madrasa-admin/fees', label: t('collectFees'), icon: <DollarSign size={18} />, color: ICON_CHIP.accent },
    { href: '/dashboard/madrasa-admin/exams', label: tNav('exams'), icon: <CheckCircle size={18} />, color: ICON_CHIP.warning },
    { href: '/dashboard/madrasa-admin/accounts', label: tNav('accounts'), icon: <TrendingUp size={18} />, color: ICON_CHIP.islamicGreen },
    { href: '/dashboard/madrasa-admin/notices', label: tNav('notices'), icon: <Bell size={18} />, color: ICON_CHIP.danger },
  ];

  if (loading) return <DashboardLayout><div className="text-center py-20 text-gray-400">{tc('loading')}</div></DashboardLayout>;

  // Blueprint v1.0 §২.৭ — Accountant Dashboard আলাদা (generic admin dashboard নয়)
  if (userData?.role === 'accountant') {
    return <DashboardLayout><AccountantDashboard /></DashboardLayout>;
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Welcome */}
        <div className="bg-gradient-to-r from-[#1B4F72] to-[#2E86AB] rounded-2xl p-6 text-white">
          <h1 className="text-2xl font-bold mb-1">{t('greeting', { name: userData?.name?.split(' ')[0] || t('adminDefaultName') })}</h1>
          <p className="text-blue-200 text-sm">{t('welcomeSubtitle', { appName: tc('appName') })}</p>
          <p className="text-xs text-blue-300 mt-2">{new Date().toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
        </div>

        {/* PWA Install prompt — v1.3 §6.10 */}
        <InstallPWA />

        {/* Onboarding Checklist — Supplement v1.1 §৮.৮ (ছাত্র না থাকলে দেখাবে) */}
        {userData?.madrasahId && <OnboardingChecklist madrasahId={userData.madrasahId} />}

        {/* Offline sync status — v1.3 §6.9 */}
        <SyncStatus />

        {/* Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {statCards.map((card, i) => (
            <Link key={i} href={card.href} className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 hover:shadow-md transition-shadow group">
              <div className={`w-10 h-10 ${card.color} rounded-lg flex items-center justify-center text-white mb-3 group-hover:scale-110 transition-transform`}>
                {card.icon}
              </div>
              <p className="text-2xl font-bold text-gray-900">
                {fetching ? <span className="inline-block w-16 h-7 skeleton rounded" /> : card.value}
              </p>
              <p className="text-xs text-gray-500 mt-1">{card.label}</p>
            </Link>
          ))}
        </div>

        {/* Quick Links */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
          <h2 className="font-semibold text-gray-900 mb-4">{t('quickLinksTitle')}</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {quickLinks.map((link, i) => (
              <Link key={i} href={link.href} className={`flex flex-col items-center gap-2 p-4 rounded-xl ${link.color} hover:opacity-80 transition-opacity`}>
                {link.icon}
                <span className="text-xs font-medium text-center leading-tight">{link.label}</span>
              </Link>
            ))}
          </div>
        </div>

        {/* Info */}
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle size={18} className="text-amber-600 mt-0.5 flex-shrink-0" />
            <div>
              <p className="text-sm font-medium text-amber-800">{t('pendingFeeWarningTitle')}</p>
              <p className="text-xs text-amber-700 mt-1">
                {t('pendingFeeWarningBody', { amount: `৳${stats.pendingFees.toLocaleString()}` })}
                <Link href="/dashboard/madrasa-admin/fees" className="underline ml-1">{t('viewDetails')}</Link>
              </p>
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
