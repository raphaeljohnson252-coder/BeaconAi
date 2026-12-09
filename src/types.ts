export type DeviceCategory = 'Desktop' | 'Mobile' | 'Proxy' | 'Unknown';

export type TrackerSource = 'dashboard' | 'muse-api' | 'batch-csv';

export type DeliveryStatus = 'sent' | 'not_sent' | 'bounced' | 'rate_limited' | 'unknown';

export type BounceCategory = 'blocked' | 'rate_limit' | 'invalid_address' | 'bounced';

export type WorkShift = 'day' | 'night' | 'off';

export interface ShiftBucketStats {
  sent: number;
  opened: number;
  bounced: number;
  replied: number;
}

export interface DailyShiftRow {
  date: string;
  label: string;
  day: ShiftBucketStats;
  night: ShiftBucketStats;
  off: ShiftBucketStats;
  totalSent: number;
}

export interface ShiftSummaryTotals {
  day: ShiftBucketStats;
  night: ShiftBucketStats;
  off: ShiftBucketStats;
}

export interface EmailBounceInfo {
  id: string;
  threadId: string;
  timestamp: string;
  category: BounceCategory;
  smtpCode: string;
  reason: string;
  snippet: string;
}

export interface EmailDeliveryRecord {
  status: DeliveryStatus;
  sentAt: string | null;
  gmailMessageId: string | null;
  bounce: EmailBounceInfo | null;
}

export interface GmailQuotaStatus {
  sentLast24h: number;
  sentLast1h: number;
  dailyLimit: number;
  isWorkspaceAccount: boolean;
  limitWarningActive: boolean;
  recentLimitBounce: {
    timestamp: string;
    reason: string;
    smtpCode: string;
  } | null;
  lastSyncedAt: string;
}

export type OpenViewConfidence = 'confirmed' | 'likely' | 'auto' | 'self' | 'test';

export type EmailViewConfidence = 'confirmed' | 'likely' | 'auto' | 'none';

export interface OpenEvent {
  id: string;
  timestamp: string;
  client: string;
  device: DeviceCategory;
  isProxy: boolean;
  isSelfPreview: boolean;
  isTest: boolean;
  ipHash: string;
  confidence?: OpenViewConfidence;
  confidenceReason?: string;
}

export interface ClickEvent {
  id: string;
  timestamp: string;
  client: string;
  device: DeviceCategory;
  ipHash: string;
}

export interface EmailReply {
  id: string;
  threadId: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  snippet: string;
  timestamp: string;
}

export interface TrackedLink {
  id: string;
  token: string;
  label: string;
  destinationUrl: string;
  createdAt: string;
  clicks: ClickEvent[];
}

export interface TrackedEmail {
  id: string;
  token: string;
  recipient: string;
  recipientName: string;
  subject: string;
  campaign: string;
  notes: string;
  source: TrackerSource;
  createdAt: string;
  opens: OpenEvent[];
  links: TrackedLink[];
  replies?: EmailReply[];
  delivery?: EmailDeliveryRecord;
}

export interface TrackedEmailComputed extends TrackedEmail {
  pixelUrl: string;
  pixelHtml: string;
  musePrompt: string;
  validOpenCount: number;
  uniqueViewerCount: number;
  proxyOpenCount: number;
  confirmedOpenCount: number;
  likelyOpenCount: number;
  autoPreloadCount: number;
  appleAutoPreloadCount: number;
  viewConfidence: EmailViewConfidence;
  viewConfidenceLabel: string;
  viewConfidenceReason: string;
  totalClickCount: number;
  replies: EmailReply[];
  replyCount: number;
  lastRepliedAt: string | null;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  delivery: EmailDeliveryRecord;
  shift: WorkShift;
  shiftDate: string;
  shiftDateLabel: string;
  lagosTimeLabel: string;
  status: 'replied' | 'clicked' | 'opened' | 'bounced' | 'rate_limited' | 'not_sent' | 'unopened';
  computedLinks: Array<
    TrackedLink & {
      trackedUrl: string;
      clickCount: number;
      uniqueClickCount: number;
    }
  >;
}

