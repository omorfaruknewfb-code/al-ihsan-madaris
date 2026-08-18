'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import {
  Users, ClipboardList, BookOpen, DollarSign,
  FileText, Building2, Star
} from 'lucide-react';

// Blueprint M21 — ৩২টি Report, ৭টি Category
export default function ReportsPage() {
  const t = useTranslations('reports');

  const REPORT_CATEGORIES = [
    {
      id: 'students',
      label: t('categories.students'),
      icon: <Users size={22} />,
      color: 'bg-blue-500',
      lightColor: 'bg-blue-50 border-blue-200',
      textColor: 'text-blue-600',
      reports: [
        { id: 'admission-list', label: t('pages.admission-list.title'), desc: t('pages.admission-list.desc') },
        { id: 'student-register', label: t('pages.student-register.title'), desc: t('pages.student-register.desc') },
        { id: 'inactive-students', label: t('pages.inactive-students.title'), desc: t('pages.inactive-students.desc') },
        { id: 'fareegeen-list', label: t('pages.fareegeen-list.title'), desc: t('pages.fareegeen-list.desc') },
        { id: 'alumni-status', label: t('pages.alumni-status.title'), desc: t('pages.alumni-status.desc') },
        { id: 'akhlaq-report', label: t('pages.akhlaq-report.title'), desc: t('pages.akhlaq-report.desc') },
      ],
    },
    {
      id: 'attendance',
      label: t('categories.attendance'),
      icon: <ClipboardList size={22} />,
      color: 'bg-green-500',
      lightColor: 'bg-green-50 border-green-200',
      textColor: 'text-green-600',
      reports: [
        { id: 'daily-attendance', label: t('pages.daily-attendance.title'), desc: t('pages.daily-attendance.desc') },
        { id: 'monthly-attendance', label: t('pages.monthly-attendance.title'), desc: t('pages.monthly-attendance.desc') },
        { id: 'attendance-percentage', label: t('pages.attendance-percentage.title'), desc: t('pages.attendance-percentage.desc') },
        { id: 'low-attendance', label: t('pages.low-attendance.title'), desc: t('pages.low-attendance.desc') },
        { id: 'teacher-attendance', label: t('pages.teacher-attendance.title'), desc: t('pages.teacher-attendance.desc') },
      ],
    },
    {
      id: 'exams',
      label: t('categories.exams'),
      icon: <BookOpen size={22} />,
      color: 'bg-purple-500',
      lightColor: 'bg-purple-50 border-purple-200',
      textColor: 'text-purple-600',
      reports: [
        { id: 'result-sheet', label: t('pages.result-sheet.title'), desc: t('pages.result-sheet.desc') },
        { id: 'marksheet', label: t('pages.marksheet.title'), desc: t('pages.marksheet.desc') },
        { id: 'merit-list', label: t('pages.merit-list.title'), desc: t('pages.merit-list.desc') },
        { id: 'class-summary', label: t('pages.class-summary.title'), desc: t('pages.class-summary.desc') },
        { id: 'subject-result', label: t('pages.subject-result.title'), desc: t('pages.subject-result.desc') },
        { id: 'teacher-result', label: t('pages.teacher-result.title'), desc: t('pages.teacher-result.desc') },
      ],
    },
    {
      id: 'fees',
      label: t('categories.fees'),
      icon: <DollarSign size={22} />,
      color: 'bg-yellow-500',
      lightColor: 'bg-yellow-50 border-yellow-200',
      textColor: 'text-yellow-600',
      reports: [
        { id: 'fee-collection', label: t('pages.fee-collection.title'), desc: t('pages.fee-collection.desc') },
        { id: 'due-report', label: t('pages.due-report.title'), desc: t('pages.due-report.desc') },
        { id: 'fee-history', label: t('pages.fee-history.title'), desc: t('pages.fee-history.desc') },
        { id: 'monthly-collection', label: t('pages.monthly-collection.title'), desc: t('pages.monthly-collection.desc') },
        { id: 'fee-setup', label: t('pages.fee-setup.title'), desc: t('pages.fee-setup.desc') },
      ],
    },
    {
      id: 'finance',
      label: t('categories.finance'),
      icon: <FileText size={22} />,
      color: 'bg-red-500',
      lightColor: 'bg-red-50 border-red-200',
      textColor: 'text-red-600',
      reports: [
        { id: 'daily-income-expense', label: t('pages.daily-income-expense.title'), desc: t('pages.daily-income-expense.desc') },
        { id: 'monthly-finance', label: t('pages.monthly-finance.title'), desc: t('pages.monthly-finance.desc') },
        { id: 'annual-finance', label: t('pages.annual-finance.title'), desc: t('pages.annual-finance.desc') },
        { id: 'balance-sheet', label: t('pages.balance-sheet.title'), desc: t('pages.balance-sheet.desc') },
        { id: 'asset-inventory', label: t('pages.asset-inventory.title'), desc: t('pages.asset-inventory.desc') },
        { id: 'audit-report', label: t('pages.audit-report.title'), desc: t('pages.audit-report.desc') },
      ],
    },
    {
      id: 'hostel',
      label: t('categories.hostel'),
      icon: <Building2 size={22} />,
      color: 'bg-teal-500',
      lightColor: 'bg-teal-50 border-teal-200',
      textColor: 'text-teal-600',
      reports: [
        { id: 'hostel-monthly', label: t('pages.hostel-monthly.title'), desc: t('pages.hostel-monthly.desc') },
        { id: 'library-report', label: t('pages.library-report.title'), desc: t('pages.library-report.desc') },
      ],
    },
    {
      id: 'special',
      label: t('categories.special'),
      icon: <Star size={22} />,
      color: 'bg-orange-500',
      lightColor: 'bg-orange-50 border-orange-200',
      textColor: 'text-orange-600',
      reports: [
        { id: 'donor-report', label: t('pages.donor-report.title'), desc: t('pages.donor-report.desc') },
        { id: 'orphan-sponsor', label: t('pages.orphan-sponsor.title'), desc: t('pages.orphan-sponsor.desc') },
      ],
    },
  ];

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('index.title')}</h1>
          <p className="text-sm text-gray-500 mt-1">
            {t('index.subtitle')}
          </p>
        </div>

        {/* Category Grid */}
        {REPORT_CATEGORIES.map(cat => (
          <div key={cat.id} className={`rounded-xl border ${cat.lightColor} overflow-hidden`}>
            {/* Category Header */}
            <div className="flex items-center gap-3 px-5 py-4 border-b border-current border-opacity-10">
              <div className={`w-9 h-9 ${cat.color} rounded-lg flex items-center justify-center text-white flex-shrink-0`}>
                {cat.icon}
              </div>
              <h2 className="font-semibold text-gray-900">{cat.label}</h2>
              <span className={`ml-auto text-xs font-medium ${cat.textColor} bg-white px-2 py-0.5 rounded-full border`}>
                {cat.reports.length}
              </span>
            </div>

            {/* Report Links */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-white/40">
              {cat.reports.map(report => (
                <Link
                  key={report.id}
                  href={`/dashboard/madrasa-admin/reports/${cat.id}/${report.id}`}
                  className="flex items-start gap-3 p-4 bg-white/70 hover:bg-white transition-colors group"
                >
                  <div className={`w-2 h-2 rounded-full ${cat.color} mt-2 flex-shrink-0 group-hover:scale-125 transition-transform`} />
                  <div>
                    <p className="text-sm font-medium text-gray-900 group-hover:text-[#1B4F72]">
                      {report.label}
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">{report.desc}</p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </DashboardLayout>
  );
}
