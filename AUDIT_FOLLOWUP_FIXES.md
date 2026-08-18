# আল-ইহসান মাদারিস — Audit Follow-up: অনুমতি-অপেক্ষিত বাগগুলোর সমাধান

**ভিত্তি:** Batch 1 Audit Report-এ চিহ্নিত ৩টি Critical + ২টি Important (আংশিক) issue — এখন "অনেক ছাত্র/অনেক ব্যবহারকারী থাকলেও স্বাচ্ছন্দ্যে ব্যবহারযোগ্য" — এই মানদণ্ডে সমাধান করা হয়েছে।

---

## C1 — ✅ সমাধান হয়েছে: Search এখন পুরো মাদ্রাসার সব ছাত্র/শিক্ষক/স্টাফের মধ্যে খোঁজে (শুধু বর্তমান ৫০-রেকর্ড পাতায় নয়)

**Module:** M04 Student, M06 Teacher, M07 Staff
**যা ছিল:** Search box শুধু already-loaded ৫০টি রেকর্ডের মধ্যে client-side filter করত — মাদ্রাসায় ৫০+ ছাত্র থাকলে ২য়/৩য় পাতার কাউকে খুঁজলে "কোনো ফলাফল নেই" দেখাত। (ডেভেলপার নিজেও এই সীমাবদ্ধতা জানতেন — কোডে একটা disclaimer text রাখা ছিল "খোঁজ শুধু বর্তমান পৃষ্ঠায় কাজ করছে" — কিন্তু আসল সমাধান করা হয়নি।)

**যা করা হয়েছে (Server-side Search):**
- Firestore-এ native full-text/OR search নেই, তাই **prefix-range query** পদ্ধতি ব্যবহার করা হয়েছে (Firestore-এর standard কৌশল — `orderBy(field) + startAt(term) + endAt(term+'\uf8ff')`)।
- **ছাত্র (Student):** নাম (`nameBangla`) ও Student ID — দুটোতে আলাদা prefix query চালিয়ে merge/dedupe করা হয়। ক্লাস ফিল্টার নির্বাচিত থাকলে সেটাও query-তেই যুক্ত হয় (server-side)।
- **শিক্ষক (Teacher) ও স্টাফ (Staff):** নাম ও ফোন নম্বর — দুটোতে prefix query।
- টাইপ করার ৪০০ms পর query চলে (**debounce**) — প্রতি কি-স্ট্রোকে Firestore call যাওয়া থেকে রক্ষা করে (Blueprint v1.1 §৫.১ "Firestore Query Optimization" নীতি অনুসরণ করে)।
- ফলাফল সর্বোচ্চ ৩০+৩০=৬০ (dedupe-এর পর সাধারণত কম) — এই সীমার বেশি হলে UI-তে স্পষ্ট নোটিশ: *"অনেক ফলাফল পাওয়া গেছে — সবচেয়ে কাছাকাছি ৩০টি দেখানো হচ্ছে, আরও নির্দিষ্ট করে লিখুন"* — যাতে অনেক ছাত্র থাকা বড় মাদ্রাসাতেও ব্যবহারকারী বিভ্রান্ত না হন।
- **ক্লাস ফিল্টার এখন server-side** — আগে এটাও client-side-এ filter হতো (একই বাগ), এখন query-তেই প্রয়োগ হয়, তাই ফিল্টার বদলালে pagination সঠিকভাবে ১ম পাতায় reset হয়।
- Pagination বাটন (Next/Prev) search mode-এ hide করা হয়েছে যেহেতু search ফলাফল একটা flat capped list, cursor-pagination প্রযোজ্য নয় — এতে বিভ্রান্তি হবে না।

