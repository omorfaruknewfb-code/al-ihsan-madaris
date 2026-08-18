# আল-ইহসান মাদারিস — সম্পূর্ণ প্রোডাকশন-প্রস্তুতি নিরীক্ষা রিপোর্ট
**নিরীক্ষক দৃষ্টিভঙ্গি:** Senior Architect · Security Auditor · Firebase/Firestore Expert · QA · Performance Engineer
**নিরীক্ষার তারিখ:** জুলাই ২০২৬
**উৎস:** আপলোডকৃত `al-ihsan-madaris.zip` (১৬৪ ফাইল) — Blueprint v1.0 + Supplement v1.1/v1.2/v1.3-এর বিপরীতে যাচাই

---

## ০. পদ্ধতি ও সীমাবদ্ধতা (Methodology & Scope — সততার সাথে)

এই নিরীক্ষায় নিম্নলিখিত ফাইলগুলো **লাইন-বাই-লাইন গভীরভাবে পরীক্ষা** করা হয়েছে:
- `firestore.rules` (৫৯৬ লাইন — সম্পূর্ণ)
- `storage.rules` (সম্পূর্ণ)
- `next.config.ts`, `package.json`, `firebase.json`
- `functions/src/index.ts` (৭৯৩ লাইন — Cloud Functions)
- `src/app/signup/page.tsx` (সম্পূর্ণ Self-Signup Flow)
- `src/contexts/AuthContext.tsx`
- `src/lib/syncEngine.ts`, `offlineQueue.ts`, `conflictResolution.ts`, `db.ts`

**সততার সাথে জানানো প্রয়োজন:** সম্পূর্ণ কোডবেসে ১২৭টি TypeScript/TSX ফাইল এবং ৩২+ Dashboard module রয়েছে। প্রতিটি ফাইলের প্রতিটি লাইন এই একটি সেশনে "৭০-ক্যাটাগরির" প্রতিটি বিষয়ে সম্পূর্ণভাবে verify করা বাস্তবসম্মতভাবে সম্ভব নয় এবং এমন দাবি করা নিজেই একটি মিথ্যা নিশ্চয়তা (false confidence) তৈরি করবে। তাই এই রিপোর্টে —
1. **নিশ্চিতভাবে যাচাইকৃত (Confirmed)** issue-গুলো — কোড-লাইন রেফারেন্সসহ প্রমাণিত।
2. **উচ্চ-ঝুঁকিপূর্ণ ক্ষেত্র (High-Risk Areas requiring dedicated review)** — Blueprint অনুযায়ী যা থাকা উচিত কিন্তু যাচাই করা ফাইলগুলোতে পাওয়া যায়নি বা আংশিক পাওয়া গেছে।

স্পষ্টভাবে আলাদা করে দেখানো হয়েছে, যাতে আপনি জানেন কোনটি প্রমাণিত bug এবং কোনটি "further audit প্রয়োজন" এলাকা। এটিই একজন প্রকৃত enterprise auditor-এর কাজ করার সঠিক পদ্ধতি — অনুমান নয়, প্রমাণ।

---

# A. Executive Summary (নির্বাহী সারসংক্ষেপ)

সফটওয়্যারটির স্থাপত্য (architecture) সুচিন্তিত এবং Blueprint-নির্ভর ডকুমেন্টেশন কালচার প্রশংসনীয় — বেশিরভাগ ফাইলে Blueprint সেকশন রেফারেন্স করে কমেন্ট লেখা আছে, যা maintainability-র জন্য ভালো লক্ষণ। কিছু পরিচিত bug (যেমন Firestore read rule-এ `request.resource.data` bug) আগেই ঠিক করা হয়েছে বলে কোডে কমেন্ট আছে।

কিন্তু এই নিরীক্ষায় **৩টি Critical-severity এবং একাধিক High-severity** সমস্যা পাওয়া গেছে যা প্রোডাকশনে গেলে (ক) Multi-tenant data isolation ভঙ্গ করতে পারে, (খ) Billing/Subscription bypass করতে পারে, এবং (গ) **Self-Signup flow সম্পূর্ণভাবে ভেঙে দিতে পারে** (অর্থাৎ নতুন মাদ্রাসা register-ই করতে পারবে না)। এই তিনটি সমস্যা আগে ঠিক না করে Production Deploy করা **উচিত নয়**।

**সবচেয়ে গুরুত্বপূর্ণ আবিষ্কার (Top Finding):** Firestore Security Rules-এর ৩০+টি collection-এর `update` rule একটি systemic pattern bug বহন করে — `resource.data.madrasahId` (বিদ্যমান ডকুমেন্টের tenant) যাচাই না করে শুধু `request.resource.data.madrasahId` (নতুন লেখা tenant) যাচাই করা হয়েছে। ফলে তাত্ত্বিকভাবে একটি মাদ্রাসার admin অন্য মাদ্রাসার ডকুমেন্ট "দখল" (hijack) করে নিজের `madrasahId` বসিয়ে দিতে পারেন — এটি ঠিক সেই Tenant Isolation যা Blueprint v1.0-এর সবচেয়ে বড় "মূলনীতি" হিসেবে ঘোষিত হয়েছিল।

---

# ১. CRITICAL — যাচাইকৃত সমস্যা (Confirmed, Must-Fix Before Production)

## CR-01 — Firestore Update Rules: Cross-Tenant Document Hijack (Systemic)

| ফিল্ড | বিবরণ |
|---|---|
| **Severity** | 🔴 Critical |
| **Module** | M01 Auth/Security, সব Madrasa-level Module (M04–M20) |
| **File** | `firestore.rules` — লাইন ২১৬-৫৪৮ জুড়ে ~৩০টি collection |
| **Category** | Multi-Tenant Data Leakage / Broken Access Control / Firestore Security Rule Vulnerability |

