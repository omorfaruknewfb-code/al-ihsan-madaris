'use client';

import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

const roleRedirects: Record<string, string> = {
  super_admin:    '/dashboard/super-admin',
  platform_admin: '/dashboard/super-admin',
  madrasa_admin:  '/dashboard/madrasa-admin',
  principal:      '/dashboard/madrasa-admin',
  teacher:        '/dashboard/madrasa-admin/attendance',
  accountant:     '/dashboard/madrasa-admin/fees',
  parent:         '/dashboard/parent',
  student:        '/dashboard/parent',
  auditor:        '/dashboard/madrasa-admin/reports',
  hostel_manager: '/dashboard/madrasa-admin',
  library_manager:'/dashboard/madrasa-admin',
  donor:          '/dashboard/parent',
};

export default function DashboardPage() {
  const { userData, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!userData) {
      router.replace('/login');
      return;
    }
    const dest = roleRedirects[userData.role] || '/dashboard/madrasa-admin';
    router.replace(dest);
  }, [userData, loading, router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="w-10 h-10 border-4 border-[#1B4F72] border-t-transparent rounded-full animate-spin" />
    </div>
  );
}
