import postgres from 'postgres';

function resolveDatabaseUrl(): { url: string; sourceVar: string } {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return { url: process.env.DATABASE_URL.trim(), sourceVar: 'DATABASE_URL' };
  }
  if (process.env.DATABASE_PRIVATE_URL && process.env.DATABASE_PRIVATE_URL.trim()) {
    return { url: process.env.DATABASE_PRIVATE_URL.trim(), sourceVar: 'DATABASE_PRIVATE_URL' };
  }
  if (process.env.DATABASE_PUBLIC_URL && process.env.DATABASE_PUBLIC_URL.trim()) {
    return { url: process.env.DATABASE_PUBLIC_URL.trim(), sourceVar: 'DATABASE_PUBLIC_URL' };
  }
  if (process.env.POSTGRES_URL && process.env.POSTGRES_URL.trim()) {
    return { url: process.env.POSTGRES_URL.trim(), sourceVar: 'POSTGRES_URL' };
  }
  if (process.env.PGHOST && process.env.PGUSER && process.env.PGDATABASE) {
    const built = `postgresql://${encodeURIComponent(process.env.PGUSER)}:${encodeURIComponent(
      process.env.PGPASSWORD || ''
    )}@${process.env.PGHOST}:${process.env.PGPORT || '5432'}/${encodeURIComponent(
      process.env.PGDATABASE
    )}`;
    return { url: built, sourceVar: 'PGHOST/PGUSER/PGDATABASE' };
  }
  return { url: '', sourceVar: 'nenhuma' };
}

let sqlClient: ReturnType<typeof postgres> | null = null;
let pgReady = false;
let pgLastError: string | null = null;
let pgSourceVar = 'nenhuma';
let pgSslModeUsed = 'none';
let pgLastWriteAt: number | null = null;

export interface PostgresDiagnostics {
  hasEnvVar: boolean;
  sourceVar: string;
  connected: boolean;
  sslMode: string;
  lastError: string | null;
  lastWriteAt: number | null;
}

export function hasPostgresConfig(): boolean {
  const { url } = resolveDatabaseUrl();
  return Boolean(url && url.length > 0);
}

export function isPostgresReady(): boolean {
  return pgReady && sqlClient !== null;
}

export function getPostgresDiagnostics(): PostgresDiagnostics {
  const { url, sourceVar } = resolveDatabaseUrl();
  return {
    hasEnvVar: Boolean(url && url.length > 0),
    sourceVar: pgSourceVar !== 'nenhuma' ? pgSourceVar : sourceVar,
    connected: pgReady && sqlClient !== null,
    sslMode: pgSslModeUsed,
    lastError: pgLastError,
    lastWriteAt: pgLastWriteAt,
  };
}

let initPromise: Promise<boolean> | null = null;

async function tryConnectWithSsl(
  url: string,
  sslOption: boolean | 'prefer' | { rejectUnauthorized: boolean },
  label: string
): Promise<ReturnType<typeof postgres>> {
  const client = postgres(url, {
    ssl: sslOption as any,
    max: 15,
    idle_timeout: 30,
    max_lifetime: 1800,
    connect_timeout: 8,
    onnotice: () => {},
  });

  try {
    await client`
      CREATE TABLE IF NOT EXISTS laema_crm_storage (
        store_key TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `;
    await client`
      CREATE TABLE IF NOT EXISTS laema_contact_avatars (
        avatar_key TEXT PRIMARY KEY,
        content_type TEXT NOT NULL,
        image_b64 TEXT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `;
    pgSslModeUsed = label;
    return client;
  } catch (err) {
    await client.end({ timeout: 1 }).catch(() => {});
    throw err;
  }
}

export async function initPostgresStore(): Promise<boolean> {
  if (pgReady && sqlClient !== null) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { url, sourceVar } = resolveDatabaseUrl();
    pgSourceVar = sourceVar;

    if (!url) {
      pgReady = false;
      pgLastError =
        'Variável DATABASE_URL não encontrada no serviço Node.js. Na Railway, adicione a variável DATABASE_URL = ${{Postgres.DATABASE_URL}} nas variáveis deste serviço.';
      return false;
    }

    const attempts: Array<{
      ssl: boolean | 'prefer' | { rejectUnauthorized: boolean };
      label: string;
    }> = [
      { ssl: 'prefer', label: 'prefer' },
      { ssl: { rejectUnauthorized: false }, label: 'ssl-no-verify' },
      { ssl: false, label: 'no-ssl' },
    ];

    let lastErr: unknown = null;
    for (const attempt of attempts) {
      try {
        sqlClient = await tryConnectWithSsl(url, attempt.ssl, attempt.label);
        pgReady = true;
        pgLastError = null;
        console.log(
          `[PostgreSQL] Conectado com sucesso via ${sourceVar} (SSL: ${attempt.label}).`
        );
        return true;
      } catch (err) {
        lastErr = err;
      }
    }

    pgReady = false;
    pgLastError =
      lastErr instanceof Error ? lastErr.message : String(lastErr || 'Erro desconhecido');
    console.error('[PostgreSQL] Falha ao inicializar conexão PostgreSQL:', pgLastError);
    return false;
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}

