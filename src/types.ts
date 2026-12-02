export type DeviceCategory = 'Desktop' | 'Mobile' | 'Proxy' | 'Unknown';

export type TrackerSource = 'dashboard' | 'muse-api' | 'batch-csv';

export interface OpenEvent {
  id: string;
  timestamp: string;
  client: string;
  device: DeviceCategory;
  isProxy: boolean;
  isSelfPreview: boolean;
  isTest: boolean;
  ipHash: string;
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
}

export interface TrackedEmailComputed extends TrackedEmail {
  pixelUrl: string;
  pixelHtml: string;
  musePrompt: string;
  validOpenCount: number;
  uniqueViewerCount: number;
  proxyOpenCount: number;
  totalClickCount: number;
  replies: EmailReply[];
  replyCount: number;
  lastRepliedAt: string | null;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  status: 'replied' | 'clicked' | 'opened' | 'unopened';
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
  type: 'open' | 'click' | 'reply';
  emailId: string;
  recipient: string;
  subject: string;
  campaign: string;
  timestamp: string;
  client: string;
  device: DeviceCategory;
  isProxy?: boolean;
  isTest?: boolean;
  linkLabel?: string;
  destinationUrl?: string;
  replySnippet?: string;
  replyFrom?: string;
}

export interface DailySeriesPoint {
  date: string;
  label: string;
  opens: number;
  clicks: number;
  sent: number;
}

export interface DashboardMetrics {
  totalTracked: number;
  openedEmails: number;
  openRate: number;
  totalViews: number;
  proxyViews: number;
  clickedEmails: number;
  totalClicks: number;
  clickRate: number;
  repliedEmails: number;
  replyRate: number;
}

export interface AppConfig {
  detectedBaseUrl: string;
  customBaseUrl: string;
  effectiveBaseUrl: string;
  ignoreInitialSeconds: number;
}

export interface DashboardPayload {
  config: AppConfig;
  metrics: DashboardMetrics;
  dailySeries: DailySeriesPoint[];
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
