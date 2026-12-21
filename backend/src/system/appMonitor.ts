import fs from 'node:fs/promises';
import path from 'node:path';
import { assertManageableServiceName, getServiceSnapshot } from './systemd';

export type MonitorServiceSnapshot = Awaited<ReturnType<typeof getServiceSnapshot>>;

export interface AppMonitorConfig {
    enabled: boolean;
    name: string;
    healthUrl: string;
    backupDir: string;
    serviceName: string;
    snapshotServiceName: string;
}

export interface MonitorHistorySample {
    ts: number;
    up: boolean;
    latencyMs: number;
}

export interface MonitorIncident {
    startedAt: number;
    endedAt: number | null;
    durationSec: number | null;
}

export interface MonitorDirectoryData {
    autoDegraded: boolean;
    manualOverride: boolean;
    manualReason: string | null;
    manualUpdatedAt: number | null;
    lastCheckedAt: number | null;
    lastLatencyMs: number | null;
    backupAvailable: boolean;
    backupAgeSeconds: number | null;
    snapshotSizeBytes: number | null;
    samples: MonitorHistorySample[];
    incidents: MonitorIncident[];
}

export interface AppMonitorSnapshot {
    config: AppMonitorConfig;
    checkedAt: number;
    health: {
        reachable: boolean;
        latencyMs: number;
        status: string;
        databaseStatus: string;
        databaseLatencyMs: number | null;
        cache: {
            entries: number;
            maxEntries: number;
            hits: number;
            misses: number;
            staleServed: number;
            invalidations: number;
            hitRate: number;
        } | null;
    };
    backup: MonitorDirectoryData;
    service: MonitorServiceSnapshot | null;
}

const ALLOWED_BACKUP_PREFIXES = ['/var/lib/', '/opt/', '/srv/', '/tmp/'];
const SNAPSHOT_MAX_AGE_MS = 86_400_000;
const STATE_FRESH_MS = 180_000;

export function validateMonitorHealthUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        throw new Error('Invalid healthUrl format');
    }
    if (parsed.protocol !== 'http:') {
        throw new Error('healthUrl must use http:// on loopback');
    }
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        throw new Error('healthUrl must target localhost or 127.0.0.1');
    }
    return parsed.toString();
}

export function validateMonitorBackupDir(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (trimmed.includes('\0') || trimmed.includes('..')) {
        throw new Error('backupDir must not contain path traversal');
    }
    const normalized = path.posix.normalize(trimmed).replace(/\/+$/, '');
    const allowed = ALLOWED_BACKUP_PREFIXES.some((prefix) => normalized.startsWith(prefix) && normalized.length > prefix.length);
    if (!allowed) {
        throw new Error('backupDir must live under /var/lib/, /opt/, /srv/, or /tmp/');
    }
    return normalized;
}

export function sanitizeMonitorConfig(input: Partial<AppMonitorConfig>): AppMonitorConfig {
    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 64) : 'App Monitor';
    const enabled = Boolean(input.enabled);
    const healthUrl = typeof input.healthUrl === 'string' && input.healthUrl.trim()
        ? validateMonitorHealthUrl(input.healthUrl)
        : '';
    const backupDir = typeof input.backupDir === 'string' && input.backupDir.trim()
        ? validateMonitorBackupDir(input.backupDir)
        : '';

    let serviceName = '';
    if (typeof input.serviceName === 'string' && input.serviceName.trim()) {
        serviceName = input.serviceName.trim();
        assertManageableServiceName(serviceName);
    }

    let snapshotServiceName = '';
    if (typeof input.snapshotServiceName === 'string' && input.snapshotServiceName.trim()) {
        snapshotServiceName = input.snapshotServiceName.trim();
        assertManageableServiceName(snapshotServiceName);
    }

    return {
        enabled,
        name,
        healthUrl,
        backupDir,
        serviceName,
        snapshotServiceName,
    };
}