export async function pgGetRecord<T = unknown>(
  key: string
): Promise<{ payload: T; updatedAt: number } | null> {
  if (!sqlClient || !pgReady) return null;
  try {
    const rows = await sqlClient<{ payload: T; updated_at: string | number }[]>`
      SELECT payload, updated_at
      FROM laema_crm_storage
      WHERE store_key = ${key}
      LIMIT 1
    `;
    if (!rows || rows.length === 0) return null;
    const row = rows[0];
    const parsedPayload =
      typeof row.payload === 'string' ? (JSON.parse(row.payload) as T) : row.payload;
    return {
      payload: parsedPayload,
      updatedAt: Number(row.updated_at) || Date.now(),
    };
  } catch (err) {
    pgLastError = err instanceof Error ? err.message : String(err);
    console.error(`[PostgreSQL] Erro ao ler chave "${key}":`, err);
    return null;
  }
}

export async function pgSetRecord(
  key: string,
  payload: unknown,
  updatedAt: number = Date.now()
): Promise<boolean> {
  if (!sqlClient || !pgReady) return false;
  try {
    await sqlClient`
      INSERT INTO laema_crm_storage (store_key, payload, updated_at)
      VALUES (${key}, ${sqlClient.json(payload as any)}, ${updatedAt})
      ON CONFLICT (store_key)
      DO UPDATE SET
        payload = EXCLUDED.payload,
        updated_at = EXCLUDED.updated_at
    `;
    pgLastWriteAt = Date.now();
    pgLastError = null;
    return true;
  } catch (err) {
    pgLastError = err instanceof Error ? err.message : String(err);
    console.error(`[PostgreSQL] Erro ao gravar chave "${key}":`, err);
    return false;
  }
}

export async function pgDeleteRecord(key: string): Promise<boolean> {
  if (!sqlClient || !pgReady) return false;
  try {
    await sqlClient`
      DELETE FROM laema_crm_storage
      WHERE store_key = ${key}
    `;
    return true;
  } catch (err) {
    console.error(`[PostgreSQL] Erro ao remover chave "${key}":`, err);
    return false;
  }
}

export async function pgGetAvatar(
  avatarKey: string
): Promise<{ buffer: Buffer; contentType: string; updatedAt: number } | null> {
  if (!sqlClient || !pgReady || !avatarKey) return null;
  try {
    const rows = await sqlClient<
      { content_type: string; image_b64: string; updated_at: string | number }[]
    >`
      SELECT content_type, image_b64, updated_at
      FROM laema_contact_avatars
      WHERE avatar_key = ${avatarKey}
      LIMIT 1
    `;
    if (!rows || rows.length === 0) return null;
    const row = rows[0];
    if (!row.image_b64) return null;
    const buffer = Buffer.from(row.image_b64, 'base64');
    if (buffer.length === 0) return null;
    return {
      buffer,
      contentType: row.content_type || 'image/jpeg',
      updatedAt: Number(row.updated_at) || Date.now(),
    };
  } catch {
    return null;
  }
}

export async function pgSetAvatar(
  avatarKey: string,
  buffer: Buffer,
  contentType: string,
  updatedAt: number = Date.now()
): Promise<boolean> {
  if (!sqlClient || !pgReady || !avatarKey || !buffer.length) return false;
  try {
    const imageB64 = buffer.toString('base64');
    await sqlClient`
      INSERT INTO laema_contact_avatars (avatar_key, content_type, image_b64, updated_at)
      VALUES (${avatarKey}, ${contentType || 'image/jpeg'}, ${imageB64}, ${updatedAt})
      ON CONFLICT (avatar_key)
      DO UPDATE SET
        content_type = EXCLUDED.content_type,
        image_b64 = EXCLUDED.image_b64,
        updated_at = EXCLUDED.updated_at
    `;
    return true;
  } catch {
    return false;
  }
}

export interface StoragePurgeResult {
  ran: boolean;
  deletedVideos: number;
  deletedOldMedia: number;
  prunedBudgetMedia: number;
  strippedWorkspaces: number;
  beforeTableBytes: number;
  afterTableBytes: number;
  vacuumFullRan: boolean;
}

