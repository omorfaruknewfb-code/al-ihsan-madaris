# আল-ইহসান মাদারিস — UI/UX + Functional Audit Report
## Batch 2 — M10 Promotion, M11 Fee Collection, M12 General Accounts, M13 Zakat/Fitra/Sadakah, M14 Donation, M15 Orphan Sponsor, M16 Loan

**ভিত্তি:** Batch 1-এর ধারাবাহিকতা। কোডবেস স্ক্যান + Blueprint v1.0/v1.1/v1.2/v1.3।
**Verification:** প্রতিটি ফিক্সের পর `npx tsc --noEmit` ও `npx eslint src` — পুরো প্রজেক্টে ক্লিন (0 error, 0 warning)।

---

## সারসংক্ষেপ

| Severity | পাওয়া গেছে | ফিক্স হয়েছে |
|---|---|---|
| 🔴 Critical | 3 | 3 |
| 🟡 Important | 3 | 3 |
| 🟢 Polish | 2 | 0 (নোট করা হয়েছে) |

এই ব্যাচে Batch 1-এর তুলনায় বেশি ফিক্স নিজে থেকে করা হয়েছে, কারণ এগুলো হয় (ক) Blueprint-এর স্পষ্ট HARD CONSTRAINT-এর সরাসরি লঙ্ঘন (judgment call নয়), অথবা (খ) আগে থেকেই approved প্যাটার্নের পুনরাবৃত্তি (server-side search, aria-label, EmptyState)।

---

## 🔴 Critical — সমাধান হয়েছে

### C4 — Accountant "Void/বাতিল" করতে পারছিলেন, যেখানে Blueprint স্পষ্টভাবে নিষেধ করে
**Module:** M11 Fee Collection
**Blueprint রেফারেন্স:** Master v1.0 §৩.৬ Permission Matrix — "Void/বাতিল" সারিতে Accountant কলামে সরাসরি **✗** লেখা আছে (SA/MA/Principal = ✓, Accountant = ✗)।

**সমস্যা ছিল:** `fees/page.tsx`-এ পুরো পেজ (এবং Void বাটন সহ) `madrasa_admin`, `principal`, ও `accountant` — তিনজনের জন্যই সমানভাবে খোলা ছিল। কোনো আলাদা role-check ছাড়াই Accountant একটা ফি রসিদ Void/বাতিল করতে পারতেন — এটা আর্থিক নিয়ন্ত্রণের একটা বড় ফাঁক (একজন হিসাবরক্ষক নিজের ভুল বা বেঠিক এন্ট্রি নিজেই "approve" ছাড়া মুছে ফেলতে পারতেন)।

**ফিক্স (দুই স্তরে — Blueprint-এর নিজস্ব নীতি "Client-side শুধু UX, আসল enforce Server-side" অনুযায়ী):**
1. **UI:** Void বাটন এখন শুধু Admin/Principal দেখতে পাবেন (`hasRole('madrasa_admin') || hasRole('principal')`)।
2. **Client function guard:** `handleVoid()`-এর ভেতরেও role check যোগ — সরাসরি API call করলেও ব্লক হবে।
3. **Firestore Security Rules (`firestore.rules`) — আসল enforcement:** `student_fees` collection-এর `update` rule-এ শর্ত যোগ করা হয়েছে — Accountant edit করতে পারবেন (ফি আদায়/সংশোধন), কিন্তু `status` field-কে `'deleted'`-এ পরিবর্তন করতে (অর্থাৎ Void করতে) **পারবেন না**। Admin/Principal-এর জন্য কোনো restriction নেই।

```javascript
// আগে:
allow update: if (isMadrasaAdminOrPrincipal(...) || isAccountant(...)) && tenantImmutable();

// এখন:
allow update: if (isMadrasaAdminOrPrincipal(...)
              || (isAccountant(...) && request.resource.data.status != 'deleted'))
             && tenantImmutable();
```
> ⚠️ **এই rule পরিবর্তন deploy করতে হবে:** `firebase deploy --only firestore:rules`

---

### C5 — General Accounts-এর Income ফর্মে "অনুদান" ক্যাটাগরি ছিল — সরাসরি HARD CONSTRAINT ভঙ্গ করছিল
**Module:** M12 General Accounts
**Blueprint রেফারেন্স:** Master v1.0 §৮.২ (Financial Balance Formula) ও M14 — স্পষ্ট লেখা আছে: *"Donation Income → T30 `donors` collection — T27 `accounts_income`-এ যাবে না"* এবং balance formula-তেও আলাদা লাইন: *"অনুদান তহবিল (T30 Donation Income − ব্যয়) // T27-এ নয়"*।