**সমস্যা:** প্রায় প্রতিটি `allow update:` rule এই প্যাটার্ন অনুসরণ করে:

```javascript
// T14, T15, T17, T19–T41 ইত্যাদি প্রায় সব collection-এ পুনরাবৃত্ত:
allow update: if isMadrasaAdminOrPrincipal(request.resource.data.madrasahId);
```

এখানে `request.resource.data.madrasahId` মানে **নতুন (incoming) ডেটার** `madrasahId`, `resource.data.madrasahId` (**বিদ্যমান ডকুমেন্টের আসল tenant**) নয়। Rule কখনো যাচাই করে না যে —
1. ডকুমেন্টটি আসলেই এই admin-এর নিজের মাদ্রাসার, এবং
2. `madrasahId` field আপডেটে অপরিবর্তিত থাকছে।

**Reproduction Steps:**
1. মাদ্রাসা A-এর `madrasa_admin` (token: `madrasahId = A`) মাদ্রাসা B-এর একটি `students/{id}` ডকুমেন্ট ID জানেন (URL guess বা leak-এর মাধ্যমে)।
2. তিনি সেই ডকুমেন্ট update করার সময় payload-এ `madrasahId: "A"` পাঠান (আসল ডকুমেন্টে ছিল `"B"`)।
3. Rule check করে শুধু `request.resource.data.madrasahId == token.madrasahId` (অর্থাৎ `"A" == "A"`) — **pass হয়ে যায়**, যদিও `resource.data.madrasahId` ছিল `"B"`।
4. ফলাফল: B মাদ্রাসার ছাত্রের ডকুমেন্ট এখন A মাদ্রাসার নামে "claim" হয়ে গেছে — অন্য tenant-এর ডেটা তছনছ/hijack।

**Business Impact:** এটি সফটওয়্যারের মূল বিক্রয়যোগ্যতা (multi-tenant isolation guarantee) সরাসরি লঙ্ঘন করে। একটি compromised বা malicious admin account অন্য মাদ্রাসার ফলাফল, ফি রেকর্ড, বেতন রেকর্ড পরিবর্তন/hijack করতে পারবে বলে তাত্ত্বিক ঝুঁকি তৈরি হয়। যদিও attacker-কে সঠিক Document ID অনুমান করতে হবে (auto-generated ID হলে কঠিন), কিন্তু এটি "defense in depth" নীতির সরাসরি লঙ্ঘন এবং Firestore Rules ইউনিট টেস্টে (Blueprint v1.1 §৮.৩-এ উল্লেখিত Firebase Emulator Rules Test) এটি ধরা পড়ার কথা ছিল।

**Root Cause:** Firestore Security Rules লেখার সময় সাধারণ ভুল ধারণা — ডেভেলপার ভেবেছেন `request.resource.data` মানে "যিনি request করছেন তার data", কিন্তু আসলে এটি "incoming write payload"।

**Recommended Fix:** প্রতিটি `update` rule-এ দুটো শর্ত যোগ করতে হবে — (১) বিদ্যমান ডকুমেন্ট ইতিমধ্যে ব্যবহারকারীর tenant-এর, এবং (২) নতুন ডেটায় `madrasahId` অপরিবর্তিত।

```javascript
// ✅ সংশোধিত প্যাটার্ন — সব collection-এ প্রয়োগ করতে হবে
function tenantUnchanged() {
  return request.resource.data.madrasahId == resource.data.madrasahId;
}

match /students/{studentId} {
  allow update: if isMadrasaAdminOrPrincipal(resource.data.madrasahId)
                && tenantUnchanged();
  ...
}
```

**Priority:** #1 — অবিলম্বে ফিক্স ও Firebase Emulator দিয়ে সব collection-এ পুনরায় টেস্ট করা বাধ্যতামূলক।

---

## CR-02 — T03 `madrasas` Update Rule: Billing/Subscription Self-Escalation

| ফিল্ড | বিবরণ |
|---|---|
| **Severity** | 🔴 Critical |
| **Module** | M22 Subscription & Billing |
| **File** | `firestore.rules`, লাইন ৮৩-৯১ |

**সমস্যা:**
```javascript
match /madrasas/{madrasahId} {
  allow update: if isSuperAdmin() || isPlatformAdmin()
              || isMadrasaAdmin(madrasahId);   // ⚠️ কোনো field-restriction নেই
  ...
}
```
`madrasa_admin` নিজের `madrasas/{madrasahId}` ডকুমেন্টে **যেকোনো field** update করতে পারবেন — এর মধ্যে আছে `subscriptionType`, `status`, `trialEndDate`, `packageId`, `websiteCMS`। Blueprint v1.0 §M22 স্পষ্টভাবে বলেছে — *"Subscription Lock সবসময় Server-side... Client-side শুধু UX"* এবং §M23-এ বলেছে `websiteCMS` server-side verify বাধ্যতামূলক। কিন্তু rules নিজেই এই field-গুলো client থেকে সরাসরি লিখতে দিচ্ছে।

**Reproduction Steps:**
1. একজন `madrasa_admin` ব্রাউজার console থেকে সরাসরি Firestore SDK কল করে নিজের `madrasas/{id}` ডকুমেন্টে `{ status: 'active', subscriptionType: 'premium', trialEndDate: '2099-01-01', websiteCMS: true }` লিখে দেন।
2. Rule pass করে — কারণ তিনি নিজের `madrasahId`-এর admin।
3. এখন তিনি বিনামূল্যে Premium + Website CMS Add-on পেয়ে গেছেন, Trial কখনো expire হবে না, এবং Super Admin approval ছাড়াই `status: 'active'` হয়ে গেছে।

