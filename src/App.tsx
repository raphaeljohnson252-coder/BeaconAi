import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  Check,
  Copy,
  CornerUpLeft,
  ExternalLink,
  Eye,
  Flame,
  Link2,
  LogOut,
  Mail,
  Menu,
  Moon,
  MousePointerClick,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sun,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  auth,
  clearGmailAccessToken,
  db,
  FIREBASE_PROJECT_ID,
  getGmailAccessToken,
  handleFirestoreError,
  hasLinkedGmailPreviously,
  OperationType,
  restoreGmailAccessTokenForUser,
  signInWithGoogleAndGmail,
  subscribeGmailAccessToken,
} from './firebase';
import { SAFE_NO_PIXEL_URL } from './types';
import type {
  ActivityItem,
  ApiKeySummary,
  AppConfig,
  EmailDeliveryRecord,
  EmailReply,
  GmailQuotaStatus,
  WorkShift,
} from './types';
import {
  fetchAdminStatus,
  fetchServerInfo,
  recordSiteVisit,
  registerSenderShield,
  triggerTestOpen,
  workspaceBootstrap,
  workspaceCreateBatchTrackers,
  workspaceCreateTracker,
  workspaceDeleteEvent,
  workspaceDeleteTracker,
  workspaceGenerateKey,
  workspaceRevokeKey,
  workspaceSaveConfig,
} from './lib/api';
import type { StorageBackend } from './lib/api';
import { checkFirestoreAdminAccess } from './lib/firestoreAdmin';
import {
  clearGmailMessageCache,
  fetchPixelFreeThreadMessages,
  GmailTokenExpiredError,
  syncGmailDeliveryAndReplies,
} from './lib/gmailReplies';
import {
  assembleDashboardPayload,
  computeSingleEmail,
  createBatchUserTrackers,
  createUserTracker,
  deleteTrackingEvent,
  deleteUserTracker,
  downloadEmailsCsv,
  ensureUserProfile,
  generateUserConnectorKey,
  revokeUserConnectorKey,
  saveUserConfig,
  syncActiveConnectorSnapshots,
  timestampToIso,
} from './lib/firestoreStore';
import type { StoredEmailDoc, StoredEventDoc, UserProfileRecord } from './lib/firestoreStore';
import { playNotificationChime } from './lib/sound';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SignInScreen } from './components/SignInScreen';
import { BrandLogo } from './components/BrandLogo';
import { SelfViewBlockerModal } from './components/SelfViewBlockerModal';
import { OverviewView } from './components/OverviewView';
import { TrackedEmailsView } from './components/TrackedEmailsView';
import { CreateTrackerView } from './components/CreateTrackerView';
import { MuseConnectView } from './components/MuseConnectView';
import { LinksAnalyticsView } from './components/LinksAnalyticsView';
import { InsightsView } from './components/InsightsView';
import { EmailDetailDrawer } from './components/EmailDetailDrawer';
import { SidebarGlassVessel } from './components/SidebarGlassVessel';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { CommandPalette } from './components/CommandPalette';
import { AdminAnalyticsView } from './components/AdminAnalyticsView';

type NavTab = 'overview' | 'emails' | 'insights' | 'create' | 'muse' | 'links' | 'admin';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof BarChart3; adminOnly?: boolean }> = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'emails', label: 'Tracked Emails', icon: Mail },
  { id: 'insights', label: 'Insights & Leads', icon: Flame },
  { id: 'create', label: 'Create Tracker', icon: Plus },
  { id: 'muse', label: 'Muse AI Connect', icon: Plug },
  { id: 'links', label: 'Link Analytics', icon: Link2 },
  { id: 'admin', label: 'Traffic & Users', icon: Users, adminOnly: true },
];

function getInitialDarkMode(): boolean {
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('dark');
  }
  return false;
}

function getInitialSoundEnabled(): boolean {
  try {
    const saved = localStorage.getItem('beaconmail-sound');
    return saved === null ? true : saved === 'on';
  } catch {
    return true;
  }
}

interface GmailSyncSnapshot {
  repliesByEmailId: Record<string, EmailReply[]>;
  deliveryByEmailId: Record<string, EmailDeliveryRecord>;
  quota: GmailQuotaStatus | null;
  syncedAt: string;
}

const GMAIL_SYNC_CACHE_PREFIX = 'beaconmail-gmail-sync-cache:';

