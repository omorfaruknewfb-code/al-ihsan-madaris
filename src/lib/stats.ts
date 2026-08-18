// Blueprint R04 — Stats Aggregation Architecture
//
// সমস্যা: Balance/Total হিসাবের জন্য আগে পুরো collection client-side fetch করে
// reduce() দিয়ে যোগ করা হতো — এতে pagination বসালে (max 50/page) টোটাল ভুল হয়ে
// যেত, কারণ শুধু বর্তমান page-এর ৫০টি record-এর উপর reduce() চলত।
//
// সমাধান: Firestore Aggregation Query (getAggregateFromServer + sum()/count())
// ব্যবহার করে server-side-এ সম্পূর্ণ collection-এর উপর সরাসরি sum/count বের করা,
// আলাদা কোনো read/write cost ছাড়াই পুরো dataset client-এ না এনে। এটি একটি
// billed-as-1-read aggregation query — client-side reduce()-এর দরকার নেই।
//
// এটি Cloud Function-ভিত্তিক pre-computed summary document-এর তুলনায় সহজ এবং
// কম moving parts — এবং তাৎক্ষণিক সঠিক ফলাফল দেয় (stale summary doc-এর ঝুঁকি নেই)।
// ভবিষ্যতে collection খুব বড় (১০,০০০+ docs) হলে Cloud Function দিয়ে
// pre-aggregated summary doc (T29-এর মতো) যোগ করা যেতে পারে — কিন্তু বর্তমান স্কেলে
// (একক মাদ্রাসার আর্থিক লেনদেন) Aggregation Query যথেষ্ট এবং সঠিক।

import {
  collection,
  query,
  where,
  getAggregateFromServer,
  sum,
  count,
  type QueryConstraint,
  type Firestore,
} from 'firebase/firestore';

/**
 * একটি collection-এর উপর madrasahId + status='active' + অতিরিক্ত filter সহ
 * sum(field) ও count() একসাথে বের করে — পুরো dataset client-এ না এনেই।
 */
export async function getAggregateSum(
  db: Firestore,
  collectionName: string,
  madrasahId: string,
  sumField: string,
  extraConstraints: QueryConstraint[] = [],
  includeStatusFilter: boolean = true
): Promise<{ total: number; docCount: number }> {
  const constraints: QueryConstraint[] = [where('madrasahId', '==', madrasahId)];
  if (includeStatusFilter) {
    constraints.push(where('status', '==', 'active'));
  }
  constraints.push(...extraConstraints);

  const q = query(collection(db, collectionName), ...constraints);
  const snap = await getAggregateFromServer(q, {
    total: sum(sumField),
    docCount: count(),
  });

  return {
    total: snap.data().total || 0,
    docCount: snap.data().docCount || 0,
  };
}

/** শুধু count() লাগলে — pagination-এ "মোট কতটি" দেখানোর জন্য */
export async function getAggregateCount(
  db: Firestore,
  collectionName: string,
  madrasahId: string,
  extraConstraints: QueryConstraint[] = [],
  includeStatusFilter: boolean = true
): Promise<number> {
  const constraints: QueryConstraint[] = [where('madrasahId', '==', madrasahId)];
  if (includeStatusFilter) {
    constraints.push(where('status', '==', 'active'));
  }
  constraints.push(...extraConstraints);

  const q = query(collection(db, collectionName), ...constraints);
  const snap = await getAggregateFromServer(q, { docCount: count() });
  return snap.data().docCount || 0;
}

/**
 * একসাথে একাধিক sum() aggregation চালানোর সুবিধার্থে (যেমন income + expense
 * একই সময়ে লাগে) — Promise.all wrapper।
 */
export async function getMultipleAggregateSums(
  db: Firestore,
  requests: Array<{
    collectionName: string;
    madrasahId: string;
    sumField: string;
    extraConstraints?: QueryConstraint[];
    includeStatusFilter?: boolean;
  }>
): Promise<Array<{ total: number; docCount: number }>> {
  return Promise.all(
    requests.map((r) =>
      getAggregateSum(
        db,
        r.collectionName,
        r.madrasahId,
        r.sumField,
        r.extraConstraints || [],
        r.includeStatusFilter !== false
      )
    )
  );
}