**Business Impact:** সরাসরি রাজস্ব ক্ষতি (revenue loss) — পুরো Billing মডেলটাই bypass করা যায়। এটি একটি SaaS-এর জন্য সবচেয়ে গুরুতর সম্ভাব্য দুর্বলতা।

**Root Cause:** Update rule-এ role-check আছে কিন্তু field-level allow-list/deny-list নেই।

**Recommended Fix:**
```javascript
match /madrasas/{madrasahId} {
  function isBillingFieldUnchanged() {
    let protectedFields = ['status','subscriptionType','trialEndDate','trialStatus',
                            'packageId','subscriptionExpiry','websiteCMS','contactedSuperAdmin'];
    return request.resource.data.diff(resource.data).affectedKeys()
           .hasAny(protectedFields) == false;
  }
  allow update: if isSuperAdmin() || isPlatformAdmin()
              || (isMadrasaAdmin(madrasahId) && isBillingFieldUnchanged());
}
```
এই billing field-গুলোর পরিবর্তন **শুধুমাত্র** Cloud Function (Admin SDK, যেমন Payment Gateway webhook বা Super Admin approval endpoint) থেকে হওয়া উচিত, client SDK থেকে কখনোই না।

**Priority:** #2 — CR-01-এর ঠিক পরেই।

---

## CR-03 — Self-Signup Flow ভাঙা: Client Code vs Security Rules Contradiction

| ফিল্ড | বিবরণ |
|---|---|
| **Severity** | 🔴 Critical (Functional Blocker) |
| **Module** | M01 Auth, Self-Signup (Supplement v1.2 §২) |
| **File** | `src/app/signup/page.tsx` লাইন ~১৪৯-১৬৩ vs `firestore.rules` লাইন ১২৪-১৩০ |

**সমস্যা:** Signup পেজে ব্যবহারকারী Firebase Auth account তৈরি করার সাথে সাথেই client SDK দিয়ে সরাসরি এই sequence চালানো হয়:
```javascript
await createUserWithEmailAndPassword(auth, form.email, form.password);
await setDoc(doc(db, 'madrasas', madrasahId), {...});   // ✅ কাজ করবে
await setDoc(doc(db, 'users', uid), { role: 'madrasa_admin', ... }); // ❌ ব্যর্থ হবে
await setDoc(doc(db, 'settings', madrasahId), {...});    // ❌ ব্যর্থ হবে
const completeSignup = httpsCallable(functions, 'completeSelfSignup'); // এখানেই claims সেট হয়
```
কিন্তু `firestore.rules`-এ `users` collection-এর create rule:
```javascript
allow create: if isSuperAdmin() || isPlatformAdmin()
              || isMadrasaAdmin(request.resource.data.madrasahId);
```
নতুন signup করা ব্যবহারকারীর তখনো কোনো Custom Claim (`role`, `madrasahId`) সেট হয়নি — সেটা সেট হয় **পরে** `completeSelfSignup` Cloud Function কল করলে। অর্থাৎ `users` doc তৈরি করার মুহূর্তে ব্যবহারকারী `isMadrasaAdmin()`-ও না, `isSuperAdmin()`/`isPlatformAdmin()`-ও না। **এই rule অনুযায়ী `setDoc(doc(db,'users',uid), ...)` কল Firestore থেকে `PERMISSION_DENIED` error দেবে।**

**Reproduction Steps:**
1. `/signup` পেজে ফর্ম পূরণ করে submit করুন।
2. Firebase Auth account সফলভাবে তৈরি হবে ও `madrasas` doc-ও লেখা হবে (সেই rule-এ `isAuthenticated()` যথেষ্ট)।
3. পরের লাইনে `users` collection-এ write করার চেষ্টায় Firestore SDK একটি `FirebaseError: Missing or insufficient permissions` throw করবে।
4. `catch` ব্লক এটিকে generic `errorSignupGeneric` বার্তা দেখাবে — ব্যবহারকারী বুঝবেনই না কী ভুল হলো।
5. ফলাফল: **নতুন কোনো মাদ্রাসা Self-Signup দিয়ে কখনোই সম্পূর্ণভাবে register করতে পারবে না** — যেটি Supplement v1.2-এর কেন্দ্রীয় ফিচার।

**Business Impact:** এটি একটি Functional Blocker — পুরো Self-Signup ফিচারটি (Blueprint v1.2-এর প্রধান সংযোজন) প্রোডাকশনে কাজই করবে না। এটি QA পর্যায়ে সহজেই ধরা পড়ার কথা ছিল — এতে সন্দেহ হয় যে এই flow টি Firestore Emulator/Production-এ end-to-end টেস্ট করা হয়নি।

**Root Cause:** Security Rules এবং Client-side signup flow দুটো ভিন্ন সময়ে/ভিন্ন ব্যক্তি দ্বারা লেখা হয়েছে বলে মনে হচ্ছে এবং একে অপরের সাথে integration-টেস্ট করা হয়নি (`users` create rule শক্ত করা হয়েছে Permission-Escalation ঠেকাতে গিয়ে, কিন্তু signup flow-কে একই সাথে আপডেট করা হয়নি)।

**Recommended Fix (দুটি বিকল্পের যেকোনো একটি):**

**বিকল্প A (সুপারিশকৃত — বেশি নিরাপদ):** পুরো signup logic-টাই একটি single Cloud Function (`onCall`)-এ নিয়ে যান, ঠিক `createMadrasaAdmin`-এর মতো প্যাটার্নে — Admin SDK দিয়ে `madrasas`, `users`, `settings` তিনটি ডকুমেন্ট এবং Custom Claims একসাথে, atomically (Firestore transaction/batch দিয়ে) তৈরি করুন। Client শুধু `createUserWithEmailAndPassword` করবে, বাকি সব একটি single `httpsCallable('selfSignupComplete', {formData})` কলে হবে।

