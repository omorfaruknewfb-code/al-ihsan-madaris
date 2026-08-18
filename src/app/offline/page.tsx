'use client';

import { useEffect, useState } from 'react';

export default function OfflinePage() {
  const [online, setOnline] = useState(false);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 px-6">
      <section className="max-w-md rounded-2xl bg-white p-8 text-center shadow-sm border border-gray-100">
        <h1 className="text-xl font-semibold text-gray-900">ইন্টারনেট সংযোগ নেই</h1>
        <p className="mt-3 text-sm text-gray-600">
          সংযোগ ফিরে এলে পেজটি পুনরায় লোড করুন। সংরক্ষিত offline data থাকলে সংযোগ ফিরে পাওয়ার পর sync হবে।
        </p>
        {online && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 rounded-lg bg-[#1B4F72] px-4 py-2 text-sm font-medium text-white hover:bg-[#163f5b]"
          >
            পুনরায় লোড করুন
          </button>
        )}
      </section>
    </main>
  );
}