**সমস্যা ছিল:** `accounts/page.tsx`-এর `INCOME_CATEGORIES` তালিকায় **"অনুদান"** ও **"সরকারি অনুদান"** সরাসরি option হিসেবে ছিল। কেউ এখান থেকে একটা অনুদান এন্ট্রি করলে সেটা T27 (`accounts_income`)-এ চলে যেত — যা:
- Blueprint-এর নিজস্ব Balance Formula ভেঙে দেয় (অনুদান তহবিলের হিসাব ভুল হবে)
- ডেডিকেটেড Donation Fund (M14, donor profile/receipt/SMS ট্র্যাকিং সহ) module-টাকে বাইপাস করে ফেলে — সেই donation-এর কোনো Donor Profile, Receipt ID, বা history তৈরি হতো না।

**ফিক্স:** `INCOME_CATEGORIES` থেকে "অনুদান" ও "সরকারি অনুদান" সরিয়ে ফেলা হয়েছে। এখন থেকে সব donation entry বাধ্যতামূলকভাবে "অনুদান তহবিল" (M14 Donation Fund) পেজ থেকেই করতে হবে, যেখানে এটা সঠিকভাবে T30-এ যায়।

> ⚠️ **পুরনো ডেটার ব্যাপারে সিদ্ধান্ত লাগবে:** যদি আগে থেকেই T27-এ category='অনুদান'/'সরকারি অনুদান' দিয়ে কোনো এন্ট্রি করা থাকে, সেগুলো এখনো ভুল জায়গায় আছে — এটা একটা **data migration সিদ্ধান্ত** (পুরনো এন্ট্রি T30-এ সরানো হবে, নাকি historical record হিসেবে রেখে দেওয়া হবে) — কোড দিয়ে সমাধান করার বিষয় না, তাই ফিক্স করিনি, আপনার সিদ্ধান্ত লাগবে।

---

### C1 (ধারাবাহিকতা) — Fee Collection পেজে Search/Filter bug — সমাধান হয়েছে
**Module:** M11 Fee Collection
Batch 1-এ Student/Teacher/Staff পেজে যে বাগ পাওয়া গিয়েছিল (search শুধু বর্তমান পাতায় কাজ করত), ঠিক একই বাগ Fee পেজেও ছিল — এবং **filterStatus (Paid/Partial/Unpaid) বাটনও client-side-এ filter করত**।

**ফিক্স (Batch 1-এর approved প্যাটার্ন অনুসরণ করে):**
- Status filter এখন server-side query-র অংশ (`where('paymentStatus','==',status)`) — filter বদলালে pagination সঠিকভাবে ১ম পাতায় reset হয়।
- Search এখন ছাত্রের নাম (`studentName`) ও Receipt Number — দুটোতে server-side prefix-query (৪০০ms debounce)।
- অনেক ফলাফল পাওয়া গেলে "সবচেয়ে কাছাকাছি ৩০টি দেখানো হচ্ছে" নোটিশ — Batch 1-এর মতোই।
- নতুন Composite Index যোগ (`firestore.indexes.json`): `student_fees` কালেকশনে ৫টা — status+paymentStatus+paymentDate, status+studentName, status+receiptNumber, ও filter+search কম্বিনেশনের জন্য আরও দুটো।

---

## 🟡 Important — সমাধান হয়েছে

### I5 — হার্ডকোড বাংলা টেক্সট (i18n bypass) — Fee, Accounts, Loans পেজে
মোট **১১টা জায়গায়** hardcoded Bangla toast message পাওয়া গেছে (Fee পেজে ৭টা, Accounts-এ ৫টা, Loans-এ ২টা — কিছু overlap/duplicate সহ) — সব `t()` key দিয়ে প্রতিস্থাপন করা হয়েছে। Loans পেজের ২টার জন্য আগে থেকেই তৈরি কিন্তু **অব্যবহৃত** key পাওয়া গেছে (`cannotExceedRemaining`, `saveFailed`) — Batch 1-এর মতো একই প্যাটার্ন, ডেভেলপার key বানিয়েছিলেন কিন্তু ব্যবহার করতে ভুলে গিয়েছিলেন।