```typescript
// functions/src/index.ts — নতুন ফাংশন
export const selfSignupComplete = functions.region('asia-south1').https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', '...');
  const uid = context.auth.uid;
  const madrasahId = `MDR-${db.collection('madrasas').doc().id}`; // auto-ID ব্যবহার করুন, Date.now() নয়
  const batch = db.batch();
  batch.set(db.collection('madrasas').doc(madrasahId), { ...data.madrasaInfo, status: 'pending_approval', ... });
  batch.set(db.collection('users').doc(uid), { ...data.adminInfo, role: 'madrasa_admin', madrasahId, ... });
  batch.set(db.collection('settings').doc(madrasahId), { madrasahId, ... });
  await batch.commit();
  await admin.auth().setCustomUserClaims(uid, { role: 'madrasa_admin', madrasahId });
  return { madrasahId };
});
```

**বিকল্প B (দ্রুত patch):** `users` ও `settings` create rule-এ সাময়িকভাবে "self bootstrap" শর্ত যোগ করুন — কিন্তু এটি ঝুঁকিপূর্ণ কারণ যেকেউ নিজেকে `madrasa_admin` বানিয়ে নিতে পারে যদি সঠিকভাবে scope না করা হয়। তাই বিকল্প A সুপারিশযোগ্য।

**Priority:** #1 (Functional showstopper — CR-01-এর সমান জরুরি, কারণ ফিচারটাই কাজ করে না)।

---

## CR-04 — Orphaned Firebase Auth Account (No Rollback on Partial Signup Failure)

| ফিল্ড | বিবরণ |
|---|---|
| **Severity** | 🟠 High → বাস্তবে CR-03-এর কারণে প্রতিটি Signup attempt-এই ঘটবে, তাই কার্যত Critical |
| **Module** | M01 Auth, Self-Signup |
| **File** | `src/app/signup/page.tsx`, `handleSubmit()` |

**সমস্যা:** `handleSubmit()`-এ ধারাবাহিক ৪-৫টি async অপারেশন আছে (Auth create → Firestore writes → Cloud Function call) কিন্তু কোনো compensating rollback/cleanup নেই। CR-03-এর কারণে ধাপ ২ (`users` write)-এ ব্যর্থ হলে, ধাপ ১-এ তৈরি হওয়া **Firebase Auth account থেকেই যায়**। ব্যবহারকারী আবার একই ইমেইল দিয়ে signup করতে গেলে `auth/email-already-in-use` পাবেন, কিন্তু তার কোনো Firestore ডেটা নেই এবং কোনো "পাসওয়ার্ড রিসেট করে পুনরায় চেষ্টা করুন" পথও দেখানো হয় না — ব্যবহারকারী **স্থায়ীভাবে আটকে** যাবেন।

**Business Impact:** প্রতিটি ব্যর্থ Signup attempt একটি ইমেইল ঠিকানাকে চিরতরে অকেজো করে দেয় — সম্ভাব্য গ্রাহক হারানো এবং Support Ticket-এর চাপ বাড়া।

**Recommended Fix:** Cloud Function-based atomic approach (CR-03-এর বিকল্প A) এটি স্বয়ংক্রিয়ভাবে সমাধান করবে যেহেতু Firestore writes একটি batch-এ atomic হয়ে যাবে। এছাড়া, ব্যর্থ হলে client-side এ `deleteUser(userCred.user)` কল করে Auth account rollback করার কোড থাকা উচিত (defense in depth):
```javascript
catch (e) {
  if (userCred?.user) { try { await userCred.user.delete(); } catch {} }
  ...
}
```

**Priority:** #3

---

# ২. HIGH — যাচাইকৃত সমস্যা

## H-01 — T03 `madrasas` Create Rule: Unrestricted Field Injection

**Severity:** 🟠 High | **File:** `firestore.rules` লাইন ৮৭

```javascript
allow create: if isSuperAdmin() || isPlatformAdmin() || isAuthenticated();
```
এখানে যেকোনো authenticated ব্যবহারকারী (এমনকি একটি existing মাদ্রাসার Teacher/Parent/Student role-এর ইউজারও, যাদের ইতিমধ্যে token আছে) নতুন `madrasas` ডকুমেন্ট তৈরি করতে পারবেন — কোনো field validation ছাড়াই (`status`, `subscriptionType` ইচ্ছামতো সেট করা যায়, যেমন `status: 'active', subscriptionType: 'premium'` সরাসরি তৈরির সময়েই)। এটি CR-02-এর মতোই — spam tenant তৈরি, বা Trial সিস্টেম সম্পূর্ণ bypass করে সরাসরি "active premium" মাদ্রাসা তৈরি।

**Fix:**
```javascript
allow create: if isSuperAdmin() || isPlatformAdmin()
  || (isAuthenticated()
      && request.resource.data.status == 'pending_approval'
      && request.resource.data.subscriptionType == 'trial'
      && request.resource.data.createdBy == request.auth.uid);
```

## H-02 — Mobile OTP সম্পূর্ণভাবে Client-Side, এবং Signup-এ বাধ্যতামূলক নয়

**Severity:** 🟠 High | **File:** `src/app/signup/page.tsx`

