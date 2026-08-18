'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  LayoutDashboard, Users, GraduationCap, BookOpen, ClipboardList,
  DollarSign, FileText, Building2, Library, Bell, Settings,
  Menu, BarChart2, BookMarked, Home, Package, School, ShieldCheck,
  Ticket, CreditCard, HandCoins, HeartHandshake, Heart,
  Award, ArrowRightCircle, Landmark, Globe, AlertTriangle, Wallet, CalendarOff,
} from 'lucide-react';

function TabIcon({ name }: { name: string }) {
  const size = 20;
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
    case 'ShieldCheck':     return <ShieldCheck size={size} />;
    default:                return <LayoutDashboard size={size} />;
  }
}

interface NavItemLike { href: string; icon: string; labelKey: string }

export function MobileBottomTabBar({
  navItems, isActive, onMoreClick,
}: {
  navItems: readonly NavItemLike[];
  isActive: (href: string) => boolean;
  onMoreClick: () => void;
}) {
  const tNav = useTranslations('nav');
  const tc = useTranslations('common');

  // প্রথম ৪টি module + "আরো" (hamburger toggle) — মোট ৫ slot (Blueprint v1.1 §3.2)
  const mainItems = navItems.slice(0, 4);
  const hasMore = navItems.length > 4;

  if (mainItems.length === 0) return null;

  return (
    <nav
      aria-label={tc('bottomNavLabel')}
      className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-gray-200 flex items-stretch no-print"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {mainItems.map(item => {
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-2 min-h-[56px] text-[10px] font-medium transition-colors
              ${active ? 'text-[#1B4F72]' : 'text-gray-500'}`}
          >
            <TabIcon name={item.icon} />
            <span className="truncate max-w-[64px]">{tNav(item.labelKey)}</span>
          </Link>
        );
      })}
      {hasMore && (
        <button
          onClick={onMoreClick}
          className="flex-1 flex flex-col items-center justify-center gap-0.5 py-2 min-h-[56px] text-[10px] font-medium text-gray-500"
          aria-label={tc('openMenu')}
        >
          <Menu size={20} />
          <span>{tc('more')}</span>
        </button>
      )}
    </nav>
  );
}