async function readJsonSafe<T>(filePath: string): Promise<T | null> {
    try {
        const raw = await fs.readFile(filePath, 'utf8');
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

export async function readMonitorDirectory(backupDir: string, now = Date.now()): Promise<MonitorDirectoryData> {
    const empty: MonitorDirectoryData = {
        autoDegraded: false,
        manualOverride: false,
        manualReason: null,
        manualUpdatedAt: null,
        lastCheckedAt: null,
        lastLatencyMs: null,
        backupAvailable: false,
        backupAgeSeconds: null,
        snapshotSizeBytes: null,
        samples: [],
        incidents: [],
    };
    if (!backupDir) return empty;

    const [state, override, history, catalog] = await Promise.all([
        readJsonSafe<{ down?: boolean; checked?: number; latencyMs?: number }>(path.join(backupDir, 'state.json')),
        readJsonSafe<{ forced?: boolean; updatedAt?: number; reason?: string }>(path.join(backupDir, 'override.json')),
        readJsonSafe<{ samples?: MonitorHistorySample[]; incidents?: MonitorIncident[] }>(path.join(backupDir, 'history.json')),
        (async () => {
            try {
                const catalogPath = path.join(backupDir, 'catalog.json');
                const [raw, info] = await Promise.all([fs.readFile(catalogPath, 'utf8'), fs.stat(catalogPath)]);
                const parsed = JSON.parse(raw) as { created?: number };
                return { created: parsed.created, size: info.size };
            } catch {
                return null;
            }
        })(),
    ]);

    const lastCheckedAt = typeof state?.checked === 'number' ? state.checked : null;
    const autoDegraded = Boolean(state?.down === true && lastCheckedAt !== null && now - lastCheckedAt < STATE_FRESH_MS);
    const lastLatencyMs = typeof state?.latencyMs === 'number' ? state.latencyMs : null;

    const manualOverride = override?.forced === true;
    const manualReason = typeof override?.reason === 'string' && override.reason.trim() ? override.reason.trim() : null;
    const manualUpdatedAt = typeof override?.updatedAt === 'number' ? override.updatedAt : null;

    let backupAvailable = false;
    let backupAgeSeconds: number | null = null;
    let snapshotSizeBytes: number | null = null;
    if (catalog && typeof catalog.created === 'number') {
        snapshotSizeBytes = catalog.size;
        const age = now - catalog.created;
        if (age >= 0 && age < SNAPSHOT_MAX_AGE_MS) {
            backupAvailable = true;
            backupAgeSeconds = Math.floor(age / 1000);
        }
    }

    const samples = Array.isArray(history?.samples) ? history.samples.slice(-120) : [];
    const incidents = Array.isArray(history?.incidents) ? history.incidents.slice(0, 20) : [];

    return {
        autoDegraded,
        manualOverride,
        manualReason,
        manualUpdatedAt,
        lastCheckedAt,
        lastLatencyMs,
        backupAvailable,
        backupAgeSeconds,
        snapshotSizeBytes,
        samples,
        incidents,
    };
}

export async function writeBackupOverride(
    backupDir: string,
    forced: boolean,
    reason?: string,
    now = Date.now()
): Promise<{ forced: boolean; updatedAt: number; reason: string | null }> {
    const safeDir = validateMonitorBackupDir(backupDir);
    if (!safeDir) {
        throw new Error('backupDir is not configured');
    }

    const payload = {
        forced: Boolean(forced),
        updatedAt: now,
        reason: typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 140) : null,
    };

    const target = path.join(safeDir, 'override.json');
    const temp = path.join(safeDir, `override.${process.pid}.${now}.tmp`);
    await fs.writeFile(temp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o644 });
    await fs.chmod(temp, 0o644).catch(() => {});
    await fs.rename(temp, target);
    return payload;
}

export async function fetchMonitorHealth(healthUrl: string): Promise<AppMonitorSnapshot['health']> {
    const startedAt = Date.now();
    if (!healthUrl) {
        return {
            reachable: false,
            latencyMs: 0,
            status: 'unconfigured',
            databaseStatus: 'unknown',
            databaseLatencyMs: null,
            cache: null,
        };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
        const res = await fetch(healthUrl, { signal: controller.signal, headers: { Accept: 'application/json' } });
        clearTimeout(timer);
        const latencyMs = Date.now() - startedAt;
        const data = (await res.json()) as Record<string, any>;
        const dbObj = data?.services?.database;
        const databaseStatus = typeof dbObj === 'string' ? dbObj : (dbObj?.status ?? 'unknown');
        const databaseLatencyMs = typeof dbObj?.latency === 'number' ? dbObj.latency : null;
        const cache = data?.cache && typeof data.cache === 'object' ? data.cache : null;

        return {
            reachable: res.ok,
            latencyMs,
            status: typeof data?.status === 'string' ? data.status : (res.ok ? 'ok' : 'error'),
            databaseStatus,
            databaseLatencyMs,
            cache,
        };
    } catch {
        clearTimeout(timer);
        return {
            reachable: false,
            latencyMs: Date.now() - startedAt,
            status: 'unreachable',
            databaseStatus: 'error',
            databaseLatencyMs: null,
            cache: null,
        };
    }
}

export async function collectAppMonitorSnapshot(config: AppMonitorConfig): Promise<AppMonitorSnapshot> {
    const [health, backup, service] = await Promise.all([
        fetchMonitorHealth(config.healthUrl),
        readMonitorDirectory(config.backupDir),
        config.serviceName
            ? getServiceSnapshot(config.serviceName).catch(() => null)
            : Promise.resolve(null),
    ]);

    return {
        config,
        checkedAt: Date.now(),
        health,
        backup,
        service,
    };
}