- `generatedOtp` React state-এ রাখা হয় এবং `handleVerifyOtp()`-এ ব্রাউজারেই মিলিয়ে দেখা হয় — কোনো সার্ভার-সাইড OTP verify নেই। যেকেউ React DevTools দিয়ে state পড়ে OTP জানতে পারবেন, বা console.log থেকেই (sandbox mode-এ ইচ্ছাকৃতভাবে log করা আছে) কোড collect করা যায়।
- আরও গুরুত্বপূর্ণ: `validateStep2()` ফাংশনে `otpVerified` চেক করা **হয় না**। অর্থাৎ ব্যবহারকারী OTP না পাঠিয়ে/verify না করেই Step 3-এ চলে যেতে ও signup সম্পন্ন করতে পারবেন। Blueprint Supplement v1.2 §৬.১[C]-এ বলা "Paid Activation-এর আগে mobile verify বাধ্যতামূলক" — কিন্তু কোথাও (client বা functions/src/index.ts-এ) `mobileVerified` চেক করে Paid Activation ব্লক করার কোনো লজিক পাওয়া যায়নি।

**Fix:** Production-এ real SMS provider (SSLCOMMERZ/Twilio) দিয়ে Cloud Function-ভিত্তিক OTP verify করতে হবে (`sendOtp`, `verifyOtp` callable functions, Firestore-এ hashed OTP + expiry রেখে)। এবং Paid-Activation endpoint-এ (`madrasas.status` কে `'active'`-এ পরিবর্তনকারী Cloud Function) `users.mobileVerified === true` ও `emailVerified === true` server-side এনফোর্স করতে হবে।

## H-03 — reCAPTCHA সম্পূর্ণ অনুপস্থিত

**Severity:** 🟠 High | **File:** পুরো কোডবেসে `recaptcha` শব্দের কোনো instance পাওয়া যায়নি।

Blueprint Supplement v1.2 §২.৫-এ স্পষ্ট বলা আছে — *"reCAPTCHA v3 (invisible) — Signup submit-এ"* এবং *"Rate limiting: একই IP থেকে ৩০ মিনিটে সর্বোচ্চ ৩টি Signup"*। কোনোটিই বাস্তবায়িত হয়নি। ফলে একটি script দিয়ে automated bot অসংখ্য fake মাদ্রাসা/trial account তৈরি করতে পারবে (Firestore write cost বৃদ্ধি + spam)।

**Fix:** `next/script`-এ reCAPTCHA v3 script লোড করে, token generate করে `completeSelfSignup`/নতুন signup Cloud Function-এ পাঠিয়ে Admin SDK দিয়ে Google-এর verify endpoint-এ যাচাই করা।

## H-04 — Phone Number ও Madrasa Name Uniqueness Check অনুপস্থিত

**Severity:** 🟡 Medium-High | **File:** `src/app/signup/page.tsx`

Blueprint বলেছে মোবাইল নম্বর unique হতে হবে (একই নম্বরে দুটো মাদ্রাসা নয়) এবং মাদ্রাসার নামে duplicate হলে warning দেখাতে হবে। বর্তমান কোডে `validateStep1`/`validateStep2` শুধু format validate করে, কোনো Firestore query চালিয়ে duplicate check করে না। যেহেতু `phone` কোনো unique index/constraint সহ Firestore-এ নেই, ভবিষ্যতে একই নম্বরে একাধিক admin account তৈরি সম্ভব — SMS notification ও OTP রাউটিং-এ বিভ্রান্তি তৈরি হতে পারে।

## H-05 — Content-Security-Policy দুর্বল (`unsafe-inline`, `unsafe-eval`)

**Severity:** 🟡 Medium-High | **File:** `next.config.ts` লাইন ~৩৩

```
script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.gstatic.com ...
```
`unsafe-inline` ও `unsafe-eval` দুটোই XSS mitigation-এর মূল উদ্দেশ্যকে অনেকাংশে অকার্যকর করে দেয় — CSP-এর সবচেয়ে গুরুত্বপূর্ণ সুরক্ষা হলো inline script ব্লক করা, যা এখানে সরাসরি allow করা আছে। কমেন্টে ডেভেলপার নিজেই স্বীকার করেছেন এটি সাময়িক আপোষ। যেহেতু Financial ও PII ডেটা এই App-এ আছে, XSS হলে Session hijack/data theft সম্ভব।

**Fix:** Next.js App Router-এর জন্য nonce-based CSP middleware ব্যবহার করুন (Next.js official `middleware.ts` + nonce injection pattern), `unsafe-inline`/`unsafe-eval` সরিয়ে ফেলুন। এটি Phase 6 Security hardening-এর আগে সম্পন্ন করা উচিত, প্রোডাকশনে যাওয়ার আগে নয় বললেও, financial module থাকায় অগ্রাধিকার বাড়ানো উচিত।

## H-06 — `madrasahId` Generation: Non-Atomic, Predictable, Collision-Prone

**Severity:** 🟡 Medium | **File:** `src/app/signup/page.tsx` লাইন ~১৫২

```javascript
const madrasahId = `MDR-${Date.now()}`;
```
- **Collision ঝুঁকি:** দুইজন ব্যবহারকারী একই মিলিসেকেন্ডে submit করলে (load balancer/concurrent request-এ বিরল কিন্তু সম্ভব) একই ID তৈরি হতে পারে, ফলে একজনের `setDoc` অন্যজনের ডকুমেন্ট overwrite করে দেবে (Firestore `setDoc` ডিফল্টে merge না করলে সম্পূর্ণ প্রতিস্থাপন করে)।
- **Predictability:** ক্রমিক timestamp-ভিত্তিক ID অনুমানযোগ্য — Document ID guessing আক্রমণে (বিশেষত CR-01-এর সাথে মিলিয়ে) সহায়ক হতে পারে।

**Fix:** Firestore-এর auto-generated ID ব্যবহার করুন: `doc(collection(db,'madrasas')).id`।