export interface ActivityItem {
  id: string;
  type: 'open' | 'click' | 'reply' | 'bounce' | 'rate_limit';
  emailId: string;
  recipient: string;
  subject: string;
  campaign: string;
  timestamp: string;
  client: string;
  device: DeviceCategory;
  isProxy?: boolean;
  isTest?: boolean;
  viewConfidence?: OpenViewConfidence;
  viewConfidenceReason?: string;
  linkLabel?: string;
  destinationUrl?: string;
  replySnippet?: string;
  replyFrom?: string;
  bounceCode?: string;
  bounceReason?: string;
}

export interface DailySeriesPoint {
  date: string;
  label: string;
  opens: number;
  clicks: number;
  sent: number;
  daySent: number;
  nightSent: number;
  offSent: number;
}

export interface DashboardMetrics {
  totalTracked: number;
  sentConfirmed: number;
  notSentCount: number;
  bouncedEmails: number;
  rateLimitedEmails: number;
  deliveryRate: number;
  openedEmails: number;
  openRate: number;
  confirmedOpenedEmails: number;
  likelyOpenedEmails: number;
  autoOnlyOpenedEmails: number;
  realOpenRate: number;
  totalViews: number;
  confirmedViews: number;
  likelyViews: number;
  autoPreloadViews: number;
  proxyViews: number;
  clickedEmails: number;
  totalClicks: number;
  clickRate: number;
  repliedEmails: number;
  replyRate: number;
}

export const SAFE_NO_PIXEL_URL = 'https://safe.beaconmail.invalid';

export interface AppConfig {
  detectedBaseUrl: string;
  customBaseUrl: string;
  effectiveBaseUrl: string;
  ignoreInitialSeconds: number;
  safeNoPixelMode: boolean;
}

export interface DashboardPayload {
  config: AppConfig;
  metrics: DashboardMetrics;
  dailySeries: DailySeriesPoint[];
  shiftTotals: ShiftSummaryTotals;
  dailyShiftBreakdown: DailyShiftRow[];
  recentActivity: ActivityItem[];
  campaigns: string[];
  emails: TrackedEmailComputed[];
}

export interface ApiKeySummary {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
}

export interface CreatedApiKeyResponse {
  key: ApiKeySummary;
  secretKey: string;
}

export interface AdminUserSummary {
  uid: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
  isBootstrapAdmin: boolean;
  trackedEmails: number;
  opens: number;
  clicks: number;
  activeApiKeys: number;
  createdAt: string;
  lastActiveAt: string;
}

export interface AdminSiteVisit {
  id: string;
  visitorId: string;
  path: string;
  referrerHost: string;
  device: 'Desktop' | 'Mobile' | 'Tablet' | 'Bot' | 'Unknown';
  browser: string;
  country: string;
  userEmail: string;
  userName: string;
  timestamp: string;
}

export interface AdminDailyTrafficPoint {
  date: string;
  label: string;
  visits: number;
  uniqueVisitors: number;
  signups: number;
}

export interface AdminOverviewPayload {
  storage: 'supabase' | 'firestore';
  trafficTableReady: boolean;
  adminTableReady: boolean;
  days: number;
  generatedAt: string;
  summary: {
    totalVisits: number;
    visitsToday: number;
    uniqueVisitors: number;
    uniqueVisitorsToday: number;
    activeNow15m: number;
    signedInVisits: number;
    guestVisits: number;
    totalUsers: number;
    activeUsers7d: number;
    newUsersInRange: number;
    totalTrackedEmails: number;
    totalOpens: number;
    totalClicks: number;
    activeApiKeys: number;
  };
  dailyTraffic: AdminDailyTrafficPoint[];
  topPages: Array<{ label: string; count: number; uniqueVisitors: number }>;
  topReferrers: Array<{ label: string; count: number }>;
  devices: Array<{ label: string; count: number }>;
  browsers: Array<{ label: string; count: number }>;
  countries: Array<{ label: string; count: number }>;
  recentVisits: AdminSiteVisit[];
  users: AdminUserSummary[];
}