**Trade-off যা সচেতনভাবে নেওয়া হয়েছে (স্বচ্ছতার জন্য জানানো হলো):**
- Student search-এ Roll Number দিয়ে সরাসরি খোঁজা বাদ দেওয়া হয়েছে (নাম ও ID-এর তুলনায় কম ব্যবহৃত) — কারণ Firestore-এ একসাথে ৩টি ভিন্ন ফিল্ডে OR-search করতে হলে অনেকগুলো Composite Index ও query দরকার হতো, যা জটিলতা বাড়াতো ছোট উপকারের জন্য। ভবিষ্যতে দরকার হলে সহজেই যোগ করা যাবে (একই প্যাটার্নে আরেকটা query)।
- Teacher search-এ "বিষয় (subject)" দিয়ে খোঁজা বাদ দেওয়া হয়েছে — কারণ Firestore শুধু **prefix match** করতে পারে ("কুর" লিখলে "কুরআন" মিলবে, কিন্তু "রআন" লিখলে মিলবে না — এটা substring search নয়)। এটা প্রয়োগ করলে ব্যবহারকারীকে ভুল আশ্বাস দেওয়া হতো যে এটা পূর্ণাঙ্গ সার্চ। সত্যিকারের substring/full-text সার্চ (যেমন "শব্দের যেকোনো অংশ দিয়ে খোঁজা") চাইলে Algolia বা Typesense-এর মতো external search index লাগবে — এটা একটা বড় architecture addition, তাই এখানে যোগ করিনি।

**নতুন Firestore Composite Index যোগ করা হয়েছে (`firestore.indexes.json`)** — deploy করার আগে অবশ্যই লাগবে:
```
students: madrasahId + classId + status + nameBangla
students: madrasahId + status + studentId
teachers: madrasahId + status + phoneNumber
staff:    madrasahId + status + phoneNumber
```
> ⚠️ **Deploy করতে ভুলবেন না:** `firebase deploy --only firestore:indexes`

---

## C2 — ✅ সমাধান হয়েছে: Icon-only বাটনে aria-label (Screen Reader Accessibility)

**Scope:** পুরো প্রজেক্ট (শুধু batch 1 নয়)

**যা করা হয়েছে:**
1. যে ৪৫টি বাটনে আগে থেকেই `title={...}` ছিল (visual tooltip), সবগুলোতে **একই মান দিয়ে `aria-label`** যোগ করা হয়েছে — ঝুঁকিহীন, mechanical fix, কোনো visual পরিবর্তন হয়নি।
2. এরপর যে ২০টি icon-only বাটনে `title`-ও ছিল না, `aria-label`-ও ছিল না, কোনো visible text-ও ছিল না (screen reader user-এর জন্য সম্পূর্ণ silent বাটন — যেমন Close/✕, Delete/🗑️, Edit/✎, Menu/☰) — প্রতিটার icon চিনে সঠিক অর্থপূর্ণ label বসানো হয়েছে (`common.close`, `common.delete`, `common.edit`, নতুন `common.openMenu`/`common.closeMenu`)।

**মোট ফিক্স হয়েছে ৬৫টি বাটন, ২৪টি ফাইল জুড়ে** — এখন screen reader ব্যবহারকারী (দৃষ্টি প্রতিবন্ধী শিক্ষক/অভিভাবক/স্টাফ) প্রতিটা icon বাটনের কাজ শুনে বুঝতে পারবেন।

---

## App-wide শেয়ার্ড কম্পোনেন্টে রঙ ও Loading-message সংশোধন

- `src/components/ui/Toast.tsx` (সব পেজের success/error/info নোটিফিকেশন): `info` variant-এর রঙ ডিফল্ট Tailwind blue থেকে Blueprint v1.1 §২.২-এর সংজ্ঞায়িত **Primary Accent #2E86AB** (Teal Blue)-এ পরিবর্তন করা হয়েছে — এখন পুরো অ্যাপের প্রতিটি info toast-এ Blueprint-এর নিজস্ব রঙ ব্যবহৃত হবে।
- `src/components/ui/ConfirmDialog.tsx` (আগেই ফিক্স হয়েছিল Batch 1-এ) — এটাও একই কারণে সব confirm/delete/void modal-এ প্রভাব ফেলে।

---

## Students/Teachers/Staff পেজে আরও যা ঠিক করা হয়েছে (I3, I4 আংশিক — এই তিনটা মডিউলে)

