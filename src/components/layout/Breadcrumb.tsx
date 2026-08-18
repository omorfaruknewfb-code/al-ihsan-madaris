'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronRight, Home } from 'lucide-react';

const SECTION_ROOTS: Record<string, string> = {
  'super-admin': '/dashboard/super-admin',
  'madrasa-admin': '/dashboard/madrasa-admin',
  teacher: '/dashboard/teacher',
  parent: '/dashboard/parent',
  student: '/dashboard/student',
};

// রিপোর্টের ২য়-স্তরের ফোল্ডার (attendance/exams/fees/finance/hostel/special/students) —
// নিজে কোনো page নয়, শুধু breadcrumb-এ ক্যাটাগরি লেবেল হিসেবে দেখানো হয় (non-clickable)
const REPORT_CATEGORY_KEYS: Record<string, string> = {
  attendance: 'reports_attendance',
  exams: 'reports_exams',
  fees: 'reports_fees',
  finance: 'reports_finance',
  hostel: 'reports_hostel',
  special: 'reports_special',
  students: 'reports_students',
};

// রিপোর্টের চূড়ান্ত slug → breadcrumb namespace key (৩২টি রিপোর্ট, Blueprint R01-R32)
const REPORT_SLUG_KEYS: Record<string, string> = {
  'attendance-percentage': 'report_attendance_percentage',
  'daily-attendance': 'report_daily_attendance',
  'low-attendance': 'report_low_attendance',
  'monthly-attendance': 'report_monthly_attendance',
  'teacher-attendance': 'report_teacher_attendance',
  'class-summary': 'report_class_summary',
  marksheet: 'report_marksheet',
  'merit-list': 'report_merit_list',
  'result-sheet': 'report_result_sheet',
  'subject-result': 'report_subject_result',
  'teacher-result': 'report_teacher_result',
  'due-report': 'report_due_report',
  'fee-collection': 'report_fee_collection',
  'fee-history': 'report_fee_history',
  'fee-setup': 'report_fee_setup',
  'monthly-collection': 'report_monthly_collection',
  'annual-finance': 'report_annual_finance',
  'asset-inventory': 'report_asset_inventory',
  'audit-report': 'report_audit_report',
  'balance-sheet': 'report_balance_sheet',
  'daily-income-expense': 'report_daily_income_expense',
  'monthly-finance': 'report_monthly_finance',
  'hostel-monthly': 'report_hostel_monthly',
  'library-report': 'report_library_report',
  'donor-report': 'report_donor_report',
  'orphan-sponsor': 'report_orphan_sponsor',
  'admission-list': 'report_admission_list',
  'akhlaq-report': 'report_akhlaq_report',
  'alumni-status': 'report_alumni_status',
  'fareegeen-list': 'report_fareegeen_list',
  'inactive-students': 'report_inactive_students',
  'student-register': 'report_student_register',
};

// অন্যান্য module-এর sub-page (২য়-স্তর slug → breadcrumb key)। key format: "{module}/{subslug}"
const MODULE_SUBPATH_KEYS: Record<string, string> = {
  'accounts/cash-closing': 'accounts_cash_closing',
  'certificates/new': 'certificates_new',
  'certificates/templates': 'certificates_templates',
  'promotion/wizard': 'promotion_wizard',
  'students/import': 'students_import',
};

interface NavItemLike { href: string; labelKey: string }

interface Crumb { label: string; href?: string }

export function Breadcrumb({ navItems }: { navItems: readonly NavItemLike[] }) {
  const pathname = usePathname();
  const tNav = useTranslations('nav');
  const tBc = useTranslations('breadcrumb');
  const tc = useTranslations('common');

  const segments = pathname.split('/').filter(Boolean); // ['dashboard','madrasa-admin','reports','attendance','daily-attendance']
  if (segments.length < 1 || segments[0] !== 'dashboard') return null;

  const section = segments[1] || '';
  const sectionRoot = SECTION_ROOTS[section] || `/dashboard/${section}`;
  const rest = segments.slice(2); // section-এর পরের অংশ

  if (rest.length === 0) return null; // section-এর নিজস্ব dashboard root — breadcrumb দরকার নেই

  const crumbs: Crumb[] = [{ label: tc('dashboardHome'), href: sectionRoot }];

  // ১ম sub-segment — allNavItems থেকে module label reuse (দুবার translate করার দরকার নেই)
  const level1Path = `${sectionRoot}/${rest[0]}`;
  const level1Nav = navItems.find(n => n.href === level1Path);
  const level1Label = level1Nav ? tNav(level1Nav.labelKey) : humanize(rest[0]);
  crumbs.push({ label: level1Label, href: rest.length > 1 ? level1Path : undefined });

  if (rest.length > 1) {
    const second = rest[1];

    if (rest[0] === 'reports' && REPORT_CATEGORY_KEYS[second]) {
      // রিপোর্ট ক্যাটাগরি (non-clickable, নিজের কোনো page নেই)
      crumbs.push({ label: tBc(REPORT_CATEGORY_KEYS[second]) });

      if (rest.length > 2) {
        const slug = rest[2];
        const key = REPORT_SLUG_KEYS[slug];
        crumbs.push({ label: key ? tBc(key) : humanize(slug) });
      }
    } else {
      // অন্যান্য module sub-page (certificates/new, students/import, ইত্যাদি) অথবা dynamic [id]
      const subKey = MODULE_SUBPATH_KEYS[`${rest[0]}/${second}`];
      if (subKey) {
        crumbs.push({ label: tBc(subKey) });
      } else if (rest[0] === 'certificates') {
        // dynamic route certificates/{id} — certificates/new ও /templates ছাড়া বাকিটা detail page
        crumbs.push({ label: tBc('certificates_detail') });
      } else {
        crumbs.push({ label: humanize(second) });
      }
    }
  }

  return (
    <nav aria-label={tc('breadcrumbLabel')} className="px-4 lg:px-6 pt-3 pb-1 no-print">
      <ol className="flex items-center flex-wrap gap-1 text-xs text-gray-500">
        <li className="flex items-center text-gray-400">
          <Home size={12} />
        </li>
        {crumbs.map((c, i) => (
          <li key={i} className="flex items-center gap-1">
            <ChevronRight size={12} className="text-gray-300" />
            {c.href ? (
              <Link href={c.href} className="hover:text-[#1B4F72] hover:underline">{c.label}</Link>
            ) : (
              <span className="text-gray-700 font-medium truncate max-w-[200px]">{c.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

// অজানা/dynamic slug-এর জন্য fallback — hyphen সরিয়ে readable করা (এটি এক ধরনের safety net,
// আদর্শভাবে সব route উপরের mapping-এ থাকা উচিত)
function humanize(slug: string): string {
  return slug.replace(/[[\]]/g, '').replace(/-/g, ' ');
}