function readGmailSyncCache(uid: string): GmailSyncSnapshot | null {
  try {
    const raw = localStorage.getItem(`${GMAIL_SYNC_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GmailSyncSnapshot>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      repliesByEmailId:
        parsed.repliesByEmailId && typeof parsed.repliesByEmailId === 'object'
          ? parsed.repliesByEmailId
          : {},
      deliveryByEmailId:
        parsed.deliveryByEmailId && typeof parsed.deliveryByEmailId === 'object'
          ? parsed.deliveryByEmailId
          : {},
      quota: parsed.quota && typeof parsed.quota === 'object' ? parsed.quota : null,
      syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : '',
    };
  } catch {
    return null;
  }
}

function writeGmailSyncCache(uid: string, snapshot: GmailSyncSnapshot): void {
  try {
    localStorage.setItem(`${GMAIL_SYNC_CACHE_PREFIX}${uid}`, JSON.stringify(snapshot));
  } catch {
    // Ignore localStorage quota or private-mode errors
  }
}

function clearGmailSyncCache(uid: string | null): void {
  if (!uid) return;
  try {
    localStorage.removeItem(`${GMAIL_SYNC_CACHE_PREFIX}${uid}`);
  } catch {
    // Ignore storage errors
  }
}

function WorkspaceApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [detectedBaseUrl, setDetectedBaseUrl] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'
  );
  const [storageBackend, setStorageBackend] = useState<StorageBackend | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [userEmails, setUserEmails] = useState<StoredEmailDoc[]>([]);
  const [museEmails, setMuseEmails] = useState<StoredEmailDoc[]>([]);
  const [events, setEvents] = useState<StoredEventDoc[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [shiftFilter, setShiftFilter] = useState<'all' | WorkShift>('all');
  const [campaignFilterPreset, setCampaignFilterPreset] = useState<string>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(getInitialDarkMode);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(getInitialSoundEnabled);
  const [liveToast, setLiveToast] = useState<ActivityItem | null>(null);
  const [senderIpHashes, setSenderIpHashes] = useState<Set<string>>(() => new Set());
  const [muteUntil, setMuteUntil] = useState<number>(0);
  const [muteRemainingSec, setMuteRemainingSec] = useState<number>(0);
  const [blockerModalOpen, setBlockerModalOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [togglingSafeMode, setTogglingSafeMode] = useState(false);

  const [gmailToken, setGmailToken] = useState<string | null>(() => getGmailAccessToken());
  const [gmailPreviouslyLinked, setGmailPreviouslyLinked] = useState(false);
  const [gmailLastSyncedAt, setGmailLastSyncedAt] = useState<string | null>(null);
  const [repliesByEmailId, setRepliesByEmailId] = useState<Record<string, EmailReply[]>>({});
  const [deliveryByEmailId, setDeliveryByEmailId] = useState<Record<string, EmailDeliveryRecord>>({});
  const [gmailQuota, setGmailQuota] = useState<GmailQuotaStatus | null>(null);
  const [gmailSyncError, setGmailSyncError] = useState<string | null>(null);
  const [syncingReplies, setSyncingReplies] = useState(false);
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [gmailAccessHelpOpen, setGmailAccessHelpOpen] = useState(false);
  const [copiedHelpEmail, setCopiedHelpEmail] = useState(false);

  const seenEventIdsRef = useRef<Set<string> | null>(null);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const muteUntilRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);
  const lastBootstrapDigestRef = useRef<string>('');
  const bootstrapSeqRef = useRef<number>(0);
  const bootstrapInFlightRef = useRef<boolean>(false);
  const activeUidRef = useRef<string | null>(null);

  // Global keyboard shortcuts: Cmd/Ctrl+K for Command Palette, Escape to close overlays
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key !== 'Escape') return;
      if (commandPaletteOpen) {
        setCommandPaletteOpen(false);
      } else if (blockerModalOpen) {
        setBlockerModalOpen(false);
      } else if (selectedEmailId) {
        setSelectedEmailId(null);
      } else if (mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [blockerModalOpen, commandPaletteOpen, selectedEmailId, mobileMenuOpen]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    try {
      localStorage.setItem('beaconmail-sound', soundEnabled ? 'on' : 'off');
    } catch {
      // Ignore storage errors
    }
  }, [soundEnabled]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem('beaconmail-theme', isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [isDark]);

  useEffect(() => {
    void fetchServerInfo().then((info) => {
      setDetectedBaseUrl(info.detectedBaseUrl);
      setStorageBackend(info.storageBackend);
    });
  }, []);

  // Automatically record lightweight, PII-free website visits for guests and signed-in users
  useEffect(() => {
    if (!authReady) return;
    const visitPath = user ? `/${activeTab}` : '/sign-in';
    void recordSiteVisit(visitPath, user);
  }, [authReady, user, activeTab]);

  // Verify admin access securely on both Supabase and Firestore deployments
  useEffect(() => {
    if (!authReady || !user) {
      setIsAdmin(false);
      return;
    }
    let cancelled = false;
    void Promise.all([
      fetchAdminStatus(user),
      storageBackend === 'firestore' ? checkFirestoreAdminAccess(user) : Promise.resolve(false),
    ]).then(([serverRes, fsAdmin]) => {
      if (cancelled) return;
      const allowed = Boolean(serverRes.isAdmin || fsAdmin);
      setIsAdmin(allowed);
      if (!allowed) {
        setActiveTab((prev) => (prev === 'admin' ? 'overview' : prev));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, user, storageBackend]);

  // Live countdown ticker when 2-minute Sent-folder self-view mute is active
  useEffect(() => {
    muteUntilRef.current = muteUntil;
    if (muteUntil <= Date.now()) {
      setMuteRemainingSec(0);
      return;
    }
    const updateTick = () => {
      const diff = Math.max(0, Math.ceil((muteUntil - Date.now()) / 1000));
      setMuteRemainingSec(diff);
      if (diff <= 0) {
        setMuteUntil(0);
      }
    };
    updateTick();
    const interval = window.setInterval(updateTick, 1000);
    return () => window.clearInterval(interval);
  }, [muteUntil]);

  // Register sender browser cookie & remember sender IP hash when signed in
  useEffect(() => {
    if (!user) {
      setSenderIpHashes(new Set());
      return;
    }
    const storageKey = `beaconmail-sender-ips:${user.uid}`;
    let existing: string[] = [];
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          existing = parsed.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(0, 5);
        }
      }
    } catch {
      // Ignore storage errors
    }
    if (existing.length > 0) {
      setSenderIpHashes(new Set(existing));
    }

    let cancelled = false;
    void registerSenderShield(user.uid).then(({ ipHash }) => {
      if (cancelled || !ipHash) return;
      const merged = [ipHash, ...existing.filter((x) => x !== ipHash)].slice(0, 5);
      setSenderIpHashes(new Set(merged));
      try {
        localStorage.setItem(storageKey, JSON.stringify(merged));
      } catch {
        // Ignore storage errors
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    return subscribeGmailAccessToken((tok) => setGmailToken(tok));
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      const previousUid = activeUidRef.current;
      activeUidRef.current = nextUser ? nextUser.uid : null;
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        const restored = restoreGmailAccessTokenForUser(nextUser.uid);
        setGmailToken(restored);
        setGmailPreviouslyLinked(hasLinkedGmailPreviously(nextUser.uid) || Boolean(restored));
        const cached = readGmailSyncCache(nextUser.uid);
        if (cached) {
          setRepliesByEmailId(cached.repliesByEmailId);
          setDeliveryByEmailId(cached.deliveryByEmailId);
          setGmailQuota(cached.quota);
          setGmailLastSyncedAt(cached.syncedAt || null);
        }
      } else {
        setProfile(null);
        setUserEmails([]);
        setMuseEmails([]);
        setEvents([]);
        setApiKeys([]);
        setRepliesByEmailId({});
        setDeliveryByEmailId({});
        setGmailQuota(null);
        setGmailLastSyncedAt(null);
        setGmailPreviouslyLinked(false);
        setGmailSyncError(null);
        setSelectedEmailId(null);
        setMuteUntil(0);
        clearGmailAccessToken();
        clearGmailMessageCache();
        clearGmailSyncCache(previousUid);
        seenEventIdsRef.current = null;
        lastBootstrapDigestRef.current = '';
        setLoadingData(false);
      }
    });
    return () => unsub();
  }, []);

  const showLiveAlert = useCallback((event: ActivityItem) => {
    setLiveToast(event);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setLiveToast(null);
    }, 7000);

    if (soundEnabledRef.current) {
      playNotificationChime(event.type);
    }
  }, []);

  const refreshSupabaseWorkspace = useCallback(
    async (targetUser: User, silent = false, force = false) => {
      // Prevent overlapping silent background polls from racing or piling up on large workspaces
      if (silent && !force && bootstrapInFlightRef.current) {
        return;
      }
      const seq = ++bootstrapSeqRef.current;
      bootstrapInFlightRef.current = true;
      try {
        const payload = await workspaceBootstrap(targetUser);
        // Ignore stale out-of-order responses that resolved after a newer request
        if (seq !== bootstrapSeqRef.current) return;
        // Skip React state updates when the polled payload is byte-identical
        const digest = JSON.stringify([payload.profile, payload.emails, payload.events, payload.apiKeys, payload.isAdmin]);
        if (digest !== lastBootstrapDigestRef.current) {
          lastBootstrapDigestRef.current = digest;
          setProfile(payload.profile);
          setUserEmails(payload.emails);
          setMuseEmails([]);
          setEvents(payload.events);
          setApiKeys(payload.apiKeys);
          if (typeof payload.isAdmin === 'boolean') {
            setIsAdmin(payload.isAdmin);
          }
        }
        setRuntimeError(null);
      } catch (err) {
        if (!silent && seq === bootstrapSeqRef.current) {
          setRuntimeError(err instanceof Error ? err.message : 'Unable to load workspace from Supabase.');
        }
      } finally {
        if (seq === bootstrapSeqRef.current) {
          bootstrapInFlightRef.current = false;
          setLoadingData(false);
        }
      }
    },
    []
  );

  // Load & live-sync user workspace (Supabase PostgreSQL when configured, otherwise Firestore)
  useEffect(() => {
    if (!authReady || !user || !storageBackend) return;
    let active = true;
    setLoadingData(true);
    setRuntimeError(null);
    seenEventIdsRef.current = null;
    lastBootstrapDigestRef.current = '';
    bootstrapInFlightRef.current = false;

    if (storageBackend === 'supabase') {
      void refreshSupabaseWorkspace(user, false, true);
      const pollTimer = window.setInterval(() => {
        if (active && document.visibilityState !== 'hidden') {
          void refreshSupabaseWorkspace(user, true);
        }
      }, 5000);
      const onImmediateSync = () => {
        if (active && document.visibilityState === 'visible') {
          void refreshSupabaseWorkspace(user, true, true);
        }
      };
      document.addEventListener('visibilitychange', onImmediateSync);
      window.addEventListener('focus', onImmediateSync);
      window.addEventListener('online', onImmediateSync);
      return () => {
        active = false;
        window.clearInterval(pollTimer);
        document.removeEventListener('visibilitychange', onImmediateSync);
        window.removeEventListener('focus', onImmediateSync);
        window.removeEventListener('online', onImmediateSync);
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
      };
    }

    const uid = user.uid;
    void ensureUserProfile(user)
      .then((prof) => {
        if (active) setProfile(prof);
      })
      .catch((err) => {
        if (active) setRuntimeError(err instanceof Error ? err.message : 'Unable to load user profile.');
      });

    const unsubProfile = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        setProfile({
          uid,
          email: typeof d.email === 'string' ? d.email : user.email || '',
          displayName: typeof d.displayName === 'string' ? d.displayName : user.displayName || '',
          customBaseUrl: typeof d.customBaseUrl === 'string' ? d.customBaseUrl : '',
          ignoreInitialSeconds: typeof d.ignoreInitialSeconds === 'number' ? d.ignoreInitialSeconds : 5,
        });
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`)
    );

    const unsubUserEmails = onSnapshot(
      query(collection(db, 'users', uid, 'emails'), where('ownerUid', '==', uid)),
      (snap) => {
        const list: StoredEmailDoc[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ownerUid: uid,
            token: String(d.token || ''),
            recipient: String(d.recipient || ''),
            recipientName: String(d.recipientName || ''),
            subject: String(d.subject || ''),
            campaign: String(d.campaign || 'General Outreach'),
            notes: String(d.notes || ''),
            source: (d.source as StoredEmailDoc['source']) || 'dashboard',
            links: Array.isArray(d.links) ? d.links : [],
            connectorKeyHash: String(d.connectorKeyHash || ''),
            createdAt: timestampToIso(d.createdAt),
            collectionName: 'user-emails',
          };
        });
        setUserEmails(list);
        setLoadingData(false);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/emails`)
    );

    const unsubMuseEmails = onSnapshot(
      query(collection(db, 'museTrackers'), where('ownerUid', '==', uid)),
      (snap) => {
        const list: StoredEmailDoc[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ownerUid: uid,
            token: String(d.token || ''),
            recipient: String(d.recipient || ''),
            recipientName: String(d.recipientName || ''),
            subject: String(d.subject || ''),
            campaign: String(d.campaign || 'Muse AI Outreach'),
            notes: String(d.notes || ''),
            source: 'muse-api',
            links: Array.isArray(d.links) ? d.links : [],
            connectorKeyHash: String(d.connectorKeyHash || ''),
            createdAt: timestampToIso(d.createdAt),
            collectionName: 'muse-trackers',
          };
        });
        setMuseEmails(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'museTrackers')
    );

    const unsubEvents = onSnapshot(
      query(collection(db, 'trackingEvents'), where('ownerUid', '==', uid)),
      (snap) => {
        const list: StoredEventDoc[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ownerUid: uid,
            emailId: String(d.emailId || ''),
            token: String(d.token || ''),
            type: d.type === 'click' ? 'click' : 'open',
            client: String(d.client || 'Email Client'),
            device: (d.device as StoredEventDoc['device']) || 'Unknown',
            isProxy: Boolean(d.isProxy),
            isSelfPreview: Boolean(d.isSelfPreview),
            isTest: Boolean(d.isTest),
            ipHash: String(d.ipHash || ''),
            linkId: String(d.linkId || ''),
            linkLabel: String(d.linkLabel || ''),
            timestamp: timestampToIso(d.timestamp),
          };
        });
        setEvents(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'trackingEvents')
    );

    const unsubKeys = onSnapshot(
      query(collection(db, 'connectorKeys'), where('ownerUid', '==', uid)),
      (snap) => {
        const list: ApiKeySummary[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              name: String(d.name || 'Muse AI Connector'),
              prefix: String(d.prefix || 'bm_live_'),
              createdAt: timestampToIso(d.createdAt),
              lastUsedAt: d.lastUsedAt ? timestampToIso(d.lastUsedAt) : null,
              revoked: Boolean(d.revoked),
            };
          })
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        setApiKeys(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'connectorKeys')
    );

    return () => {
      active = false;
      unsubProfile();
      unsubUserEmails();
      unsubMuseEmails();
      unsubEvents();
      unsubKeys();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [authReady, user, storageBackend, refreshSupabaseWorkspace]);

  const allEmailDocs = useMemo(() => [...userEmails, ...museEmails], [userEmails, museEmails]);
  const allEmailDocsRef = useRef<StoredEmailDoc[]>(allEmailDocs);
  allEmailDocsRef.current = allEmailDocs;

  const syncRepliesNow = useCallback(async () => {
    if (!gmailToken || !user?.email) return;
    setSyncingReplies(true);
    try {
      const result = await syncGmailDeliveryAndReplies(
        gmailToken,
        user.email,
        allEmailDocsRef.current
      );
      setRepliesByEmailId((prev) => {
        const prevKey = JSON.stringify(prev);
        const nextKey = JSON.stringify(result.repliesByEmailId);
        return prevKey === nextKey ? prev : result.repliesByEmailId;
      });
      setDeliveryByEmailId((prev) => {
        const prevKey = JSON.stringify(prev);
        const nextKey = JSON.stringify(result.deliveryByEmailId);
        return prevKey === nextKey ? prev : result.deliveryByEmailId;
      });
      setGmailQuota(result.quota);
      const syncedAt = new Date().toISOString();
      setGmailLastSyncedAt(syncedAt);
      setGmailPreviouslyLinked(true);
      setGmailSyncError(null);
      writeGmailSyncCache(user.uid, {
        repliesByEmailId: result.repliesByEmailId,
        deliveryByEmailId: result.deliveryByEmailId,
        quota: result.quota,
        syncedAt,
      });
    } catch (err) {
      if (err instanceof GmailTokenExpiredError) {
        clearGmailAccessToken();
        setGmailSyncError(err.message);
      } else {
        setGmailSyncError(err instanceof Error ? err.message : 'Unable to sync Gmail right now.');
      }
    } finally {
      setSyncingReplies(false);
    }
  }, [gmailToken, user?.email, user?.uid]);

  // Poll Gmail for delivery, bounces, quota, and replies every 30s whenever Gmail is connected
  useEffect(() => {
    if (!gmailToken || !user?.email || loadingData) return;
    void syncRepliesNow();
    const timer = window.setInterval(() => {
      void syncRepliesNow();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [gmailToken, user?.email, loadingData, allEmailDocs.length, syncRepliesNow]);

  const handleConnectGmail = useCallback(async () => {
    setConnectingGmail(true);
    setRuntimeError(null);
    setGmailSyncError(null);
    try {
      const { accessToken } = await signInWithGoogleAndGmail(
        !gmailPreviouslyLinked,
        user?.email || undefined
      );
      if (accessToken) {
        setGmailToken(accessToken);
        setGmailPreviouslyLinked(true);
        setGmailAccessHelpOpen(false);
      } else {
        setGmailAccessHelpOpen(true);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      setGmailAccessHelpOpen(true);
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setRuntimeError(err instanceof Error ? err.message : 'Unable to connect Gmail.');
      }
    } finally {
      setConnectingGmail(false);
    }
  }, [gmailPreviouslyLinked, user?.email]);

  const handleLoadThread = useCallback(
    async (recipient: string, subject: string) => {
      if (!gmailToken || !user?.email) {
        throw new Error('Connect Gmail first to view this conversation.');
      }
      try {
        return await fetchPixelFreeThreadMessages(gmailToken, user.email, recipient, subject);
      } catch (err) {
        if (err instanceof GmailTokenExpiredError) {
          clearGmailAccessToken();
        }
        throw err;
      }
    },
    [gmailToken, user?.email]
  );

  const appConfig: AppConfig = useMemo(() => {
    const rawCustom = (profile?.customBaseUrl || '').trim();
    const safeNoPixelMode = rawCustom.toLowerCase() === SAFE_NO_PIXEL_URL;
    const customBaseUrl = safeNoPixelMode ? '' : rawCustom;
    return {
      detectedBaseUrl,
      customBaseUrl,
      effectiveBaseUrl: customBaseUrl || detectedBaseUrl,
      ignoreInitialSeconds: profile?.ignoreInitialSeconds ?? 30,
      safeNoPixelMode,
    };
  }, [detectedBaseUrl, profile]);

  const handleSaveWorkspaceConfig = useCallback(
    async (cfg: { customBaseUrl: string; ignoreInitialSeconds: number }) => {
      if (!user) return;
      if (storageBackend === 'supabase') {
        await workspaceSaveConfig(user, cfg);
        await refreshSupabaseWorkspace(user, true);
        return;
      }
      await saveUserConfig(user.uid, cfg);
    },
    [refreshSupabaseWorkspace, storageBackend, user]
  );

  const handleToggleSafeMode = useCallback(
    async (enabled: boolean) => {
      setTogglingSafeMode(true);
      setRuntimeError(null);
      try {
        await handleSaveWorkspaceConfig({
          customBaseUrl: enabled ? SAFE_NO_PIXEL_URL : '',
          ignoreInitialSeconds: appConfig.ignoreInitialSeconds,
        });
      } catch (err) {
        setRuntimeError(err instanceof Error ? err.message : 'Unable to switch Safe Mode right now.');
        throw err;
      } finally {
        setTogglingSafeMode(false);
      }
    },
    [appConfig.ignoreInitialSeconds, handleSaveWorkspaceConfig]
  );

  const dashboardData = useMemo(
    () =>
      assembleDashboardPayload(
        allEmailDocs,
        events,
        appConfig,
        senderIpHashes,
        repliesByEmailId,
        deliveryByEmailId
      ),
    [allEmailDocs, events, appConfig, senderIpHashes, repliesByEmailId, deliveryByEmailId]
  );

  // Trigger real-time chime + live toast when a brand-new open, click, reply, or bounce arrives
  useEffect(() => {
    if (!user || loadingData) return;
    const incomingIds = new Set(dashboardData.recentActivity.map((a) => a.id));
    if (seenEventIdsRef.current === null) {
      seenEventIdsRef.current = incomingIds;
      return;
    }
    const unseenItems = dashboardData.recentActivity.filter(
      (item) => !seenEventIdsRef.current!.has(item.id)
    );
    for (const id of incomingIds) {
      seenEventIdsRef.current.add(id);
    }
    if (unseenItems.length === 0) return;

    // Never auto-discard replies or bounces during Sent-folder mute; only discard pixel opens
    if (muteUntilRef.current > Date.now()) {
      const nonPixelItems = unseenItems.filter(
        (item) => item.type === 'reply' || item.type === 'bounce' || item.type === 'rate_limit'
      );
      for (const item of unseenItems) {
        if ((item.type === 'open' || item.type === 'click') && !item.isTest) {
          if (storageBackend === 'supabase') {
            void workspaceDeleteEvent(user, item.id)
              .then(() => refreshSupabaseWorkspace(user, true))
              .catch(() => {});
          } else {
            void deleteTrackingEvent(item.id).catch(() => {});
          }
        }
      }
      if (nonPixelItems.length > 0) {
        showLiveAlert(nonPixelItems[0]);
      }
      return;
    }

    // Never chime or pop a live alert for automated Apple MPP / Gmail proxy prefetches
    const alertableItems = unseenItems.filter(
      (item) => !(item.type === 'open' && item.isProxy && !item.isTest)
    );
    if (alertableItems.length === 0) return;

    // Prioritize limit/bounce/reply alerts if multiple arrived simultaneously
    const priority =
      alertableItems.find((i) => i.type === 'rate_limit') ||
      alertableItems.find((i) => i.type === 'bounce') ||
      alertableItems.find((i) => i.type === 'reply') ||
      alertableItems[0];
    showLiveAlert(priority);
  }, [dashboardData.recentActivity, loadingData, refreshSupabaseWorkspace, showLiveAlert, storageBackend, user]);

  // Keep active Muse AI connector stats snapshots synced on Firestore fallback only
  const activeKeyHashesKey = useMemo(
    () => apiKeys.filter((k) => !k.revoked).map((k) => k.id).join(','),
    [apiKeys]
  );

  const snapshotSyncDigest = useMemo(() => {
    if (!activeKeyHashesKey) return '';
    return JSON.stringify({
      keys: activeKeyHashesKey,
      t: dashboardData.metrics.totalTracked,
      o: dashboardData.metrics.openedEmails,
      v: dashboardData.metrics.totalViews,
      c: dashboardData.metrics.totalClicks,
      r: dashboardData.emails.slice(0, 50).map((e) => [e.id, e.status, e.validOpenCount, e.totalClickCount]),
    });
  }, [activeKeyHashesKey, dashboardData]);

  const lastSyncedSnapshotDigestRef = useRef<string>('');
  const apiKeysRef = useRef<ApiKeySummary[]>(apiKeys);
  apiKeysRef.current = apiKeys;
  const dashboardDataRef = useRef(dashboardData);
  dashboardDataRef.current = dashboardData;

  useEffect(() => {
    if (storageBackend !== 'firestore') return;
    if (!user || loadingData || !snapshotSyncDigest) return;
    if (lastSyncedSnapshotDigestRef.current === snapshotSyncDigest) return;
    const timer = window.setTimeout(() => {
      lastSyncedSnapshotDigestRef.current = snapshotSyncDigest;
      void syncActiveConnectorSnapshots(user.uid, apiKeysRef.current, dashboardDataRef.current);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [storageBackend, user, loadingData, snapshotSyncDigest]);

  const primaryActiveKeyHash = useMemo(
    () => apiKeys.find((k) => !k.revoked)?.id || '',
    [apiKeys]
  );

  const selectedEmail = useMemo(() => {
    if (!selectedEmailId) return null;
    return dashboardData.emails.find((e) => e.id === selectedEmailId) || null;
  }, [selectedEmailId, dashboardData.emails]);

  async function handleDeleteEmail(id: string) {
    if (!user) return;
    if (storageBackend === 'supabase') {
      await workspaceDeleteTracker(user, id);
      await refreshSupabaseWorkspace(user, true);
      return;
    }
    const docRecord = allEmailDocs.find((e) => e.id === id);
    if (!docRecord) return;
    await deleteUserTracker(user.uid, docRecord);
  }

  async function handleDismissEvent(eventId: string) {
    if (!user) return;
    if (storageBackend === 'supabase') {
      await workspaceDeleteEvent(user, eventId);
      await refreshSupabaseWorkspace(user, true);
      return;
    }
    await deleteTrackingEvent(eventId);
  }

  async function handleTestOpen(token: string) {
    await triggerTestOpen(token);
    if (user && storageBackend === 'supabase') {
      await refreshSupabaseWorkspace(user, true);
    }
  }

  function handleToggleSound() {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (next) {
      playNotificationChime('open');
    }
  }

  function handleNavigate(tab: NavTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120]">
        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">Loading workspace...</div>
      </div>
    );
  }

  if (!user) {
    return <SignInScreen isDark={isDark} onToggleDark={() => setIsDark((prev) => !prev)} />;
  }

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
  const activeNavLabel = visibleNavItems.find((n) => n.id === activeTab)?.label || 'Overview';

  const SidebarPreferences = (
    <div className="sidebar-prefs-wrap px-3 py-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-col gap-1.5">
      <PWAInstallButton variant="sidebar" />
      {/* Compact side-by-side utility toggles */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setIsDark((prev) => !prev)}
          aria-pressed={isDark}
          title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          {isDark ? <Moon className="w-3.5 h-3.5 text-blue-400 shrink-0" /> : <Sun className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
          <span>{isDark ? 'Dark' : 'Light'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleSound}
          aria-pressed={soundEnabled}
          title={soundEnabled ? 'Mute view alert chime' : 'Enable view alert chime'}
          className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          {soundEnabled ? (
            <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <VolumeX className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
          <span>{soundEnabled ? 'Chime On' : 'Muted'}</span>
        </button>
      </div>

      {/* 1-Click Safe Mode (No Pixel) Toggle */}
      <button
        type="button"
        disabled={togglingSafeMode}
        aria-pressed={appConfig.safeNoPixelMode}
        onClick={() => void handleToggleSafeMode(!appConfig.safeNoPixelMode).catch(() => {})}
        title="Turn on Safe Mode (No Pixel) to stop Gmail tracking blocks without changing your API key"
        className={`w-full inline-flex items-center justify-between px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
          appConfig.safeNoPixelMode
            ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700/70'
            : 'text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700/80'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          <Shield
            className={`w-3.5 h-3.5 shrink-0 ${
              appConfig.safeNoPixelMode
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          />
          <span className="truncate">Safe Mode (No Pixel)</span>
        </span>
        <span
          className={`text-[11px] font-mono font-semibold shrink-0 ml-1.5 ${
            appConfig.safeNoPixelMode
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-400 dark:text-slate-500'
          }`}
        >
          {togglingSafeMode ? '...' : appConfig.safeNoPixelMode ? 'ON' : 'OFF'}
        </span>
      </button>

      {/* Permanent Self-View Blocker Setup Button */}
      <button
        type="button"
        onClick={() => {
          setBlockerModalOpen(true);
          setMobileMenuOpen(false);
        }}
        title="Install permanent Gmail Self-View Blocker or mute self-views"
        className={`w-full inline-flex items-center justify-between px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap cursor-pointer ${
          muteRemainingSec > 0
            ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700/70'
            : 'text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700/80'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          <ShieldCheck
            className={`w-3.5 h-3.5 shrink-0 ${
              muteRemainingSec > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-blue-700 dark:text-blue-400'
            }`}
          />
          <span className="truncate">Self-View Blocker</span>
        </span>
        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0 ml-1.5">
          {muteRemainingSec > 0
            ? `${Math.floor(muteRemainingSec / 60)}:${String(muteRemainingSec % 60).padStart(2, '0')}`
            : 'Setup'}
        </span>
      </button>

      {/* Signed-in user account footer */}
      <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-blue-600/20 border border-slate-800 dark:border-blue-500/30 text-white dark:text-blue-300 text-[11px] font-semibold flex items-center justify-center shrink-0 select-none"
          >
            {(profile?.displayName || user.displayName || user.email || 'B')
              .trim()
              .slice(0, 2)
              .toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
              {profile?.displayName || user.displayName || 'Workspace'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{user.email}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void signOut(auth)}
          title="Sign out"
          aria-label="Sign out"
          className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex text-slate-900 dark:text-slate-100 transition-colors duration-200">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:w-56 xl:w-60 lg:fixed lg:inset-y-0 bg-white/95 dark:bg-[#0B111E]/95 backdrop-blur-md border-r border-slate-200/90 dark:border-slate-800/90">
          <div className="h-12 xl:h-14 px-4 xl:px-5 flex items-center border-b border-slate-200/80 dark:border-slate-800/80 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('overview')}
              className="inline-flex items-center whitespace-nowrap shrink-0 cursor-pointer focus:outline-none"
              aria-label="BeaconMail home"
            >
              <BrandLogo size="md" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto">
            <nav className="sidebar-nav-list px-2.5 py-2.5 flex flex-col gap-0.5" aria-label="Primary workspace navigation">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const issueCount =
                  item.id === 'emails'
                    ? dashboardData.metrics.bouncedEmails + dashboardData.metrics.rateLimitedEmails
                    : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`relative w-full flex items-center justify-between px-2.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'text-blue-700 dark:text-blue-400'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="desktopSidebarActiveBg"
                        transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                        className="absolute inset-0 bg-blue-50/90 dark:bg-blue-500/15 border border-blue-200/60 dark:border-blue-500/20 rounded-lg pointer-events-none"
                      />
                    )}
                    <span className="relative z-10 inline-flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      {item.label}
                    </span>
                    {item.id === 'emails' && dashboardData.metrics.totalTracked > 0 && (
                      <span className="relative z-10 inline-flex items-center gap-1.5 text-xs font-mono tabular-nums">
                        {issueCount > 0 && (
                          <span className="text-red-600 dark:text-red-400 font-semibold" title={`${issueCount} bounced`}>
                            {issueCount}!
                          </span>
                        )}
                        <span className="text-slate-400 dark:text-slate-500">
                          {dashboardData.metrics.totalTracked}
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <SidebarGlassVessel
              totalTracked={dashboardData.metrics.totalTracked}
              openedEmails={dashboardData.metrics.openedEmails}
              totalViews={dashboardData.metrics.totalViews}
              onInspectEmails={() => handleNavigate('emails')}
            />
          </div>

          {SidebarPreferences}
        </aside>

        {/* Mobile Sidebar */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              key="mobile-sidebar-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 z-40 lg:hidden bg-slate-950/50 backdrop-blur-[2px]"
              onClick={() => setMobileMenuOpen(false)}
            >
              <motion.aside
                key="mobile-sidebar-drawer"
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="w-68 bg-white dark:bg-[#0F1624] h-full border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
                  <BrandLogo size="md" />
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-label="Close navigation menu"
                    className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto">
                  <nav className="px-3 py-4 space-y-1">
                    {visibleNavItems.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigate(item.id)}
                          className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          {item.label}
                        </button>
                      );
                    })}
                  </nav>

                  <SidebarGlassVessel
                    totalTracked={dashboardData.metrics.totalTracked}
                    openedEmails={dashboardData.metrics.openedEmails}
                    totalViews={dashboardData.metrics.totalViews}
                    onInspectEmails={() => handleNavigate('emails')}
                  />
                </div>
                {SidebarPreferences}
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Viewport */}
        <div className="flex-1 lg:pl-56 xl:pl-60 flex flex-col min-w-0">
          <header className="h-12 xl:h-14 bg-white/85 dark:bg-[#0B111E]/85 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 px-4 sm:px-5 xl:px-7 flex items-center justify-between gap-4 sticky top-0 z-30">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap hidden sm:inline">
                  BeaconMail
                </span>
                <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
                  /
                </span>
                <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">{activeNavLabel}</h1>
              </nav>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                title="Quick search & commands (⌘K)"
                aria-label="Open quick search and command palette"
                className="btn-press inline-flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-500 dark:text-slate-400 bg-slate-100/80 dark:bg-slate-800/70 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 border border-slate-200/80 dark:border-slate-700/70 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Quick jump</span>
                <kbd className="hidden md:inline-block text-[10px] font-mono text-slate-400 dark:text-slate-500 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-1">
                  ⌘K
                </kbd>
              </button>
              <PWAInstallButton variant="header" />
              {gmailToken ? (
                <button
                  type="button"
                  disabled={syncingReplies}
                  onClick={() => void syncRepliesNow()}
                  title="Gmail connected — click to sync delivery, bounces, limits, and replies now"
                  className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-700/50 hover:bg-emerald-100/70 dark:hover:bg-emerald-500/20 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingReplies ? 'animate-spin text-emerald-600 dark:text-emerald-400' : ''}`} />
                  <span className="hidden sm:inline">{syncingReplies ? 'Syncing Gmail...' : 'Gmail Connected'}</span>
                </button>
              ) : gmailPreviouslyLinked ? (
                <button
                  type="button"
                  disabled={connectingGmail}
                  onClick={() => void handleConnectGmail()}
                  title="Google OAuth tokens expire every 60 minutes — click once to refresh your Gmail sync"
                  className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-700/60 hover:bg-amber-100/80 dark:hover:bg-amber-500/25 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${connectingGmail ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">{connectingGmail ? 'Refreshing...' : 'Re-sync Gmail'}</span>
                  <span className="sm:hidden">{connectingGmail ? '...' : 'Re-sync'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={connectingGmail}
                  onClick={() => void handleConnectGmail()}
                  className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50/80 dark:bg-blue-500/15 border border-blue-200/80 dark:border-blue-700/60 hover:bg-blue-100/80 dark:hover:bg-blue-500/25 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{connectingGmail ? 'Connecting...' : 'Connect Gmail'}</span>
                  <span className="sm:hidden">{connectingGmail ? '...' : 'Gmail'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => handleNavigate('create')}
                className="btn-primary-polish inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New Tracker</span>
                <span className="sm:hidden">New</span>
              </button>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-5 xl:p-7 pb-24 lg:pb-7 max-w-[1400px] w-full mx-auto">
            {/* Live Gmail Sending-Limit Warning Banner */}
            <AnimatePresence>
              {gmailQuota?.limitWarningActive && (
                <motion.div
                  key="gmail-limit-alert"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  role="alert"
                  className={`mb-5 rounded-xl border p-4 flex items-start justify-between gap-4 text-xs ${
                    gmailQuota.recentLimitBounce
                      ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/70 text-red-950 dark:text-red-100'
                      : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-100'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {gmailQuota.recentLimitBounce ? (
                      <AlertOctagon className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        {gmailQuota.recentLimitBounce
                          ? `Gmail sending limit hit (${gmailQuota.recentLimitBounce.smtpCode})`
                          : `Approaching Gmail 24-hour sending limit (${gmailQuota.sentLast24h} / ${gmailQuota.dailyLimit})`}
                      </p>
                      <p className="opacity-90 leading-relaxed">
                        {gmailQuota.recentLimitBounce
                          ? `${gmailQuota.recentLimitBounce.reason}. You have sent ${gmailQuota.sentLast24h} emails in the last 24 hours (${gmailQuota.sentLast1h} in the last hour).`
                          : `You have sent ${gmailQuota.sentLast24h} of ${gmailQuota.dailyLimit} emails in the past 24 hours (${gmailQuota.sentLast1h} in the last hour). Slow down batch sending to prevent temporary Gmail locks.`}
                      </p>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          {runtimeError && (
            <div
              role="alert"
              className="mb-6 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 rounded-md px-4 py-3 text-xs font-medium text-red-800 dark:text-red-300"
            >
              {runtimeError}
            </div>
          )}

          {gmailSyncError && activeTab !== 'overview' && (
            <div
              role="alert"
              className="mb-6 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200"
            >
              <span>{gmailSyncError}</span>
              <button
                type="button"
                onClick={() => setGmailSyncError(null)}
                aria-label="Dismiss Gmail notice"
                className="p-1 text-amber-700 dark:text-amber-300 hover:text-amber-950 dark:hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {gmailAccessHelpOpen && !gmailToken && (
            <div
              role="region"
              aria-label="Gmail connection help"
              className="mb-6 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 rounded-lg p-4 text-xs text-amber-950 dark:text-amber-100 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-sm text-amber-950 dark:text-amber-100">
                    Saw “Access blocked (Error 403)” when connecting Gmail?
                  </p>
                  <p className="mt-1 text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                    Google requires any Gmail account using reply tracking to be listed under{' '}
                    <span className="font-semibold">Test users</span> while the app is in testing mode. Ask the
                    project owner to add your Gmail address once (takes 20 seconds):
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGmailAccessHelpOpen(false)}
                  aria-label="Dismiss Gmail help"
                  className="p-1 text-amber-700 dark:text-amber-300 hover:text-amber-950 dark:hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <ol className="list-decimal list-inside space-y-1 text-amber-900 dark:text-amber-200/95">
                <li>
                  Open Google Cloud <span className="font-semibold">Audience → Test users</span> using the button below.
                </li>
                <li>
                  Click <span className="font-semibold">+ Add users</span>, paste the Gmail address(es) you want to
                  connect (up to 100 team members), and click <span className="font-semibold">Save</span>.
                </li>
                <li>
                  Return here and click <span className="font-semibold">Connect Gmail Replies</span> again.
                </li>
              </ol>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={`https://console.cloud.google.com/auth/audience?project=${FIREBASE_PROJECT_ID}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-500 rounded-md transition-colors whitespace-nowrap"
                >
                  Open Google Cloud Test Users
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                {user.email && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(user.email || '');
                      setCopiedHelpEmail(true);
                      window.setTimeout(() => setCopiedHelpEmail(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 dark:text-amber-100 bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 hover:bg-amber-100/70 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {copiedHelpEmail ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedHelpEmail ? 'Copied email' : `Copy ${user.email}`}
                  </button>
                )}
                <button
                  type="button"
                  disabled={connectingGmail}
                  onClick={() => void handleConnectGmail()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 dark:text-amber-100 bg-amber-100/80 dark:bg-amber-900/50 hover:bg-amber-200/80 dark:hover:bg-amber-900 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  Try Connect Gmail again
                </button>
              </div>
            </div>
          )}

          {loadingData ? (
            <div className="space-y-6" aria-label="Loading dashboard">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="bg-white dark:bg-slate-900 p-6 space-y-3">
                    <div className="h-3 w-20 bg-slate-100 dark:bg-slate-800 rounded-xs animate-pulse" />
                    <div className="h-7 w-16 bg-slate-100 dark:bg-slate-800 rounded-xs animate-pulse" />
                    <div className="h-2.5 w-24 bg-slate-100 dark:bg-slate-800 rounded-xs animate-pulse" />
                  </div>
                ))}
              </div>
              <div className="h-56 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg animate-pulse" />
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg animate-pulse" />
                <div className="lg:col-span-5 h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg animate-pulse" />
              </div>
            </div>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                >
                  {activeTab === 'overview' && (
                    <OverviewView
                      data={dashboardData}
                      gmailConnected={Boolean(gmailToken)}
                      gmailPreviouslyLinked={gmailPreviouslyLinked}
                      gmailLastSyncedAt={gmailLastSyncedAt}
                      gmailQuota={gmailQuota}
                      gmailSyncError={gmailSyncError}
                      syncingReplies={syncingReplies}
                      onConnectGmail={handleConnectGmail}
                      onSyncReplies={syncRepliesNow}
                      onToggleSafeMode={handleToggleSafeMode}
                      onOpenSelfViewBlocker={() => setBlockerModalOpen(true)}
                      onNavigate={handleNavigate}
                      onInspectShift={(shift) => {
                        setShiftFilter(shift);
                        handleNavigate('emails');
                      }}
                      onSelectEmail={(id) => setSelectedEmailId(id)}
                      onExportCsv={() => downloadEmailsCsv(dashboardData.emails)}
                    />
                  )}
                  {activeTab === 'emails' && (
                    <TrackedEmailsView
                      emails={dashboardData.emails}
                      campaigns={dashboardData.campaigns}
                      gmailConnected={Boolean(gmailToken)}
                      shiftFilter={shiftFilter}
                      initialCampaignFilter={campaignFilterPreset}
                      onShiftFilterChange={setShiftFilter}
                      onConnectGmail={handleConnectGmail}
                      onSelectEmail={(id) => setSelectedEmailId(id)}
                      onNavigateCreate={() => handleNavigate('create')}
                      onTestOpen={handleTestOpen}
                      onExportCsv={(list) => downloadEmailsCsv(list)}
                    />
                  )}
                  {activeTab === 'insights' && (
                    <InsightsView
                      emails={dashboardData.emails}
                      onSelectEmail={(id) => setSelectedEmailId(id)}
                      onInspectCampaign={(campaign) => {
                        setCampaignFilterPreset(campaign);
                        setShiftFilter('all');
                        handleNavigate('emails');
                      }}
                    />
                  )}
                  {activeTab === 'create' && (
                    <CreateTrackerView
                      onCreateSingle={async (input) => {
                        if (storageBackend === 'supabase') {
                          const docRow = await workspaceCreateTracker(user, {
                            ...input,
                            ignoreInitialSeconds: appConfig.ignoreInitialSeconds,
                            connectorKeyHash: primaryActiveKeyHash,
                          });
                          setUserEmails((prev) => [docRow, ...prev.filter((e) => e.id !== docRow.id)]);
                          lastBootstrapDigestRef.current = '';
                          await refreshSupabaseWorkspace(user, true, true);
                          return computeSingleEmail(
                            {
                              id: docRow.id,
                              token: docRow.token,
                              recipient: docRow.recipient,
                              recipientName: docRow.recipientName,
                              subject: docRow.subject,
                              campaign: docRow.campaign,
                              notes: docRow.notes,
                              source: docRow.source,
                              createdAt: docRow.createdAt,
                              opens: [],
                              links: docRow.links.map((l) => ({ ...l, clicks: [] })),
                            },
                            appConfig.effectiveBaseUrl
                          );
                        }
                        return createUserTracker(user.uid, input, appConfig, primaryActiveKeyHash);
                      }}
                      onCreateBatch={async (input) => {
                        if (storageBackend === 'supabase') {
                          const rows = await workspaceCreateBatchTrackers(user, {
                            ...input,
                            ignoreInitialSeconds: appConfig.ignoreInitialSeconds,
                            connectorKeyHash: primaryActiveKeyHash,
                          });
                          if (rows.length > 0) {
                            const newIds = new Set(rows.map((r) => r.id));
                            setUserEmails((prev) => [...rows, ...prev.filter((e) => !newIds.has(e.id))]);
                            lastBootstrapDigestRef.current = '';
                          }
                          await refreshSupabaseWorkspace(user, true, true);
                          return rows.map((docRow) =>
                            computeSingleEmail(
                              {
                                id: docRow.id,
                                token: docRow.token,
                                recipient: docRow.recipient,
                                recipientName: docRow.recipientName,
                                subject: docRow.subject,
                                campaign: docRow.campaign,
                                notes: docRow.notes,
                                source: docRow.source,
                                createdAt: docRow.createdAt,
                                opens: [],
                                links: docRow.links.map((l) => ({ ...l, clicks: [] })),
                              },
                              appConfig.effectiveBaseUrl
                            )
                          );
                        }
                        return createBatchUserTrackers(user.uid, input, appConfig, primaryActiveKeyHash);
                      }}
                      onTestOpen={handleTestOpen}
                      onOpenDetail={(id) => setSelectedEmailId(id)}
                    />
                  )}
                  {activeTab === 'muse' && (
                    <MuseConnectView
                      config={appConfig}
                      keys={apiKeys}
                      onSaveConfig={handleSaveWorkspaceConfig}
                      onToggleSafeMode={handleToggleSafeMode}
                      onGenerateKey={async (name) => {
                        if (storageBackend === 'supabase') {
                          const created = await workspaceGenerateKey(user, name);
                          await refreshSupabaseWorkspace(user, true);
                          return created;
                        }
                        return generateUserConnectorKey(user.uid, name, dashboardData);
                      }}
                      onRevokeKey={async (keyHash) => {
                        if (storageBackend === 'supabase') {
                          await workspaceRevokeKey(user, keyHash);
                          await refreshSupabaseWorkspace(user, true);
                          return;
                        }
                        await revokeUserConnectorKey(keyHash);
                      }}
                    />
                  )}
                  {activeTab === 'links' && (
                    <LinksAnalyticsView
                      emails={dashboardData.emails}
                      onSelectEmail={(id) => setSelectedEmailId(id)}
                      onNavigateCreate={() => handleNavigate('create')}
                    />
                  )}
                  {activeTab === 'admin' && isAdmin && (
                    <AdminAnalyticsView
                      user={user}
                      storageBackend={storageBackend || 'firestore'}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            )}
          </main>
        </div>

        {/* Live Animated Event Toast */}
        <AnimatePresence>
          {liveToast && (
            <motion.div
              key={liveToast.id}
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              role="status"
              aria-live="polite"
              className="fixed bottom-5 right-5 z-50 max-w-sm w-[calc(100vw-2.5rem)] bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-4 flex items-start gap-3"
            >
              <div className="mt-0.5 shrink-0">
                {liveToast.type === 'rate_limit' ? (
                  <AlertOctagon className="w-4 h-4 text-red-600 dark:text-red-400" />
                ) : liveToast.type === 'bounce' ? (
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" />
                ) : liveToast.type === 'reply' ? (
                  <CornerUpLeft className="w-4 h-4 text-violet-700 dark:text-violet-400" />
                ) : liveToast.type === 'click' ? (
                  <MousePointerClick className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                ) : (
                  <Eye className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEmailId(liveToast.emailId);
                    setLiveToast(null);
                  }}
                  className="w-full text-left cursor-pointer"
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {liveToast.type === 'rate_limit'
                      ? 'Gmail sending limit reached'
                      : liveToast.type === 'bounce'
                        ? `Email bounced (${liveToast.bounceCode || 'DSN'})`
                        : liveToast.type === 'reply'
                          ? 'New email reply'
                          : liveToast.type === 'click'
                            ? 'New link click'
                            : 'New email view'}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300 truncate">
                    {liveToast.type === 'reply'
                      ? `${liveToast.replyFrom || liveToast.recipient} · ${liveToast.subject}`
                      : `${liveToast.recipient} · ${liveToast.subject}`}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {liveToast.type === 'bounce' || liveToast.type === 'rate_limit'
                      ? liveToast.bounceReason || 'Click to view bounce details'
                      : liveToast.type === 'reply' && liveToast.replySnippet
                        ? `“${liveToast.replySnippet}”`
                        : `${liveToast.client} · Click to inspect`}
                  </p>
                </button>
                {(liveToast.type === 'open' || liveToast.type === 'click') && (
                  <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const evId = liveToast.id;
                        setLiveToast(null);
                        void handleDismissEvent(evId).catch(() => {});
                      }}
                      className="text-[11px] font-medium text-red-700 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300 cursor-pointer"
                    >
                      That was me (ignore view)
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLiveToast(null)}
                aria-label="Dismiss notification"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Permanent Self-View Blocker Modal */}
        <SelfViewBlockerModal
          open={blockerModalOpen}
          onClose={() => setBlockerModalOpen(false)}
          effectiveBaseUrl={appConfig.effectiveBaseUrl}
          muteRemainingSec={muteRemainingSec}
          onToggleMute={() => {
            if (muteRemainingSec > 0) {
              setMuteUntil(0);
            } else {
              setMuteUntil(Date.now() + 2 * 60 * 1000);
            }
          }}
        />

        {/* Mobile Thumb-Friendly Bottom Tab Bar */}
        <nav
          aria-label="Mobile bottom navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#0F1624]/95 backdrop-blur-md border-t border-slate-200/90 dark:border-slate-800/90 pb-[env(safe-area-inset-bottom)]"
        >
          <div className="grid grid-cols-5 h-15">
            {NAV_ITEMS.filter((item) => item.id !== 'links' && !item.adminOnly).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              const shortLabel =
                item.id === 'overview'
                  ? 'Home'
                  : item.id === 'emails'
                    ? 'Emails'
                    : item.id === 'insights'
                      ? 'Leads'
                      : item.id === 'create'
                        ? 'New'
                        : 'Muse AI';
              const issueCount =
                item.id === 'emails'
                  ? dashboardData.metrics.bouncedEmails + dashboardData.metrics.rateLimitedEmails
                  : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[10px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'text-blue-700 dark:text-blue-400'
                      : 'text-slate-500 dark:text-slate-400 active:text-slate-900 dark:active:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="mobileBottomNavBar"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="absolute top-0 inset-x-3 h-0.5 bg-blue-700 dark:bg-blue-400 rounded-b-full"
                    />
                  )}
                  <span className="relative">
                    <Icon className="w-4.5 h-4.5" />
                    {issueCount > 0 && (
                      <span className="absolute -top-1 -right-2 text-[9px] font-mono font-bold text-red-600 dark:text-red-400">
                        !
                      </span>
                    )}
                  </span>
                  <span className="whitespace-nowrap">{shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Offline Connectivity Indicator */}
        <OfflineIndicator />

        {/* Quick Search & Command Palette (Cmd/Ctrl+K) */}
        <CommandPalette
          open={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
          emails={dashboardData.emails}
          isDark={isDark}
          isAdmin={isAdmin}
          gmailConnected={Boolean(gmailToken)}
          onNavigate={handleNavigate}
          onSelectEmail={(id) => setSelectedEmailId(id)}
          onInspectShift={(shift) => {
            setShiftFilter(shift);
            handleNavigate('emails');
          }}
          onToggleTheme={() => setIsDark((prev) => !prev)}
          onSyncOrConnectGmail={() => {
            if (gmailToken) {
              void syncRepliesNow();
            } else {
              void handleConnectGmail();
            }
          }}
          onExportCsv={() => downloadEmailsCsv(dashboardData.emails)}
          onOpenSelfViewBlocker={() => setBlockerModalOpen(true)}
        />

        {/* Email Inspection Drawer */}
        <EmailDetailDrawer
          email={selectedEmail}
          gmailConnected={Boolean(gmailToken)}
          onConnectGmail={handleConnectGmail}
          onLoadThread={handleLoadThread}
          onClose={() => setSelectedEmailId(null)}
          onTestOpen={handleTestOpen}
          onDelete={handleDeleteEmail}
          onDismissEvent={handleDismissEvent}
        />
      </div>
    </MotionConfig>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
