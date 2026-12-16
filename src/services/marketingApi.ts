import { getActiveMetaCompanyId } from './metaApi';

export type MarketingPlatform = 'instagram' | 'facebook';
export type MarketingPostFormat = 'feed' | 'reel' | 'story';
export type MarketingPostStatus =
  | 'rascunho'
  | 'agendado'
  | 'publicando'
  | 'publicado'
  | 'erro';

export interface MarketingPost {
  id: string;
  companyId: string;
  title: string;
  caption: string;
  platforms: MarketingPlatform[];
  postType: MarketingPostFormat;
  mediaUrl: string | null;
  mediaType: 'image' | 'video' | null;
  status: MarketingPostStatus;
  scheduledAt: string | null;
  publishedAt: string | null;
  publishedIds?: {
    facebookPostId?: string | null;
    instagramMediaId?: string | null;
  };
  campaignTag?: string;
  lastError: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface InsightsTimelinePoint {
  date: string;
  label: string;
  reach: number;
  impressions: number;
  interactions: number;
}

export interface TopPostMetric {
  id: string;
  platform: 'instagram' | 'facebook';
  caption: string;
  permalink: string | null;
  thumbnailUrl: string | null;
  timestamp: string;
  likes: number;
  comments: number;
}

export interface MarketingInsightsResponse {
  ok: boolean;
  companyId: string;
  period: string;
  connected: boolean;
  realOAuthConnected: boolean;
  dataSource: 'meta_api' | 'not_connected';
  account: {
    pageName: string | null;
    igUsername: string | null;
    igName: string | null;
    followersCount: number;
    mediaCount: number;
  };
  summary: {
    reach: number;
    impressions: number;
    profileViews: number;
    accountsEngaged: number;
    websiteClicks: number;
    pageViews: number;
    pageEngagedUsers: number;
    engagementRate: number;
  };
  timeline: InsightsTimelinePoint[];
  topPosts: TopPostMetric[];
  warning: string | null;
}

export interface MetaAdAccountItem {
  id: string;
  name: string;
  accountStatus: number;
  currency: string;
  amountSpent: number;
}

export interface MetaCampaignItem {
  id: string;
  name: string;
  status: string;
  effectiveStatus: string;
  objective: string;
  dailyBudgetBrl: number | null;
  lifetimeBudgetBrl: number | null;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  ctr: number;
  cpc: number;
  leads: number;
  cpl: number;
  createdTime: string | null;
}

export interface MarketingCampaignsResponse {
  ok: boolean;
  connected: boolean;
  adAccountId: string | null;
  adAccountName: string | null;
  campaigns: MetaCampaignItem[];
  totals: {
    spend: number;
    impressions: number;
    reach: number;
    clicks: number;
    leads: number;
    ctr: number;
    cpl: number;
  };
  warning: string | null;
  error?: string;
}

function resolveCid(override?: string): string {
  const raw = (override || getActiveMetaCompanyId()).trim();
  return raw || 'laema';
}

function buildHeaders(companyId: string, json = false): Record<string, string> {
  const h: Record<string, string> = {
    'X-Requested-With': 'LaemaCRM',
    'X-Company-Id': companyId,
  };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}

export async function listMarketingPosts(companyIdOverride?: string): Promise<MarketingPost[]> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(`/api/marketing/posts?companyId=${encodeURIComponent(cid)}`, {
    cache: 'no-store',
    credentials: 'include',
    headers: buildHeaders(cid),
  });
  if (!res.ok) throw new Error('Falha ao carregar postagens.');
  const data = (await res.json()) as { ok: boolean; posts?: MarketingPost[] };
  return Array.isArray(data.posts) ? data.posts : [];
}

export async function saveMarketingPost(
  payload: {
    id?: string;
    title?: string;
    caption: string;
    platforms: MarketingPlatform[];
    postType: MarketingPostFormat;
    mediaUrl?: string | null;
    mediaType?: 'image' | 'video' | null;
    status?: 'rascunho' | 'agendado';
    scheduledAt?: string | null;
    campaignTag?: string;
    createdBy?: string;
    publishNow?: boolean;
  },
  companyIdOverride?: string
): Promise<{ ok: boolean; post?: MarketingPost; error?: string }> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(`/api/marketing/posts?companyId=${encodeURIComponent(cid)}`, {
    method: 'POST',
    credentials: 'include',
    headers: buildHeaders(cid, true),
    body: JSON.stringify({ ...payload, companyId: cid }),
  });
  return res.json();
}

