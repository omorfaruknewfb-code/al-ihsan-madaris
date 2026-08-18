'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslations } from 'next-intl';
import { TrialBanner } from '@/components/TrialBanner';
import { TrialExpiryModal } from '@/components/TrialExpiryModal';
import { SessionTimeoutModal } from '@/components/SessionTimeoutModal';
import { MaintenanceGate } from '@/components/MaintenanceGate';
import { LanguageToggle } from '@/components/layout/LanguageToggle';
import { Breadcrumb } from '@/components/layout/Breadcrumb';
import { MobileBottomTabBar } from '@/components/layout/MobileBottomTabBar';
import {
  LayoutDashboard, Users, GraduationCap, BookOpen, ClipboardList,
  DollarSign, FileText, Building2, Library, Bell, Settings,
  LogOut, Menu, X, ChevronRight, BarChart2, BookMarked,
  Home, Package, School, ShieldCheck, Ticket, CreditCard, HandCoins, HeartHandshake, Heart,
  Award, ArrowRightCircle, Landmark, Globe, AlertTriangle, Wallet, CalendarOff,
  User as UserIcon, KeyRound, History,
} from 'lucide-react';
import { NotificationBell } from '@/components/layout/NotificationBell';

// ─── Nav items defined OUTSIDE component — same on server & client ───
// labelKey → messages/{bn,en}.json-এর "nav" namespace-এর key (v1.1 §১ — i18n)
const allNavItems = [
  // Super Admin
  { href: '/dashboard/super-admin',          icon: 'LayoutDashboard', labelKey: 'dashboard',      roles: ['super_admin', 'platform_admin'] },
  { href: '/dashboard/super-admin/madrasas', icon: 'School',          labelKey: 'madrasas',        roles: ['super_admin', 'platform_admin'] },
  { href: '/dashboard/super-admin/packages',          icon: 'Package',         labelKey: 'packages',        roles: ['super_admin'] },
  { href: '/dashboard/super-admin/support-tickets',   icon: 'Ticket',          labelKey: 'supportTickets',  roles: ['super_admin', 'platform_admin'] },
  { href: '/dashboard/super-admin/audit-log',         icon: 'ShieldCheck',     labelKey: 'auditLog',        roles: ['super_admin', 'platform_admin'] },
  { href: '/dashboard/super-admin/platform-settings', icon: 'Settings',        labelKey: 'platformSettings', roles: ['super_admin'] },
  // Madrasa Admin / Principal
  { href: '/dashboard/madrasa-admin',                  icon: 'LayoutDashboard', labelKey: 'dashboard',   roles: ['madrasa_admin', 'principal', 'accountant'] },
  { href: '/dashboard/madrasa-admin/students',         icon: 'GraduationCap',   labelKey: 'students',    roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/teachers',         icon: 'Users',           labelKey: 'teachers',    roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/staff',            icon: 'Users',           labelKey: 'staff',       roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/staff-tasks',      icon: 'ClipboardList',   labelKey: 'staffTasks',  roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/salary',           icon: 'Wallet',          labelKey: 'salary',      roles: ['madrasa_admin', 'principal', 'accountant'] },
  { href: '/dashboard/madrasa-admin/leave',            icon: 'CalendarOff',     labelKey: 'leave',       roles: ['madrasa_admin', 'principal', 'teacher'] },
  { href: '/dashboard/madrasa-admin/attendance',       icon: 'ClipboardList',   labelKey: 'attendance',  roles: ['madrasa_admin', 'principal', 'teacher'] },
  { href: '/dashboard/madrasa-admin/fees',             icon: 'DollarSign',      labelKey: 'fees',        roles: ['madrasa_admin', 'principal', 'accountant'] },
  { href: '/dashboard/madrasa-admin/exams',            icon: 'BookOpen',        labelKey: 'exams',       roles: ['madrasa_admin', 'principal', 'teacher'] },
  { href: '/dashboard/madrasa-admin/accounts',         icon: 'BarChart2',       labelKey: 'accounts',    roles: ['madrasa_admin', 'principal', 'accountant'] },
  { href: '/dashboard/madrasa-admin/zakat-fund',       icon: 'HandCoins',       labelKey: 'zakat',       roles: ['madrasa_admin', 'principal', 'accountant', 'auditor'] },
  { href: '/dashboard/madrasa-admin/donations',        icon: 'HeartHandshake',  labelKey: 'donation',    roles: ['madrasa_admin', 'principal', 'accountant', 'auditor'] },
  { href: '/dashboard/madrasa-admin/orphan-sponsors',  icon: 'Heart',           labelKey: 'orphan',      roles: ['madrasa_admin', 'principal', 'accountant', 'auditor'] },
  { href: '/dashboard/madrasa-admin/hostel',           icon: 'Building2',       labelKey: 'hostel',      roles: ['madrasa_admin', 'principal', 'hostel_manager'] },
  { href: '/dashboard/madrasa-admin/library',          icon: 'Library',         labelKey: 'library',     roles: ['madrasa_admin', 'principal', 'library_manager'] },
  { href: '/dashboard/madrasa-admin/loans',            icon: 'Landmark',        labelKey: 'loan',        roles: ['madrasa_admin', 'principal', 'accountant', 'auditor'] },
  { href: '/dashboard/madrasa-admin/certificates',     icon: 'Award',           labelKey: 'certificates', roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/promotion',        icon: 'ArrowRightCircle',labelKey: 'promotion',   roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/notices',          icon: 'Bell',            labelKey: 'notices',     roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/reports',          icon: 'FileText',        labelKey: 'reports',     roles: ['madrasa_admin', 'principal', 'accountant', 'auditor'] },
  { href: '/dashboard/madrasa-admin/subscription',     icon: 'CreditCard',      labelKey: 'subscription', roles: ['madrasa_admin'] },
  { href: '/dashboard/madrasa-admin/documents',        icon: 'BookMarked',      labelKey: 'documents',   roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/website-cms',      icon: 'Globe',           labelKey: 'website',     roles: ['madrasa_admin'] },
  { href: '/dashboard/madrasa-admin/sync-conflicts',   icon: 'AlertTriangle',   labelKey: 'syncConflicts', roles: ['madrasa_admin', 'principal'] },
  { href: '/dashboard/madrasa-admin/settings',         icon: 'Settings',        labelKey: 'settings',    roles: ['madrasa_admin'] },
  // Teacher
  { href: '/dashboard/teacher', icon: 'LayoutDashboard', labelKey: 'dashboard', roles: ['teacher'] },
  // Parent / Student / Donor
  { href: '/dashboard/parent',  icon: 'Home', labelKey: 'home',        roles: ['parent'] },
  { href: '/dashboard/student', icon: 'Home', labelKey: 'myPortal',    roles: ['student'] },
  { href: '/dashboard/parent',  icon: 'Home', labelKey: 'donorPortal', roles: ['donor'] },
] as const;

// Map icon name string → component (avoids JSX in module-level const → no hydration mismatch)
function NavIcon({ name }: { name: string }) {
  const size = 18;
  switch (name) {
    case 'LayoutDashboard': return <LayoutDashboard size={size} />;
    case 'School':          return <School size={size} />;
    case 'Package':         return <Package size={size} />;
    case 'GraduationCap':  return <GraduationCap size={size} />;
    case 'Users':           return <Users size={size} />;
    case 'ClipboardList':   return <ClipboardList size={size} />;
    case 'DollarSign':      return <DollarSign size={size} />;
    case 'BookOpen':        return <BookOpen size={size} />;
    case 'BarChart2':       return <BarChart2 size={size} />;
    case 'Building2':       return <Building2 size={size} />;
    case 'Library':         return <Library size={size} />;
    case 'Bell':            return <Bell size={size} />;
    case 'FileText':        return <FileText size={size} />;
    case 'Settings':        return <Settings size={size} />;
    case 'Home':            return <Home size={size} />;
    case 'BookMarked':      return <BookMarked size={size} />;
    case 'Ticket':          return <Ticket size={size} />;
    case 'CreditCard':      return <CreditCard size={size} />;
    case 'HandCoins':       return <HandCoins size={size} />;
    case 'HeartHandshake':  return <HeartHandshake size={size} />;
    case 'Heart':           return <Heart size={size} />;
    case 'Award':           return <Award size={size} />;
    case 'ArrowRightCircle': return <ArrowRightCircle size={size} />;
    case 'Landmark':        return <Landmark size={size} />;
    case 'Globe':           return <Globe size={size} />;
    case 'AlertTriangle':   return <AlertTriangle size={size} />;
    case 'Wallet':          return <Wallet size={size} />;
    case 'CalendarOff':     return <CalendarOff size={size} />;
    default:                return <LayoutDashboard size={size} />;
  }
}

const subscribeNoop = () => () => {};

// ─── Sidebar content — hoisted OUTSIDE the component (module scope) ───
// react-hooks/static-components ফিক্স: render-এর ভেতরে component definition
// নিষিদ্ধ (প্রতিবার নতুন component তৈরি হলে state reset হয়ে যায়)। তাই এটি
// props-driven module-level function হিসেবে রাখা হলো, Desktop ও Mobile উভয়
// sidebar একই component reuse করে।
interface SidebarContentProps {
  isSuperAdmin: boolean;
  role: string;
  navItems: typeof allNavItems[number][];
  isActive: (href: string) => boolean;
  userInitial: string;
  userName: string;
  userEmail: string;
  loggingOut: boolean;
  onLogout: () => void;
}

function SidebarContent({
  isSuperAdmin, role, navItems, isActive, userInitial, userName, userEmail, loggingOut, onLogout,
}: SidebarContentProps) {
  const tc = useTranslations('common');
  const tRoles = useTranslations('roles');
  const tNav = useTranslations('nav');
  const tAuth = useTranslations('auth');
  return (
    <div className="flex flex-col h-full">
      {/* Logo */}
      <div className="px-4 py-5 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-white/20 rounded-lg flex items-center justify-center text-white flex-shrink-0">
            {isSuperAdmin ? <ShieldCheck size={18} /> : <GraduationCap size={18} />}
          </div>
          <div className="min-w-0">
            <p className="text-white font-semibold text-sm leading-tight">{tc('appName')}</p>
            <p className="text-blue-300 text-xs">{role ? tRoles(role) : ''}</p>
          </div>
        </div>
      </div>

      {/* Nav Items */}
      <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
        {navItems.map(item => {
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all group ${
                active
                  ? 'bg-white/20 text-white'
                  : 'text-blue-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className={active ? 'text-white' : 'text-blue-300 group-hover:text-white'}>
                <NavIcon name={item.icon} />
              </span>
              <span className="flex-1">{tNav(item.labelKey)}</span>
              {active && <ChevronRight size={14} className="text-blue-300 flex-shrink-0" />}
            </Link>
          );
        })}
      </nav>

      {/* User Info + Logout */}
      <div className="px-3 py-4 border-t border-white/10">
        <div className="flex items-center gap-3 px-3 py-2 mb-1">
          <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-white text-sm font-semibold flex-shrink-0">
            {userInitial || <Users size={14} />}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-white text-xs font-medium truncate">{userName || tc('loading')}</p>
            <p className="text-blue-300 text-xs truncate">{userEmail}</p>
          </div>
        </div>
        <button
          onClick={onLogout}
          disabled={loggingOut}
          className="w-full flex items-center gap-2 px-3 py-2 text-blue-200 hover:text-white hover:bg-white/10 rounded-lg text-sm transition-colors"
        >
          <LogOut size={16} />
          {loggingOut ? tAuth('loggingOut') : tAuth('logout')}
        </button>
        {/* Footer credit — Blueprint v1.1 §২.৬ (Version, Copyright) */}
        <Link
          href="/about-developer"
          className="block text-center text-[11px] text-blue-300/60 hover:text-blue-200 mt-3 pt-3 border-t border-white/5 transition-colors"
        >
          {tc('developerCredit')}
        </Link>
      </div>
    </div>
  );
}

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { userData, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const tRoles = useTranslations('roles');
  const tc = useTranslations('common');
  const tProfile = useTranslations('profile');
  const tActivity = useTranslations('activityLog');
  const tAuth = useTranslations('auth');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  // isMounted: server-এ false, client hydrate-এর পরে true
  // এটি user-dependent content-কে SSR mismatch থেকে বাঁচায়
  // useSyncExternalStore দিয়ে — effect-এর ভেতরে setState নয়
  const isMounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  // Route change হলে sidebar বন্ধ — render-time derived state pattern
  // (React-এর অফিসিয়াল "Adjusting state when a prop changes" পদ্ধতি, effect নয়)
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    setSidebarOpen(false);
    setAvatarMenuOpen(false);
  }

  const role = isMounted ? (userData?.role || '') : '';
  const userName = isMounted ? (userData?.name || '') : '';
  const userEmail = isMounted ? (userData?.email || '') : '';
  const userInitial = isMounted ? (userData?.name?.charAt(0) || '') : '';
  const isSuperAdmin = role === 'super_admin' || role === 'platform_admin';

  const navItems = allNavItems.filter(item =>
    !item.roles || (role && (item.roles as readonly string[]).includes(role))
  );

  const handleLogout = async () => {
    setLoggingOut(true);
    await signOut();
    router.push('/login');
  };

  const isActive = (href: string): boolean => {
    const roots = ['/dashboard/super-admin', '/dashboard/madrasa-admin', '/dashboard/teacher', '/dashboard/parent'];
    if (roots.includes(href)) return pathname === href;
    return pathname === href || pathname.startsWith(href + '/');
  };

  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-60 flex-col bg-[#1B4F72] flex-shrink-0 no-print">
        <SidebarContent
          isSuperAdmin={isSuperAdmin}
          role={role}
          navItems={navItems}
          isActive={isActive}
          userInitial={userInitial}
          userName={userName}
          userEmail={userEmail}
          loggingOut={loggingOut}
          onLogout={handleLogout}
        />
      </aside>

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <aside className="relative w-64 h-full bg-[#1B4F72] flex flex-col z-50 no-print">
            <button
              onClick={() => setSidebarOpen(false)}
              className="absolute top-4 right-4 text-white/60 hover:text-white z-10 p-3"
             aria-label={tc('close')}>
              <X size={20} />
            </button>
            <SidebarContent
              isSuperAdmin={isSuperAdmin}
              role={role}
              navItems={navItems}
              isActive={isActive}
              userInitial={userInitial}
              userName={userName}
              userEmail={userEmail}
              loggingOut={loggingOut}
              onLogout={handleLogout}
            />
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Topbar */}
        <header className="bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3 flex-shrink-0 no-print">
          <button
            onClick={() => setSidebarOpen(true)}
            className="lg:hidden p-3.5 rounded-lg text-gray-600 hover:bg-gray-100"
           aria-label={tc('openMenu')}>
            <Menu size={20} />
          </button>
          <div className="flex-1" />
          <LanguageToggle />
          {isMounted && role && (
            <span className="text-xs text-gray-500 bg-gray-100 px-3 py-1 rounded-full hidden sm:block">
              {role ? tRoles(role) : ''}
            </span>
          )}

          {/* Notification Bell — Blueprint v1.0 M19, Supplement v1.1 §8.6 */}
          {isMounted && userData?.madrasahId && <NotificationBell />}

          {/* User Avatar + Dropdown — Supplement v1.2 §6.2[H] */}
          <div className="relative">
            <button
              onClick={() => setAvatarMenuOpen(v => !v)}
              className="w-8 h-8 rounded-full bg-[#1B4F72] flex items-center justify-center text-white text-sm font-semibold overflow-hidden"
              aria-label={tProfile('myProfile')}
              aria-expanded={avatarMenuOpen}
            >
              {isMounted ? (userInitial || '?') : '?'}
            </button>
            {avatarMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setAvatarMenuOpen(false)} />
                <div className="absolute right-0 top-full mt-2 w-52 bg-white rounded-lg shadow-lg border border-gray-100 py-1.5 z-40">
                  <div className="px-3 py-2 border-b border-gray-100">
                    <p className="text-sm font-medium text-gray-900 truncate">{userName}</p>
                    <p className="text-xs text-gray-400 truncate">{userEmail}</p>
                  </div>
                  <Link
                    href="/dashboard/profile"
                    onClick={() => setAvatarMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    <UserIcon size={16} /> {tProfile('editProfile')}
                  </Link>
                  <Link
                    href="/dashboard/profile/password"
                    onClick={() => setAvatarMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    <KeyRound size={16} /> {tProfile('changePassword')}
                  </Link>
                  <Link
                    href="/dashboard/activity"
                    onClick={() => setAvatarMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    <History size={16} /> {tActivity('title')}
                  </Link>
                  <button
                    onClick={handleLogout}
                    disabled={loggingOut}
                    className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50 text-left"
                  >
                    <LogOut size={16} /> {loggingOut ? tAuth('loggingOut') : tAuth('logout')}
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Breadcrumb — Blueprint v1.1 §2.6 (Home > Module > Sub-page) */}
        <Breadcrumb navItems={navItems} />

        {/* Trial Banner */}
        <TrialBanner />

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto p-4 pb-20 lg:p-6 lg:pb-6">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar — Blueprint v1.1 §3.2/§3.6/§3.7 */}
      <MobileBottomTabBar navItems={navItems} isActive={isActive} onMoreClick={() => setSidebarOpen(true)} />

      {/* Trial Expiry Modal */}
      <TrialExpiryModal />

      {/* Session Timeout Modal — Supplement v1.2 §৬.১[E] */}
      <SessionTimeoutModal />
      <MaintenanceGate />
    </div>
  );
}