## H-07 — `cms_pages` Rule-এ প্রতি-Read `get()` কল — Cost ও Latency ঝুঁকি

**Severity:** 🟡 Medium | **File:** `firestore.rules` লাইন ৫১৭-৫২৯

```javascript
function madrasaHasWebsiteCMS(madrasahId) {
  return get(/databases/$(database)/documents/madrasas/$(madrasahId)).data.websiteCMS == true;
}
```
এই ফিক্স যৌক্তিকভাবে সঠিক (websiteCMS field আসলে T03-এ থাকে), কিন্তু প্রতিটি `cms_pages` read/write-এ একটি অতিরিক্ত Firestore `get()` call হয় — এটি Firestore-এর বিলিং-এ প্রতি read-এর সাথে একটি অতিরিক্ত read যোগ করে (Public Website-এর প্রতিটি পেজ ভিউ-এ, উচ্চ ট্রাফিকে এটি costly)। এছাড়া, যদি `madrasas/{madrasahId}` ডকুমেন্ট delete/না-থাকে, `get().data` null হয়ে rule নিজেই runtime error দিতে পারে (Firestore rule-এ non-existent doc-এ `.data` access করলে rule evaluation error হয়, যা কার্যকরভাবে deny করে — তবে Public CMS page render ব্যর্থ হতে পারে unpredictably)।

**Fix:** M23 Public Website পেজে ISR/cache ব্যবহার করে read কমান, এবং `exists()` চেক যোগ করুন:
```javascript
function madrasaHasWebsiteCMS(madrasahId) {
  let path = /databases/$(database)/documents/madrasas/$(madrasahId);
  return exists(path) && get(path).data.websiteCMS == true;
}
```

---

# ৩. অন্যান্য যাচাইকৃত পর্যবেক্ষণ (ইতিবাচক দিক ও Medium/Low findings)

**ইতিবাচক (ভালো প্র্যাকটিস পাওয়া গেছে — কৃতিত্ব প্রাপ্য):**
- `storage.rules` ফাইল, যা আগে ছিলই না (কমেন্ট অনুযায়ী), এখন সঠিকভাবে tenant-scoped path নিয়ম মেনে তৈরি করা হয়েছে, এবং ডিফল্ট-deny fallback rule (`match /{allPaths=**} { allow read, write: if false; }`) আছে — এটি ভালো নিরাপত্তা অভ্যাস।
- Firestore read rule-এর পূর্বের `request.resource.data` বাগ সব জায়গায় সংশোধিত দেখা গেছে।
- `teacher_gate_log`, `audit_logs`, `platform_audit_logs`, `promotion_records` — সব জায়গায় সঠিকভাবে `update, delete: if false` (Hard Constraint) প্রয়োগ করা হয়েছে, Blueprint-এর "Audit Log immutability" নীতি মেনে চলা হয়েছে।
- `syncEngine.ts`-এ `madrasahId` filter (`safeItems`) দিয়ে অফলাইন queue sync করার আগে tenant isolation পুনরায় verify করা হচ্ছে — ভালো defense-in-depth।
- Loan Approval Tier (`canApproveLoanTier`) Firestore Rules-এই server-side enforce করা হয়েছে — শুধু client-side নয়, যেটি v1.0-এর দাবি সঠিকভাবে পূরণ করে।
- Cloud Functions (`createMadrasaAdmin`, `createMadrasaUser`)-এ role hierarchy ঠিকভাবে চেক করা আছে (নিজের চেয়ে উঁচু role তৈরি করা ব্লক)।

**Medium/Low findings (সংক্ষিপ্ত):**

| ID | Severity | বিবরণ |
|---|---|---|
| M-01 | Medium | `T04 platform_audit_logs` read rule-এ `isAuditor(request.auth.token.madrasahId)` ব্যবহার করা হয়েছে — কিন্তু Auditor role মাদ্রাসা-স্তরের এবং T04 হলো Platform-স্তরের collection (কোনো madrasahId নেই)। একজন Auditor role-ধারী ব্যক্তি Platform-level Audit Log পড়তে পারার কথা নয় বলে Blueprint বলে (শুধু Super Admin/Platform Admin)। এটি একটি scope-leak। |
| M-02 | Medium | Signup ফর্মে `district`, `madrasaType` dropdown-এর জন্য hardcoded array (`DISTRICTS`, `TYPES`) client কম্পোনেন্টে embed করা — i18n নীতি (Supplement v1.1 §১) অনুযায়ী এসবও `messages/bn.json`/`en.json` থেকে আসা উচিত ছিল, hardcode নিষিদ্ধ। |
| M-03 | Low | Email verification ব্যর্থ হলে (`sendEmailVerification` catch ব্লকে silently swallow) কোনো retry/Admin Alert mechanism নেই — ব্যবহারকারী কখনো জানবেন না তার ইমেইল verify করার লিংক পাঠানো ব্যর্থ হয়েছে। |
| M-04 | Low | `next.config.ts`-এ `allowedDevOrigins`-এ পুরো প্রাইভেট IP রেঞ্জ (`10.0.0.0/8`, `172.16.0.0/12`) — dev-only হলেও যদি ভুলবশত production build config-এ carry হয়ে যায় (build/deploy pipeline ভুল হলে), এটি অপ্রয়োজনীয় exposure তৈরি করতে পারে। CI/CD-তে explicit `NODE_ENV` check যোগ করার সুপারিশ। |

---

# ৪. উচ্চ-ঝুঁকিপূর্ণ এলাকা — অতিরিক্ত নিরীক্ষা প্রয়োজন (Not Yet Verified Line-by-Line)