### I6 (ধারাবাহিকতা, C3) — EmptyState কম্পোনেন্ট এই ব্যাচের ৭টা ফাইলে প্রয়োগ করা হয়েছে
Batch 1-এ চিহ্নিত হয়েছিল যে shared `EmptyState` কম্পোনেন্ট মাত্র ২/৬৪ পেজে ব্যবহৃত (`zakat-fund` তার একটা)। এই ব্যাচের বাকি পেজগুলোতে (Promotion, Fees, Accounts, Cash Closing, Donations ×২, Orphan Sponsors ×২, Loans) manually লেখা empty-state block পাওয়া গেছে — সবগুলোই প্রায় হুবহু একই প্যাটার্নে লেখা ছিল (`<Icon size={32} className="...text-gray-300"/><p>{t('...')}</p>`), তাই **নিরাপদে mechanical swap করা সম্ভব হয়েছে** — ৯টা instance, ৭টা ফাইলে, শেয়ার্ড কম্পোনেন্টে প্রতিস্থাপন করা হয়েছে। Promotion পেজের একটাতে action-link (`"প্রথম Promotion শুরু করুন"`) ছিল — `EmptyState`-এর `action` prop দিয়ে সেটাও সংরক্ষণ করা হয়েছে।

### C2 (ধারাবাহিকতা) — Aria-label — যাচাই সম্পন্ন
Batch 1-এর project-wide fix ইতিমধ্যে এই ব্যাচের সব ফাইল কভার করেছিল (আগের স্ক্রিপ্ট পুরো `src/app/**` জুড়ে চলেছিল)। এই ব্যাচে নতুন করে চেক করে **০টা** icon-only unlabeled বাটন পাওয়া গেছে — কিছু ফিক্স করার দরকার হয়নি।

---

## ✅ ভালো দিক (Blueprint সঠিকভাবে মানা হয়েছে — এই ব্যাচে)

- **Void/Reversal (M12, R08):** `accounts/page.tsx`-এ `originalEntryId`, password re-confirm, Firestore transaction — সব সঠিকভাবে বাস্তবায়িত। এটা একটা ভালো reference implementation।
- **Zakat/Fitra/Sadakah (M13):** তিনটা তহবিল `fundType` field দিয়ে সঠিকভাবে আলাদা, একসাথে মিশছে না — কোডে স্পষ্ট comment দিয়ে এই সিদ্ধান্ত ব্যাখ্যাও করা আছে।
- **Donation Fund (M14):** Donation সঠিকভাবে `donors` (T30) collection-এ যাচ্ছে, `accounts_income` (T27)-এ না — Blueprint অনুযায়ী।
- **Loan Approval Tier (M16):** ≤৫K→Accountant, ৫K-৫০K→Principal, ৫০K+→Admin — সঠিকভাবে বাস্তবায়িত, এবং higher role সব lower tier-ও approve করতে পারেন (যৌক্তিক hierarchy)। সুদ/মুনাফার কোনো field নেই — শরীয়াহ compliance ঠিক আছে।
- **Hostel বাজার (M17, আগাম চেক):** `hostel/page.tsx` সঠিকভাবে `boarding_categories` (T33) ব্যবহার করে, General বাজারের (T06) সাথে মিশছে না।

---

## 🟢 Polish (নোট করা হয়েছে, ফিক্স করা হয়নি — কম গুরুত্বপূর্ণ)

### P3 — General Accounts-এর "বাজার" (Bazaar) ক্যাটাগরি Blueprint-এর নির্দিষ্ট পদ্ধতিতে নেই
Blueprint M12 বলে General বাজার Entry-তে `expenseCategory: 'bazaar'` field থাকা উচিত এবং category-গুলো T06 Settings-এর `generalBazaarCategories`(Admin কাস্টমাইজযোগ্য) থেকে আসা উচিত। বর্তমানে "বাজার" শুধু `EXPENSE_CATEGORIES`-এর একটা স্ট্যাটিক স্ট্রিং — dynamic Admin-configurable category বা `expenseCategory` field marking নেই। এটা একটা ফিচার-সংযোজন (নতুন Settings UI + data model field দরকার), বাগ-ফিক্স নয় — তাই architecture সিদ্ধান্ত হিসেবে রেখে দিলাম, অনুমতি পেলে করবো।