let isStoragePurgeRunning = false;

export async function pgPurgeVideosAndPruneOldMedia(options?: {
  maxMediaAgeDays?: number;
  maxLiveMediaBudgetBytes?: number;
  runVacuumFull?: boolean;
}): Promise<StoragePurgeResult> {
  const emptyResult: StoragePurgeResult = {
    ran: false,
    deletedVideos: 0,
    deletedOldMedia: 0,
    prunedBudgetMedia: 0,
    strippedWorkspaces: 0,
    beforeTableBytes: 0,
    afterTableBytes: 0,
    vacuumFullRan: false,
  };
  if (!sqlClient || !pgReady || isStoragePurgeRunning) return emptyResult;
  isStoragePurgeRunning = true;

  const maxMediaAgeDays = Math.max(1, options?.maxMediaAgeDays ?? 30);
  const maxLiveMediaBudgetBytes = Math.max(
    50 * 1024 * 1024,
    options?.maxLiveMediaBudgetBytes ?? 150 * 1024 * 1024
  );
  const allowVacuumFull = options?.runVacuumFull !== false;

  try {
    const [beforeStats] = await sqlClient<{ physical_table_bytes: string | number }[]>`
      SELECT pg_total_relation_size('public.laema_crm_storage')::bigint AS physical_table_bytes
    `;
    const beforeTableBytes = Number(beforeStats?.physical_table_bytes || 0);

    // 1. Delete ALL cached video payloads (wa_media:*) and raw video descriptors (wa_rawmsg:*)
    const delVideoMedia = await sqlClient`
      DELETE FROM laema_crm_storage
      WHERE store_key LIKE 'wa_media:%'
        AND (
          payload->>'type' = 'video'
          OR LEFT(COALESCE(payload->>'mediaUrl', ''), 11) = 'data:video/'
        )
    `;
    const delVideoRaw = await sqlClient`
      DELETE FROM laema_crm_storage
      WHERE store_key LIKE 'wa_rawmsg:%'
        AND (
          payload->>'crmType' = 'video'
          OR payload->>'mediaType' IN ('video', 'ptv')
        )
    `;
    const deletedVideos = (delVideoMedia.count || 0) + (delVideoRaw.count || 0);

    // 2. Delete heavy media cache & raw descriptors older than maxMediaAgeDays (keep all text chats & contacts!)
    const cutoffMs = Date.now() - maxMediaAgeDays * 24 * 60 * 60 * 1000;
    const delOldMedia = await sqlClient`
      DELETE FROM laema_crm_storage
      WHERE (store_key LIKE 'wa_media:%' OR store_key LIKE 'wa_rawmsg:%')
        AND updated_at < ${cutoffMs}
    `;
    const deletedOldMedia = delOldMedia.count || 0;

    // 3. Strip inline data:video/ URLs embedded directly inside company_workspace* and wa_contacts* rows
    let strippedWorkspaces = 0;
    try {
      const wsRows = await sqlClient<
        { store_key: string; payload: unknown }[]
      >`
        SELECT store_key, payload
        FROM laema_crm_storage
        WHERE store_key = 'company_workspace'
           OR store_key LIKE 'company_workspace:%'
           OR store_key = 'wa_contacts'
           OR store_key LIKE 'wa_contacts:%'
      `;

      for (const row of wsRows) {
        const parsed =
          typeof row.payload === 'string'
            ? (JSON.parse(row.payload) as Record<string, unknown>)
            : (row.payload as Record<string, unknown>);
        if (!parsed || typeof parsed !== 'object') continue;
        let changed = false;

        if (
          row.store_key.startsWith('company_workspace') &&
          Array.isArray(parsed.conversations)
        ) {
          for (const conv of parsed.conversations as Array<Record<string, unknown>>) {
            if (!conv || !Array.isArray(conv.messages)) continue;
            for (const msg of conv.messages as Array<Record<string, unknown>>) {
              if (
                msg &&
                typeof msg.mediaUrl === 'string' &&
                msg.mediaUrl.startsWith('data:video/')
              ) {
                delete msg.mediaUrl;
                changed = true;
              }
            }
          }
        }

        if (row.store_key.startsWith('wa_contacts') && Array.isArray(parsed.recentMessages)) {
          for (const msg of parsed.recentMessages as Array<Record<string, unknown>>) {
            if (
              msg &&
              typeof msg.mediaUrl === 'string' &&
              (msg.mediaUrl.startsWith('data:video/') ||
                msg.type === 'video' ||
                (msg.mediaUrl.startsWith('data:') && msg.mediaUrl.length > 500_000))
            ) {
              delete msg.mediaUrl;
              changed = true;
            }
          }
        }

        if (changed) {
          await sqlClient`
            UPDATE laema_crm_storage
            SET payload = ${sqlClient.json(parsed as any)}
            WHERE store_key = ${row.store_key}
          `;
          strippedWorkspaces += 1;
        }
      }
    } catch (stripErr) {
      console.warn('[PostgreSQL Retention] Aviso ao limpar vídeos de workspaces:', stripErr);
    }

    // 4. Ensure remaining live wa_media:* fits safely under budget before VACUUM FULL
    let prunedBudgetMedia = 0;
    try {
      const [mediaStats] = await sqlClient<{ media_bytes: string | number }[]>`
        SELECT COALESCE(SUM(pg_column_size(payload)), 0)::bigint AS media_bytes
        FROM laema_crm_storage
        WHERE store_key LIKE 'wa_media:%'
      `;
      if (Number(mediaStats?.media_bytes || 0) > maxLiveMediaBudgetBytes) {
        const delBudget = await sqlClient`
          WITH ranked AS (
            SELECT
              store_key,
              SUM(pg_column_size(payload)) OVER (ORDER BY updated_at DESC, store_key) AS running_bytes
            FROM laema_crm_storage
            WHERE store_key LIKE 'wa_media:%'
          )
          DELETE FROM laema_crm_storage
          WHERE store_key IN (
            SELECT store_key FROM ranked WHERE running_bytes > ${maxLiveMediaBudgetBytes}
          )
        `;
        prunedBudgetMedia = delBudget.count || 0;
      }
    } catch (budgetErr) {
      console.warn('[PostgreSQL Retention] Aviso ao aplicar orçamento de mídia:', budgetErr);
    }

    // 5. Reclaim dead tuples without extra disk overhead first
    await sqlClient.unsafe('VACUUM (ANALYZE) public.laema_crm_storage').catch(() => {});

    // 6. Compact physical table & return GBs to OS only when bloat is significant and live rows fit safely
    const [liveStats] = await sqlClient<
      {
        approx_live_bytes: string | number;
        physical_table_bytes: string | number;
      }[]
    >`
      SELECT
        COALESCE(SUM(pg_column_size(payload)), 0)::bigint AS approx_live_bytes,
        pg_total_relation_size('public.laema_crm_storage')::bigint AS physical_table_bytes
      FROM laema_crm_storage
    `;
    const approxLiveBytes = Number(liveStats?.approx_live_bytes || 0);
    const currentPhysicalBytes = Number(liveStats?.physical_table_bytes || 0);

    let vacuumFullRan = false;
    const hasSignificantBloat =
      currentPhysicalBytes > 120 * 1024 * 1024 &&
      (deletedVideos > 0 ||
        deletedOldMedia > 0 ||
        strippedWorkspaces > 0 ||
        prunedBudgetMedia > 0 ||
        currentPhysicalBytes > approxLiveBytes * 1.4);

    if (allowVacuumFull && hasSignificantBloat && approxLiveBytes < 350 * 1024 * 1024) {
      try {
        await sqlClient.unsafe('VACUUM (FULL, ANALYZE) public.laema_crm_storage');
        vacuumFullRan = true;
        await sqlClient.unsafe('CHECKPOINT').catch(() => {});
      } catch (vacErr) {
        console.warn('[PostgreSQL Retention] VACUUM FULL não pôde executar:', vacErr);
      }
    }

    const [afterStats] = await sqlClient<{ physical_table_bytes: string | number }[]>`
      SELECT pg_total_relation_size('public.laema_crm_storage')::bigint AS physical_table_bytes
    `;
    const afterTableBytes = Number(afterStats?.physical_table_bytes || currentPhysicalBytes);

    console.log(
      `[PostgreSQL Retention] Limpeza concluída: vídeos=${deletedVideos}, mídias>30d=${deletedOldMedia}, orçamento=${prunedBudgetMedia}, workspaces=${strippedWorkspaces}, antes=${Math.round(
        beforeTableBytes / (1024 * 1024)
      )}MB, depois=${Math.round(afterTableBytes / (1024 * 1024))}MB, vacuumFull=${vacuumFullRan}`
    );

    return {
      ran: true,
      deletedVideos,
      deletedOldMedia,
      prunedBudgetMedia,
      strippedWorkspaces,
      beforeTableBytes,
      afterTableBytes,
      vacuumFullRan,
    };
  } catch (err) {
    console.error('[PostgreSQL Retention] Erro na limpeza automática:', err);
    return emptyResult;
  } finally {
    isStoragePurgeRunning = false;
  }
}



