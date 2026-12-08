-- BeaconMail PostgreSQL Schema for Supabase
-- Run this entire script once in: Supabase Dashboard -> SQL Editor -> New query -> Run

CREATE TABLE IF NOT EXISTS public.user_profiles (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  custom_base_url TEXT NOT NULL DEFAULT '',
  ignore_initial_seconds INTEGER NOT NULL DEFAULT 30 CHECK (ignore_initial_seconds >= 0 AND ignore_initial_seconds <= 60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tracked_emails (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  recipient TEXT NOT NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  campaign TEXT NOT NULL DEFAULT 'General Outreach',
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'dashboard' CHECK (source IN ('dashboard', 'muse-api', 'batch-csv')),
  links JSONB NOT NULL DEFAULT '[]'::jsonb,
  connector_key_hash TEXT NOT NULL DEFAULT '',
  ignore_initial_seconds INTEGER NOT NULL DEFAULT 30 CHECK (ignore_initial_seconds >= 0 AND ignore_initial_seconds <= 60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tracked_emails_owner_created
  ON public.tracked_emails (owner_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS public.link_tokens (
  link_token TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  email_id TEXT NOT NULL REFERENCES public.tracked_emails(id) ON DELETE CASCADE,
  link_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  destination_url TEXT NOT NULL,
  connector_key_hash TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_link_tokens_email_id
  ON public.link_tokens (email_id);

CREATE TABLE IF NOT EXISTS public.tracking_events (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  email_id TEXT NOT NULL REFERENCES public.tracked_emails(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('open', 'click')),
  client TEXT NOT NULL DEFAULT 'Email Client',
  device TEXT NOT NULL DEFAULT 'Unknown' CHECK (device IN ('Desktop', 'Mobile', 'Proxy', 'Unknown')),
  is_proxy BOOLEAN NOT NULL DEFAULT FALSE,
  is_self_preview BOOLEAN NOT NULL DEFAULT FALSE,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  ip_hash TEXT NOT NULL DEFAULT '',
  link_id TEXT NOT NULL DEFAULT '',
  link_label TEXT NOT NULL DEFAULT '',
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tracking_events_owner_ts
  ON public.tracking_events (owner_uid, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_tracking_events_email_id
  ON public.tracking_events (email_id);

CREATE TABLE IF NOT EXISTS public.connector_keys (
  key_hash TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Muse AI Connector',
  prefix TEXT NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_connector_keys_owner_created
  ON public.connector_keys (owner_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS public.site_visits (
  id TEXT PRIMARY KEY,
  visitor_id TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  referrer_host TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT 'Unknown' CHECK (device IN ('Desktop', 'Mobile', 'Tablet', 'Bot', 'Unknown')),
  browser TEXT NOT NULL DEFAULT 'Other',
  country TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  user_uid TEXT NOT NULL DEFAULT '',
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_site_visits_ts
  ON public.site_visits (timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_site_visits_visitor_ts
  ON public.site_visits (visitor_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS public.admin_users (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  granted_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Lock down direct public/anon table access; all queries run through verified server API routes
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracked_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.link_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connector_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
