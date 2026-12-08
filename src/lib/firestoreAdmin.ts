import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { AdminOverviewPayload, AdminSiteVisit, AdminUserSummary } from '../types';
import { timestampToIso } from './firestoreStore';

export const BOOTSTRAP_ADMIN_EMAIL = 'raphael.johnson252@gmail.com';

export async function checkFirestoreAdminAccess(user: User): Promise<boolean> {
  if (!user.emailVerified) return false;
  const email = (user.email || '').trim().toLowerCase();
  if (email === BOOTSTRAP_ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function toggleFirestoreAdminRole(
  actor: User,
  targetUid: string,
  targetEmail: string,
  grant: boolean
): Promise<void> {
  const path = `admins/${targetUid}`;
  try {
    if (grant) {
      await setDoc(doc(db, 'admins', targetUid), {
        uid: targetUid,
        email: targetEmail.trim().slice(0, 254),
        grantedBy: actor.uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(doc(db, 'admins', targetUid));
    }
  } catch (err) {
    handleFirestoreError(err, grant ? OperationType.CREATE : OperationType.DELETE, path);
  }
}

export async function loadFirestoreAdminOverview(days: 7 | 14 | 30): Promise<AdminOverviewPayload> {
  const nowMs = Date.now();
  const rangeStartDate = new Date(nowMs - (days - 1) * 24 * 60 * 60 * 1000);
  rangeStartDate.setUTCHours(0, 0, 0, 0);
  const rangeStartTs = Timestamp.fromDate(rangeStartDate);

  const [usersSnap, adminsSnap, museSnap, eventsSnap, keysSnap, visitsSnap] = await Promise.all([
    getDocs(query(collection(db, 'users'), limit(500))),
    getDocs(query(collection(db, 'admins'), limit(200))),
    getDocs(query(collection(db, 'museTrackers'), limit(2000))),
    getDocs(query(collection(db, 'trackingEvents'), limit(4000))),
    getDocs(query(collection(db, 'connectorKeys'), limit(500))),
    getDocs(
      query(
        collection(db, 'siteVisits'),
        where('timestamp', '>=', rangeStartTs),
        orderBy('timestamp', 'desc'),
        limit(3000)
      )
    ),
  ]);

  const adminUidSet = new Set<string>(adminsSnap.docs.map((d) => d.id));
  const bump = (cur: string, next: string) =>
    !next ? cur : !cur ? next : Date.parse(next) > Date.parse(cur) ? next : cur;

  const userStats = new Map<
    string,
    {
      uid: string;
      email: string;
      displayName: string;
      createdAt: string;
      lastActiveAt: string;
      trackedEmails: number;
      opens: number;
      clicks: number;
      activeApiKeys: number;
    }
  >();

  // Load each user's profile and bounded count of dashboard-created emails
  await Promise.all(
    usersSnap.docs.map(async (uDoc) => {
      const d = uDoc.data();
      const uid = uDoc.id;
      const createdAt = timestampToIso(d.createdAt);
      const updatedAt = timestampToIso(d.updatedAt);
      let emailCount = 0;
      let latestEmailTs = '';
      try {
        const subSnap = await getDocs(query(collection(db, 'users', uid, 'emails'), limit(1000)));
        emailCount = subSnap.size;
        for (const emDoc of subSnap.docs) {
          latestEmailTs = bump(latestEmailTs, timestampToIso(emDoc.data().createdAt));
        }
      } catch {
        // Ignore subcollection read failure for individual user
      }
      userStats.set(uid, {
        uid,
        email: typeof d.email === 'string' ? d.email : '',
        displayName: typeof d.displayName === 'string' ? d.displayName : '',
        createdAt,
        lastActiveAt: bump(bump(createdAt, updatedAt), latestEmailTs),
        trackedEmails: emailCount,
        opens: 0,
        clicks: 0,
        activeApiKeys: 0,
      });
    })
  );

  for (const mDoc of museSnap.docs) {
    const d = mDoc.data();
    const uid = String(d.ownerUid || '');
    const entry = userStats.get(uid);
    if (entry) {
      entry.trackedEmails += 1;
      entry.lastActiveAt = bump(entry.lastActiveAt, timestampToIso(d.createdAt));
    }
  }

  let totalOpens = 0;
  let totalClicks = 0;
  for (const evDoc of eventsSnap.docs) {
    const d = evDoc.data();
    if (d.isSelfPreview === true) continue;
    const uid = String(d.ownerUid || '');
    const entry = userStats.get(uid);
    if (d.type === 'click') {
      totalClicks += 1;
      if (entry) entry.clicks += 1;
    } else {
      totalOpens += 1;
      if (entry) entry.opens += 1;
    }
  }

  let activeApiKeys = 0;
  for (const kDoc of keysSnap.docs) {
    const d = kDoc.data();
    if (d.revoked === true) continue;
    activeApiKeys += 1;
    const entry = userStats.get(String(d.ownerUid || ''));
    if (entry) {
      entry.activeApiKeys += 1;
      if (d.lastUsedAt) {
        entry.lastActiveAt = bump(entry.lastActiveAt, timestampToIso(d.lastUsedAt));
      }
    }
  }

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dailyMap = new Map<
    string,
    { date: string; label: string; visits: number; visitors: Set<string>; signups: number }
  >();
  for (let i = 0; i < days; i++) {
    const d = new Date(rangeStartDate.getTime() + i * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    dailyMap.set(key, {
      date: key,
      label: `${months[d.getUTCMonth()]} ${d.getUTCDate()}`,
      visits: 0,
      visitors: new Set<string>(),
      signups: 0,
    });
  }

  const todayKey = new Date(nowMs).toISOString().slice(0, 10);
  const fifteenMinAgoMs = nowMs - 15 * 60 * 1000;
  const sevenDaysAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;

  const uniqueAll = new Set<string>();
  const uniqueToday = new Set<string>();
  const activeNow = new Set<string>();
  let visitsToday = 0;
  let signedInVisits = 0;
  let guestVisits = 0;

  const pageCounts = new Map<string, { count: number; visitors: Set<string> }>();
  const refCounts = new Map<string, number>();
  const deviceCounts = new Map<string, number>();
  const browserCounts = new Map<string, number>();
  const countryCounts = new Map<string, number>();

  const recentVisits: AdminSiteVisit[] = [];

  for (const vDoc of visitsSnap.docs) {
    const d = vDoc.data();
    const ts = timestampToIso(d.timestamp);
    const tsMs = Date.parse(ts);
    const dayKey = ts.slice(0, 10);
    const vid = String(d.visitorId || d.ipHash || vDoc.id);
    const path = String(d.path || '/');
    const ref = String(d.referrerHost || '');
    const device = (d.device as AdminSiteVisit['device']) || 'Unknown';
    const browser = String(d.browser || 'Other');
    const country = String(d.country || '');
    const uid = String(d.userUid || '');

    uniqueAll.add(vid);
    if (dayKey === todayKey) {
      visitsToday += 1;
      uniqueToday.add(vid);
    }
    if (Number.isFinite(tsMs) && tsMs >= fifteenMinAgoMs) activeNow.add(vid);
    if (uid) {
      signedInVisits += 1;
      const u = userStats.get(uid);
      if (u) u.lastActiveAt = bump(u.lastActiveAt, ts);
    } else {
      guestVisits += 1;
    }

    const bucket = dailyMap.get(dayKey);
    if (bucket) {
      bucket.visits += 1;
      bucket.visitors.add(vid);
    }

    const pEntry = pageCounts.get(path) || { count: 0, visitors: new Set<string>() };
    pEntry.count += 1;
    pEntry.visitors.add(vid);
    pageCounts.set(path, pEntry);

    const refLabel = ref || 'Direct / Bookmark';
    refCounts.set(refLabel, (refCounts.get(refLabel) || 0) + 1);
    deviceCounts.set(device, (deviceCounts.get(device) || 0) + 1);
    browserCounts.set(browser, (browserCounts.get(browser) || 0) + 1);
    if (country) countryCounts.set(country, (countryCounts.get(country) || 0) + 1);

    if (recentVisits.length < 40) {
      const linked = uid ? userStats.get(uid) : undefined;
      recentVisits.push({
        id: vDoc.id,
        visitorId: vid,
        path,
        referrerHost: ref || 'Direct',
        device,
        browser,
        country,
        userEmail: linked?.email || '',
        userName: linked?.displayName || '',
        timestamp: ts,
      });
    }
  }

  let activeUsers7d = 0;
  let newUsersInRange = 0;
  let totalTrackedEmails = 0;

  const users: AdminUserSummary[] = Array.from(userStats.values()).map((u) => {
    totalTrackedEmails += u.trackedEmails;
    const createdMs = Date.parse(u.createdAt);
    const activeMs = Date.parse(u.lastActiveAt);
    if (Number.isFinite(activeMs) && activeMs >= sevenDaysAgoMs) activeUsers7d += 1;
    if (Number.isFinite(createdMs) && createdMs >= rangeStartDate.getTime()) {
      newUsersInRange += 1;
      const b = dailyMap.get(u.createdAt.slice(0, 10));
      if (b) b.signups += 1;
    }
    const emailLower = u.email.trim().toLowerCase();
    const isBootstrapAdmin = emailLower === BOOTSTRAP_ADMIN_EMAIL;
    return {
      uid: u.uid,
      email: u.email,
      displayName: u.displayName || u.email.split('@')[0] || 'User',
      isAdmin: isBootstrapAdmin || adminUidSet.has(u.uid),
      isBootstrapAdmin,
      trackedEmails: u.trackedEmails,
      opens: u.opens,
      clicks: u.clicks,
      activeApiKeys: u.activeApiKeys,
      createdAt: u.createdAt,
      lastActiveAt: u.lastActiveAt,
    };
  });
  users.sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));

  const toRanked = (m: Map<string, number>, max = 10) =>
    Array.from(m.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, max);

  return {
    storage: 'firestore',
    trafficTableReady: true,
    adminTableReady: true,
    days,
    generatedAt: new Date().toISOString(),
    summary: {
      totalVisits: visitsSnap.size,
      visitsToday,
      uniqueVisitors: uniqueAll.size,
      uniqueVisitorsToday: uniqueToday.size,
      activeNow15m: activeNow.size,
      signedInVisits,
      guestVisits,
      totalUsers: users.length,
      activeUsers7d,
      newUsersInRange,
      totalTrackedEmails,
      totalOpens,
      totalClicks,
      activeApiKeys,
    },
    dailyTraffic: Array.from(dailyMap.values()).map((d) => ({
      date: d.date,
      label: d.label,
      visits: d.visits,
      uniqueVisitors: d.visitors.size,
      signups: d.signups,
    })),
    topPages: Array.from(pageCounts.entries())
      .map(([label, info]) => ({ label, count: info.count, uniqueVisitors: info.visitors.size }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    topReferrers: toRanked(refCounts, 10),
    devices: toRanked(deviceCounts, 6),
    browsers: toRanked(browserCounts, 8),
    countries: toRanked(countryCounts, 10),
    recentVisits,
    users,
  };
}
