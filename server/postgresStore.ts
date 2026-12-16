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