### P4 — কিছু Stat Card-এ default Tailwind `blue-*` (Blueprint Accent #2E86AB নয়)
৮টা ফাইলেই (Fees, Accounts, Zakat, Donations, Orphan-Sponsors, Loans) "নিরপেক্ষ" ধরনের Stat Card-এ ধারাবাহিকভাবে `blue-100`/`blue-600`/`blue-700` ব্যবহৃত — এটা Batch 1-এর মতো true inconsistency না (সব জায়গায় একই shade, একই প্যাটার্নে ব্যবহৃত), বরং Blueprint-এর ডিফাইন করা Accent color (#2E86AB Teal Blue) ব্যবহার না করে Tailwind ডিফল্ট ব্যবহারের একটা সাধারণ প্যাটার্ন। ভিজ্যুয়ালি ভাঙা কিছু না, কিন্তু pixel-perfect Blueprint compliance-এর জন্য চাইলে ৮ ফাইলে একসাথে `blue-100→[#2E86AB]/10`, `blue-600/700→[#2E86AB]` করে দেওয়া যায় — ছোট কিন্তু ৮ ফাইল জুড়ে, তাই অনুমতি সাপেক্ষে রাখলাম।

---

## এই ব্যাচে যা ফিক্স করা হয়েছে (ফাইল-ভিত্তিক তালিকা)

| ফাইল | পরিবর্তন |
|---|---|
| `firestore.rules` | `student_fees` update rule-এ Accountant-এর Void করার path ব্লক |
| `src/app/dashboard/madrasa-admin/fees/page.tsx` | Void বাটন Admin/Principal-only, server-side search+filter (Batch1 প্যাটার্ন), হার্ডকোড টেক্সট ফিক্স, EmptyState swap |
| `src/app/dashboard/madrasa-admin/accounts/page.tsx` | "অনুদান"/"সরকারি অনুদান" income category সরানো, ৫টা হার্ডকোড টেক্সট ফিক্স, EmptyState swap |
| `src/app/dashboard/madrasa-admin/accounts/cash-closing/page.tsx` | EmptyState swap |
| `src/app/dashboard/madrasa-admin/donations/page.tsx` | EmptyState swap (২ জায়গায়) |
| `src/app/dashboard/madrasa-admin/orphan-sponsors/page.tsx` | EmptyState swap (২ জায়গায়) |
| `src/app/dashboard/madrasa-admin/loans/page.tsx` | ২টা হার্ডকোড টেক্সট ফিক্স (আগে থেকে থাকা অব্যবহৃত key ব্যবহার), EmptyState swap |
| `src/app/dashboard/madrasa-admin/promotion/page.tsx` | EmptyState swap (২ জায়গায়, action link সহ) |
| `src/messages/bn.json`, `src/messages/en.json` | নতুন key: `fees.error*` (৮টা), `fees.searchCappedNotice`, `fees.noResults`, `accounts.error*` (৪টা) |
| `firestore.indexes.json` | `student_fees` কালেকশনে ৫টা নতুন Composite Index |

**Verification:**
```
npx tsc --noEmit     → ক্লিন (0 error) — পুরো প্রজেক্ট
npx eslint src        → ক্লিন (0 error, 0 warning) — পুরো প্রজেক্ট
npm run build         → TypeScript ধাপ ক্লিন; static export ধাপ sandbox-এ
                         .env.local না থাকার কারণে আটকায় (পূর্ব-বিদ্যমান
                         সীমাবদ্ধতা, কোডের সমস্যা নয়)
```

---

## অনুমতি লাগবে এমন আইটেম (এই ব্যাচ থেকে)

1. **P3** — General বাজার Entry-কে Blueprint-এর নির্দিষ্ট পদ্ধতিতে (Admin-configurable T06 category + `expenseCategory` field) নিয়ে যাওয়া — নতুন ফিচার তৈরি, শুধু বাগ-ফিক্স না।
2. **P4** — Stat Card-এর `blue-*` রঙ Blueprint Accent (#2E86AB)-এ ৮ ফাইল জুড়ে align করা।
3. **পুরনো ডেটা মাইগ্রেশন** (C5-এর নোট) — যদি ইতিমধ্যে ভুল category-তে ঢোকা donation entry থাকে, সেগুলোর কী করা হবে সে সিদ্ধান্ত।

---

## পরের ব্যাচ

M17 Hostel, M18 Library, M19 Notice, M20 Document Storage বাকি আছে (আগেই সংক্ষিপ্তভাবে Hostel-এর বাজার-ক্যাটাগরি সঠিকভাবে আলাদা পেয়েছি, তবে পুরো module এখনো audit করা হয়নি)। এরপর M21 Reports (৩২টা), M22 Subscription, M23 CMS, M24 Security — এবং Super Admin প্যানেলের পেজগুলো।