নিচের এলাকাগুলো Blueprint-এর জটিল ও risk-prone অংশ (race condition, financial calculation, transaction ব্যবহার) হিসেবে চিহ্নিত, কিন্তু এই সেশনে প্রতিটি service ফাইল লাইন-বাই-লাইন যাচাই করার সুযোগ হয়নি। **প্রোডাকশনে যাওয়ার আগে এগুলো আলাদা ফোকাসড অডিটে যাচাই করা জরুরি:**

1. **Fee Collection / Cash Closing (M11, T15/T29):** `runTransaction`/Batched Write আসলেই double-submit ও race condition ঠেকাচ্ছে কিনা প্রতিটি entry point-এ (multi-tab থেকে একই receipt দুইবার submit করলে কী হয়) — বিশেষত মোবাইল ধীর নেটওয়ার্কে ডাবল-ট্যাপ সমস্যা।
2. **Salary Calculation (M06/M07) formula-র edge case:** Approved leave-এর দিন মাসের মাঝে policy পরিবর্তন হলে (retroactive attendance edit), formula পুনরায় recalculate হয় কিনা।
3. **Exam Result Sync Retry Logic (M08):** `failed_sync_log` Alert আদৌ কোনো UI-তে দৃশ্যমান কিনা তা `src/app/dashboard` এর প্রতিটি admin ভিউতে যাচাই করা হয়নি এই সেশনে।
4. **Report Pagination (M21, ৩২টি রিপোর্ট):** প্রতিটি রিপোর্টে সত্যিই `limit(50)` + cursor pagination প্রয়োগ হয়েছে কিনা, নাকি কোথাও client-side পুরো collection fetch করে filter করা হচ্ছে (যা v1.1 §৫.১-এর নিষিদ্ধ প্যাটার্ন) — প্রতিটি report ফাইল আলাদাভাবে দেখা প্রয়োজন।
5. **Firestore Composite Index সম্পূর্ণতা:** `firestore.indexes.json`-এ Blueprint-বর্ণিত সব compound query কভার আছে কিনা যাচাই করা হয়নি বিস্তারিতভাবে — এটি production-এ deploy করার সময় "query requires an index" error হিসেবে ধরা পড়বে, তাই deploy-পূর্ব `firebase deploy --only firestore:indexes` টেস্ট আবশ্যক।
6. **PDF বাংলা ফন্ট এমবেডিং:** SutonnyMJ/Kalpurush ফন্ট আসলে প্রতিটি PDF জেনারেশন পাথে সঠিকভাবে embed হচ্ছে কিনা (লাইসেন্স ফাইল উপস্থিত কিনা) — ফন্ট ফাইল নিজেই zip-এ payload হিসেবে দেখা যায়নি।
7. **Sentry PII Masking বাস্তবায়ন:** `@sentry/nextjs` dependency আছে কিন্তু কনফিগ ফাইল (`sentry.client.config.ts` ইত্যাদি) এই স্ক্যানে খুঁজে পাওয়া যায়নি — থাকলে মাস্কিং rule verify করা প্রয়োজন।

---

# B–L. বিভাগভিত্তিক নিরীক্ষা সারসংক্ষেপ

### B. আর্কিটেকচার রিভিউ
Multi-tenant single-codebase মডেল সঠিকভাবে পরিকল্পিত। Next.js App Router + Firebase সমন্বয় আধুনিক ও যৌক্তিক। তবে Security Rules ও Client Code-এর মধ্যে "contract" (কোন field client লিখতে পারবে, কোনটা শুধু server) স্পষ্টভাবে ডকুমেন্টেড/টেস্টেড নয় — এটাই CR-01, CR-02, CR-03-এর মূল কারণ। সুপারিশ: প্রতিটি Firestore write path-এর জন্য একটি "write contract matrix" বানিয়ে Rules-এর সাথে ক্রস-চেক করা।

### C. নিরাপত্তা নিরীক্ষা
৩টি Critical (CR-01, CR-02, CR-03) + একাধিক High (reCAPTCHA অনুপস্থিতি, OTP client-side, দুর্বল CSP)। Password policy, Session timeout ধারণা ডকুমেন্টেড কিন্তু এই সেশনে সব enforcement পয়েন্ট verify করা যায়নি।

### D. ডাটাবেস অডিট
Collection ডিজাইন Blueprint অনুযায়ী সুসংগঠিত (৪৭+টি top-level collection, sub-collection এড়ানো হয়েছে যা Firestore 1MB limit রিস্ক কমায়)। কিন্তু write-time tenant validation (CR-01) ছাড়া ডেটাবেস ডিজাইন যতই ভালো হোক, বাস্তবায়নে ফাঁক থেকে যায়।

### E. Firestore অডিট
Read rules সংশোধিত ও সঠিক। Update rules-এ systemic ফাঁক (CR-01)। `cms_pages`-এর `get()` কল cost/latency বিবেচ্য (H-07)। Index সম্পূর্ণতা যাচাই বাকি।

### F. Firebase অডিট
Cloud Functions-এর ডিজাইন (callable functions দিয়ে sensitive অপারেশন wrap করা) ভালো প্র্যাকটিস। কিন্তু Self-Signup flow client ও function-এর মধ্যে সমন্বয়হীন (CR-03)। Storage Rules যথাযথ।

### G. Multi-Tenant Isolation অডিট
এটি সবচেয়ে দুর্বল অংশ — CR-01 ও CR-02 উভয়েই সরাসরি Tenant Isolation নীতিকে আঘাত করে। এই দুটো ফিক্স না করে Production Launch অনুমোদনযোগ্য নয়।

### H. পারফরম্যান্স অডিট
`cms_pages` get() call ছাড়া বড় কোনো পারফরম্যান্স রেড ফ্ল্যাগ এই স্ক্যানে ধরা পড়েনি — তবে Report/Reflow-heavy module-গুলো (M21) আলাদা যাচাই প্রয়োজন (উপরের সেকশন ৪ দেখুন)।