- **রঙের অসামঞ্জস্য:** Student "View" বাটন ও Staff "Edit" বাটনে ব্যবহৃত ডিফল্ট Tailwind `blue-600`/`blue-50` সরিয়ে Blueprint primary token `#1B4F72` বসানো হয়েছে (certificates পেজে যেমন সঠিকভাবে করা আছে, সেই প্যাটার্ন অনুসরণ করে)।
- **Touch Target (মোবাইল):** Students ও Teachers টেবিলের row-action icon বাটনগুলোতে মোবাইলে বড় tap area (`p-2.5`), ডেস্কটপে কম্প্যাক্ট (`sm:p-1.5`) — Tailwind-এর mobile-first breakpoint ব্যবহার করে একসাথে দুটোই achieve করা হয়েছে, টেবিলের ডেস্কটপ ঘনত্ব নষ্ট না করেই। Staff card-এর বাটনগুলোতেও vertical tap height সামান্য বাড়ানো হয়েছে (`py-1.5` → `py-2`)।
- **নোট:** সম্পূর্ণ ৪৪×৪৪px Apple HIG standard পেতে হলে ডেস্কটপ টেবিলের row height অনেক বাড়াতে হতো, যা dense-table UX নষ্ট করত — তাই Blueprint-এর নিজস্ব যুক্তি অনুসরণ করে (v1.1 §৩ যেখানে মোবাইল ও ডেস্কটপের জন্য আলাদা প্যাটার্ন নির্ধারিত আছে), মোবাইলে target বাড়ানো হয়েছে, ডেস্কটপে pointer-precision বিবেচনায় compact রাখা হয়েছে।
- **Duplicate বাটন বাগ পাওয়া গেছে ও ফিক্স হয়েছে:** Staff পেজে "নতুন স্টাফ" যোগ করার **দুটি পাশাপাশি বাটন** ছিল (একটা green, `t()` দিয়ে; একটা হার্ডকোড বাংলা টেক্সট, primary রঙে) — স্পষ্টতই ডেভেলপমেন্টের সময়ের leftover bug। একটাতে একত্রিত করা হয়েছে (Blueprint primary color + সঠিক i18n)।
- Staff পেজের "লোড হচ্ছে..." হার্ডকোড টেক্সট `tc('loading')` কী দিয়ে প্রতিস্থাপিত।

---

## Verification

```
npx tsc --noEmit        → ক্লিন (0 error) — পুরো প্রজেক্ট
npx eslint src           → ক্লিন (0 error, 0 warning) — পুরো প্রজেক্ট
npm run build            → TypeScript ধাপ ক্লিন পাস; static export ধাপে শুধু
                            sandbox-এ .env.local না থাকার কারণে ব্যর্থ (Firebase
                            invalid-api-key) — এটা কোডের সমস্যা নয়, deploy-এর
                            সময় Vercel-এ env variable সেট থাকলে স্বাভাবিকভাবে
                            build হবে।
```

---

## এখনো বাকি (আগের রিপোর্টের C3, এবং বাকি ৬০+ পেজে একই প্যাটার্নের সমস্যা)

- **C3 (EmptyState কম্পোনেন্ট consistency)** এখনো বাকি — এটা ৬০+ ফাইলে visual-only পরিবর্তন (কোনো ঝুঁকিপূর্ণ business logic নেই), তাই চাইলে পরবর্তী ধাপে ব্যাচে ব্যাচে করে দিতে পারি।
- এই একই **server-side search সমাধান** (C1-এর প্যাটার্ন) অন্য যেসব list page-এ client-side search আছে (যেমন Library বই তালিকা, Notices, ইত্যাদি যেগুলো এখনো audit করা হয়নি) — সেগুলোতেও একই কৌশল প্রয়োগ করা দরকার হবে যখন সেই মডিউলগুলোর ব্যাচ audit হবে।
- I3 (রঙ) ও I4 (touch target) শুধু এই ৩টা মডিউলে (Student/Teacher/Staff) সমাধান করা হয়েছে — বাকি ৬০+ পেজে এখনো পুরোপুরি audit বাকি (Batch 2 থেকে চলবে)।

---

*সব পরিবর্তন Blueprint v1.0/v1.1/v1.2/v1.3-এর সংজ্ঞায়িত নিয়ম (Primary Color #1B4F72, Accent #2E86AB, R04 Pagination, §৭ Accessibility) মেনে করা হয়েছে — কোনো নতুন design decision নিজে থেকে চাপিয়ে দেওয়া হয়নি।*