export async function publishMarketingPostNow(
  postId: string,
  companyIdOverride?: string
): Promise<{ ok: boolean; post?: MarketingPost; error?: string }> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(
    `/api/marketing/posts/${encodeURIComponent(postId)}/publish?companyId=${encodeURIComponent(cid)}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildHeaders(cid, true),
      body: JSON.stringify({ companyId: cid }),
    }
  );
  return res.json();
}

export async function deleteMarketingPost(
  postId: string,
  companyIdOverride?: string
): Promise<{ ok: boolean; error?: string }> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(
    `/api/marketing/posts/${encodeURIComponent(postId)}?companyId=${encodeURIComponent(cid)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: buildHeaders(cid),
    }
  );
  return res.json();
}

export async function uploadMarketingMedia(
  dataUrl: string,
  companyIdOverride?: string
): Promise<{
  ok: boolean;
  mediaUrl?: string;
  relativeUrl?: string;
  mediaType?: 'image' | 'video';
  error?: string;
}> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(`/api/marketing/media?companyId=${encodeURIComponent(cid)}`, {
    method: 'POST',
    credentials: 'include',
    headers: buildHeaders(cid, true),
    body: JSON.stringify({ companyId: cid, dataUrl }),
  });
  return res.json();
}

export async function fetchMarketingInsights(
  period: '7d' | '30d' | '90d' = '30d',
  companyIdOverride?: string
): Promise<MarketingInsightsResponse> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(
    `/api/marketing/insights?period=${encodeURIComponent(period)}&companyId=${encodeURIComponent(cid)}`,
    {
      cache: 'no-store',
      credentials: 'include',
      headers: buildHeaders(cid),
    }
  );
  if (!res.ok) throw new Error('Falha ao consultar métricas sociais.');
  return res.json();
}

export async function fetchAdAccounts(companyIdOverride?: string): Promise<{
  ok: boolean;
  connected: boolean;
  selectedAdAccountId: string | null;
  accounts: MetaAdAccountItem[];
  warning: string | null;
}> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(
    `/api/marketing/ad-accounts?companyId=${encodeURIComponent(cid)}`,
    {
      cache: 'no-store',
      credentials: 'include',
      headers: buildHeaders(cid),
    }
  );
  if (!res.ok) throw new Error('Falha ao listar contas de anúncio.');
  return res.json();
}

export async function selectAdAccount(
  adAccountId: string,
  adAccountName: string,
  companyIdOverride?: string
): Promise<{ ok: boolean; error?: string }> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(
    `/api/marketing/ad-accounts/select?companyId=${encodeURIComponent(cid)}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildHeaders(cid, true),
      body: JSON.stringify({ companyId: cid, adAccountId, adAccountName }),
    }
  );
  return res.json();
}

export async function fetchMarketingCampaigns(
  period: '7d' | '30d' | '90d' = '30d',
  adAccountId?: string | null,
  companyIdOverride?: string
): Promise<MarketingCampaignsResponse> {
  const cid = resolveCid(companyIdOverride);
  const params = new URLSearchParams({ period, companyId: cid });
  if (adAccountId) params.set('adAccountId', adAccountId);
  const res = await fetch(`/api/marketing/campaigns?${params.toString()}`, {
    cache: 'no-store',
    credentials: 'include',
    headers: buildHeaders(cid),
  });
  if (!res.ok) throw new Error('Falha ao carregar campanhas Meta Ads.');
  return res.json();
}

export async function updateCampaignStatus(
  campaignId: string,
  status: 'ACTIVE' | 'PAUSED',
  companyIdOverride?: string
): Promise<{ ok: boolean; error?: string }> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(
    `/api/marketing/campaigns/${encodeURIComponent(campaignId)}/status?companyId=${encodeURIComponent(cid)}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildHeaders(cid, true),
      body: JSON.stringify({ companyId: cid, status }),
    }
  );
  return res.json();
}

export async function updateCampaignBudget(
  campaignId: string,
  dailyBudgetBrl: number,
  companyIdOverride?: string
): Promise<{ ok: boolean; error?: string }> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(
    `/api/marketing/campaigns/${encodeURIComponent(campaignId)}/budget?companyId=${encodeURIComponent(cid)}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildHeaders(cid, true),
      body: JSON.stringify({ companyId: cid, dailyBudgetBrl }),
    }
  );
  return res.json();
}

export async function generateMarketingCaption(
  params: {
    companyName: string;
    niche: string;
    topic: string;
    tone: string;
    postType: MarketingPostFormat;
    whatsappCta?: string;
  },
  companyIdOverride?: string
): Promise<{ ok: boolean; caption?: string; source?: string; error?: string }> {
  const cid = resolveCid(companyIdOverride);
  const res = await fetch(
    `/api/marketing/generate-caption?companyId=${encodeURIComponent(cid)}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildHeaders(cid, true),
      body: JSON.stringify({ ...params, companyId: cid }),
    }
  );
  return res.json();
}