### I. স্কেলেবিলিটি অডিট
Non-auto-ID ব্যবহার (H-06) ছাড়া বড় কোনো স্কেলেবিলিটি সমস্যা প্রত্যক্ষ করা যায়নি এই স্ক্যানে।

### J. খরচ অপটিমাইজেশন অডিট
`cms_pages`-এর `get()` প্রতি-read cost (H-07), এবং reCAPTCHA/Rate-limiting না থাকায় (H-03) bot দিয়ে ব্যাপক লেখা হলে বিলিং স্পাইক হতে পারে — এই দুটো cost-risk হিসেবে চিহ্নিত।

### K. প্রোডাকশন প্রস্তুতি অডিট
**প্রস্তুত নয় (Not Production-Ready)** — CR-01, CR-02, CR-03 তিনটিই "release blocker" স্তরের। এগুলো ছাড়া deploy করলে (১) নতুন গ্রাহক signup করতে পারবেন না, এবং (২) বিদ্যমান গ্রাহকরা বিলিং bypass করতে পারবেন।

### L. ডিপ্লয়মেন্ট প্রস্তুতি অডিট
CSP hardening (H-05), reCAPTCHA (H-03), এবং Firestore Rules-এর Emulator-ভিত্তিক automated test suite (Blueprint v1.1 §৮.৩-এ চাওয়া হয়েছে) স্থাপন করা প্রোডাকশন ডিপ্লয়মেন্ট চেকলিস্টের অংশ হওয়া উচিত, deploy-এর প্রতিটি পরবর্তী পরিবর্তনে regression ঠেকাতে।

---

# M. চূড়ান্ত ঝুঁকি মূল্যায়ন (Final Risk Assessment)

| ঝুঁকি | মাত্রা | ব্যাখ্যা |
|---|---|---|
| Multi-tenant data hijack (CR-01) | 🔴 Critical | Document ID অনুমান করা গেলে exploit সম্ভব; auto-ID ব্যবহার হলে practical exploit কঠিন কিন্তু নীতিগতভাবে ভঙ্গুর |
| Billing bypass (CR-02, H-01) | 🔴 Critical | সহজেই exploit করা যায় — নিজের madrasahId জানা থাকলেই যথেষ্ট |
| Self-signup সম্পূর্ণ অকার্যকর (CR-03, CR-04) | 🔴 Critical | ১০০% ব্যবহারকারীর জন্য reproducible — ব্যবসায়িকভাবে সবচেয়ে জরুরি |
| Bot/Spam signup (H-03) | 🟠 High | কম প্রচেষ্টায় exploit সম্ভব |
| XSS-এর মাধ্যমে সেশন হাইজ্যাক (H-05) | 🟠 High | নির্ভর করে অন্য কোনো XSS entry point পাওয়া গেলে |

---

# চূড়ান্ত স্কোরকার্ড

| মেট্রিক | স্কোর (০-১০০) | মন্তব্য |
|---|---|---|
| **Overall Software Score** | **58 / 100** | স্থাপত্য ভালো, ডকুমেন্টেশন-কালচার চমৎকার, কিন্তু ৩টি Critical বাগ Production-blocker |
| **Security Score** | **42 / 100** | Tenant-hijack ও Billing-bypass দুটো Critical vulnerability থাকায় স্কোর কম |
| **Performance Score** | **70 / 100** | দৃশ্যমান কোনো বড় সমস্যা নেই, তবে Report module-গুলো আলাদা যাচাই বাকি বলে পূর্ণ স্কোর নয় |
| **Scalability Score** | **72 / 100** | Collection ডিজাইন ভালো; ID generation ও ইনডেক্স সম্পূর্ণতা যাচাই বাকি |
| **Maintainability Score** | **78 / 100** | Blueprint-রেফারেন্সড কমেন্ট, পরিষ্কার ফোল্ডার স্ট্রাকচার — খুবই ভালো |
| **Production Readiness Score** | **35 / 100** | CR-01/CR-02/CR-03 ফিক্স না হওয়া পর্যন্ত **Launch করা উচিত নয়** |

---

# অগ্রাধিকার-ক্রম Action Plan

| ক্রম | Issue ID | কাজ | আনুমানিক সময় |
|---|---|---|---|
| 1 | CR-03, CR-04 | Self-Signup-কে একক atomic Cloud Function-এ স্থানান্তর | ১-২ দিন |
| 2 | CR-01 | সব Update Rule-এ `tenantUnchanged()` + `resource.data` চেক যোগ ও Emulator টেস্ট | ২-৩ দিন |
| 3 | CR-02, H-01 | `madrasas` doc-এর billing field client-write ব্লক করা | ০.৫ দিন |
| 4 | H-02, H-03 | সার্ভার-সাইড OTP + reCAPTCHA v3 বাস্তবায়ন | ২ দিন |
| 5 | H-05 | Nonce-based CSP middleware | ১ দিন |
| 6 | H-06, H-07, M-01–M-04 | ছোট ফিক্সগুলো ব্যাচে সম্পন্ন | ১ দিন |
| 7 | সেকশন ৪-এর পুরোটা | ফোকাসড সেকেন্ডারি অডিট (Fee/Salary/Report/Index/PDF/Sentry) | ৩-৫ দিন |

**সার্বিক সুপারিশ:** উপরের ধাপ ১-৩ (সব Critical) সম্পন্ন এবং Firebase Emulator Suite-এ Rules Unit Test দিয়ে পুনঃযাচাই না করা পর্যন্ত Production Deployment স্থগিত রাখা উচিত।
