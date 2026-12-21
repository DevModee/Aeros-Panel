import { useCallback, useEffect, useState } from 'react';
import {
    Activity,
    AlertTriangle,
    CheckCircle2,
    Database,
    HardDrive,
    RefreshCw,
    Settings2,
    ShieldAlert,
    ShieldCheck,
    Zap,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface MonitorConfig {
    enabled: boolean;
    name: string;
    healthUrl: string;
    backupDir: string;
    serviceName: string;
    snapshotServiceName: string;
}

interface MonitorSample {
    ts: number;
    up: boolean;
    latencyMs: number;
}

interface MonitorIncident {
    startedAt: number;
    endedAt: number | null;
    durationSec: number | null;
}

interface MonitorSnapshot {
    config: MonitorConfig;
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
    backup: {
        autoDegraded: boolean;
        manualOverride: boolean;
        manualReason: string | null;
        manualUpdatedAt: number | null;
        lastCheckedAt: number | null;
        lastLatencyMs: number | null;
        backupAvailable: boolean;
        backupAgeSeconds: number | null;
        snapshotSizeBytes: number | null;
        samples: MonitorSample[];
        incidents: MonitorIncident[];
    };
    service: {
        status?: string;
        metrics?: {
            memoryBytes?: number | null;
            cpuUsageNSec?: number | null;
        } | null;
    } | null;
}

function formatAge(seconds: number | null): string {
    if (seconds === null) return 'N/A';
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    if (mins < 60) return `${mins}m ${seconds % 60}s`;
    const hours = Math.floor(mins / 60);
    return `${hours}h ${mins % 60}m`;
}

function formatBytes(bytes: number | null | undefined): string {
    if (bytes === null || bytes === undefined) return 'N/A';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(ts: number | null): string {
    if (!ts) return '—';
    return new Date(ts).toLocaleString();
}

export function Monitor() {
    const [snapshot, setSnapshot] = useState<MonitorSnapshot | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [showConfig, setShowConfig] = useState(false);
    const [overrideReason, setOverrideReason] = useState('');

    const [form, setForm] = useState<MonitorConfig>({
        enabled: true,
        name: 'PelleMarket',
        healthUrl: 'http://127.0.0.1:4000/health/details',
        backupDir: '/var/lib/pelle-catalog',
        serviceName: 'pellemarket-backend.service',
        snapshotServiceName: 'pelle-catalog.service',
    });

    const loadStatus = useCallback(async (silent = false) => {
        if (!silent) setRefreshing(true);
        try {
            const data = await apiFetch<MonitorSnapshot>('/api/monitor/status');
            setSnapshot(data);
            setError('');
            if (!data.config.healthUrl && !data.config.backupDir) {
                setShowConfig(true);
            } else {
                setForm(data.config);
            }
        } catch (err: any) {
            setError(err?.message || 'Failed to load monitor status');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        void loadStatus();
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') {
                void loadStatus(true);
            }
        }, 15_000);
        return () => window.clearInterval(timer);
    }, [loadStatus]);

    const handleSaveConfig = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusyAction('config');
        setError('');
        setMessage('');
        try {
            const saved = await apiFetch<MonitorConfig>('/api/monitor/config', {
                method: 'PUT',
                body: JSON.stringify(form),
            });
            setForm(saved);
            setShowConfig(false);
            setMessage('Monitor configuration saved.');
            await loadStatus(true);
        } catch (err: any) {
            setError(err?.message || 'Failed to save configuration');
        } finally {
            setBusyAction(null);
        }
    };

    const handleToggleBackupOverride = async (forced: boolean) => {
        setBusyAction('override');
        setError('');
        setMessage('');
        try {
            await apiFetch('/api/monitor/backup-override', {
                method: 'POST',
                body: JSON.stringify({ forced, reason: forced ? overrideReason : '' }),
            });
            setMessage(forced ? 'Manual fallback mode ENABLED.' : 'Manual fallback mode DISABLED.');
            if (!forced) setOverrideReason('');
            await loadStatus(true);
        } catch (err: any) {
            setError(err?.message || 'Failed to toggle fallback mode');
        } finally {
            setBusyAction(null);
        }
    };

    const handleSnapshotNow = async () => {
        setBusyAction('snapshot');
        setError('');
        setMessage('');
        try {
            await apiFetch('/api/monitor/snapshot-now', { method: 'POST' });
            setMessage('Snapshot service triggered.');
            window.setTimeout(() => void loadStatus(true), 2000);
        } catch (err: any) {
            setError(err?.message || 'Failed to run snapshot service');
        } finally {
            setBusyAction(null);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center gap-3 text-aeros-blue font-mono py-12">
                <Activity className="animate-spin" size={18} />
                <span>LOADING_MONITOR...</span>
            </div>
        );
    }

    const health = snapshot?.health;
    const backup = snapshot?.backup;
    const service = snapshot?.service;
    const fallbackActive = Boolean(backup?.manualOverride || backup?.autoDegraded);
    const dbOk = health?.databaseStatus === 'ok';
    const samples = backup?.samples ?? [];
    const avgLatency =
        samples.length > 0
            ? Math.round(samples.reduce((sum, s) => sum + (s.latencyMs || 0), 0) / samples.length)
            : null;
    const upCount = samples.filter((s) => s.up).length;
    const uptimePct = samples.length > 0 ? ((upCount / samples.length) * 100).toFixed(1) : null;

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-aeros-gray pb-4">
                <div>
                    <div className="flex items-center gap-3">
                        <h2 className="text-2xl font-bold text-aeros-blue tracking-wider">
                            {snapshot?.config.name || 'APP_MONITOR'}
                        </h2>
                        <span
                            className={`px-2.5 py-0.5 text-xs font-bold tracking-wider border ${
                                fallbackActive
                                    ? 'border-amber-500/60 bg-amber-500/10 text-amber-300'
                                    : health?.reachable && dbOk
                                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                                      : 'border-red-500/60 bg-red-500/10 text-red-300'
                            }`}
                        >
                            {backup?.manualOverride
                                ? 'MANUAL_FALLBACK'
                                : backup?.autoDegraded
                                  ? 'AUTO_FALLBACK'
                                  : health?.reachable && dbOk
                                    ? 'HEALTHY'
                                    : 'DEGRADED'}
                        </span>
                    </div>
                    <p className="text-xs text-gray-400 mt-1">
                        On-demand health, cache telemetry, fallback switch & outage history
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => void loadStatus()}
                        disabled={refreshing}
                        className="flex items-center gap-2 px-3 py-2 text-xs bg-aeros-gray text-aeros-blue border border-aeros-blue/30 hover:border-aeros-blue cursor-pointer disabled:opacity-50"
                    >
                        <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
                        <span>REFRESH</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowConfig((v) => !v)}
                        className="flex items-center gap-2 px-3 py-2 text-xs bg-transparent text-gray-300 border border-aeros-gray hover:border-aeros-purple cursor-pointer"
                    >
                        <Settings2 size={14} />
                        <span>CONFIG</span>
                    </button>
                </div>
            </div>

            {error && (
                <div className="p-3 border border-red-500/60 bg-red-500/10 text-red-300 text-xs flex items-center gap-2">
                    <AlertTriangle size={15} />
                    <span>{error}</span>
                </div>
            )}

            {message && (
                <div className="p-3 border border-emerald-500/50 bg-emerald-500/10 text-emerald-300 text-xs flex items-center gap-2">
                    <CheckCircle2 size={15} />
                    <span>{message}</span>
                </div>
            )}

            {/* Config panel */}
            {showConfig && (
                <form
                    onSubmit={handleSaveConfig}
                    className="p-4 border border-aeros-gray bg-aeros-gray/20 space-y-4"
                >
                    <h3 className="text-sm font-bold text-aeros-blue tracking-wider">MONITOR_CONFIGURATION</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                        <label className="space-y-1 block">
                            <span className="text-gray-400">NAME</span>
                            <input
                                type="text"
                                value={form.name}
                                onChange={(e) => setForm({ ...form, name: e.target.value })}
                                className="w-full bg-aeros-dark border border-aeros-gray px-3 py-2 text-white"
                            />
                        </label>
                        <label className="space-y-1 block">
                            <span className="text-gray-400">HEALTH_URL (loopback only)</span>
                            <input
                                type="text"
                                value={form.healthUrl}
                                onChange={(e) => setForm({ ...form, healthUrl: e.target.value })}
                                placeholder="http://127.0.0.1:4000/health/details"
                                className="w-full bg-aeros-dark border border-aeros-gray px-3 py-2 text-white"
                            />
                        </label>
                        <label className="space-y-1 block">
                            <span className="text-gray-400">BACKUP_DIR</span>
                            <input
                                type="text"
                                value={form.backupDir}
                                onChange={(e) => setForm({ ...form, backupDir: e.target.value })}
                                placeholder="/var/lib/pelle-catalog"
                                className="w-full bg-aeros-dark border border-aeros-gray px-3 py-2 text-white"
                            />
                        </label>
                        <label className="space-y-1 block">
                            <span className="text-gray-400">BACKEND_SERVICE</span>
                            <input
                                type="text"
                                value={form.serviceName}
                                onChange={(e) => setForm({ ...form, serviceName: e.target.value })}
                                placeholder="pellemarket-backend.service"
                                className="w-full bg-aeros-dark border border-aeros-gray px-3 py-2 text-white"
                            />
                        </label>
                        <label className="space-y-1 block">
                            <span className="text-gray-400">SNAPSHOT_SERVICE (optional)</span>
                            <input
                                type="text"
                                value={form.snapshotServiceName}
                                onChange={(e) => setForm({ ...form, snapshotServiceName: e.target.value })}
                                placeholder="pelle-catalog.service"
                                className="w-full bg-aeros-dark border border-aeros-gray px-3 py-2 text-white"
                            />
                        </label>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="submit"
                            disabled={busyAction === 'config'}
                            className="px-4 py-2 text-xs font-bold bg-aeros-blue text-aeros-dark cursor-pointer disabled:opacity-50"
                        >
                            {busyAction === 'config' ? 'SAVING...' : 'SAVE_CONFIG'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowConfig(false)}
                            className="px-4 py-2 text-xs text-gray-400 border border-aeros-gray cursor-pointer"
                        >
                            CANCEL
                        </button>
                    </div>
                </form>
            )}

            {/* KPI Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="p-4 border border-aeros-gray bg-aeros-gray/15">
                    <div className="flex items-center justify-between text-xs text-gray-400 mb-2">
                        <span>API_AND_DB</span>
                        <Database size={15} className={dbOk ? 'text-emerald-400' : 'text-red-400'} />
                    </div>
                    <div className="text-xl font-bold text-white">
                        {health?.reachable ? (dbOk ? 'ONLINE' : 'DB_ERROR') : 'OFFLINE'}
                    </div>
                    <div className="text-xs text-gray-400 mt-1">
                        API: {health?.latencyMs ?? 0}ms | DB: {health?.databaseLatencyMs ?? 'N/A'}ms
                    </div>
                </div>

                <div className="p-4 border border-aeros-gray bg-aeros-gray/15">
                    <div className="flex items-center justify-between text-xs text-gray-400 mb-2">
                        <span>PUBLIC_CACHE</span>
                        <Zap size={15} className="text-aeros-blue" />
                    </div>
                    <div className="text-xl font-bold text-white">
                        {health?.cache ? `${health.cache.hitRate}% HIT` : 'N/A'}
                    </div>
                    <div className="text-xs text-gray-400 mt-1">
                        {health?.cache
                            ? `${health.cache.entries}/${health.cache.maxEntries} keys | ${health.cache.hits}H / ${health.cache.misses}M / ${health.cache.staleServed}S`
                            : 'No telemetry yet'}
                    </div>
                </div>

                <div className="p-4 border border-aeros-gray bg-aeros-gray/15">
                    <div className="flex items-center justify-between text-xs text-gray-400 mb-2">
                        <span>BACKUP_SNAPSHOT</span>
                        <HardDrive size={15} className={backup?.backupAvailable ? 'text-emerald-400' : 'text-amber-400'} />
                    </div>
                    <div className="text-xl font-bold text-white">
                        {backup?.backupAvailable ? formatAge(backup.backupAgeSeconds) : 'MISSING'}
                    </div>
                    <div className="text-xs text-gray-400 mt-1">
                        Size: {formatBytes(backup?.snapshotSizeBytes)} | Checked: {backup?.lastLatencyMs ?? 'N/A'}ms
                    </div>
                </div>

                <div className="p-4 border border-aeros-gray bg-aeros-gray/15">
                    <div className="flex items-center justify-between text-xs text-gray-400 mb-2">
                        <span>SERVICE_RESOURCES</span>
                        <Activity size={15} className="text-aeros-purple" />
                    </div>
                    <div className="text-xl font-bold text-white">
                        {formatBytes(service?.metrics?.memoryBytes)}
                    </div>
                    <div className="text-xs text-gray-400 mt-1">
                        State: {service?.status || 'unknown'} | CPU: {service?.metrics?.cpuUsageNSec !== null && service?.metrics?.cpuUsageNSec !== undefined ? `${(service.metrics.cpuUsageNSec / 1e9).toFixed(1)}s` : 'N/A'}
                    </div>
                </div>
            </div>

            {/* Fallback Manual Switch */}
            <div className="p-4 border border-aeros-gray bg-aeros-gray/15 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm font-bold text-white">
                        {backup?.manualOverride ? (
                            <ShieldAlert size={16} className="text-amber-400" />
                        ) : (
                            <ShieldCheck size={16} className="text-emerald-400" />
                        )}
                        <span>MANUAL_BACKUP_MODE</span>
                    </div>
                    <p className="text-xs text-gray-400">
                        {backup?.manualOverride
                            ? `Forced ON since ${formatTime(backup.manualUpdatedAt)}${backup.manualReason ? ` (${backup.manualReason})` : ''}`
                            : 'Traffic routes to live Appwrite normally. Enable to force public catalog fallback immediately.'}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {!backup?.manualOverride && (
                        <input
                            type="text"
                            value={overrideReason}
                            onChange={(e) => setOverrideReason(e.target.value)}
                            placeholder="Optional reason..."
                            className="bg-aeros-dark border border-aeros-gray px-3 py-2 text-xs text-white w-48"
                        />
                    )}
                    <button
                        type="button"
                        disabled={busyAction !== null || !snapshot?.config.backupDir}
                        onClick={() => void handleToggleBackupOverride(!backup?.manualOverride)}
                        className={`px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50 ${
                            backup?.manualOverride
                                ? 'bg-emerald-500 text-aeros-dark'
                                : 'bg-amber-500 text-aeros-dark'
                        }`}
                    >
                        {busyAction === 'override'
                            ? 'UPDATING...'
                            : backup?.manualOverride
                              ? 'DISABLE_FALLBACK'
                              : 'FORCE_FALLBACK_ON'}
                    </button>
                    {snapshot?.config.snapshotServiceName && (
                        <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleSnapshotNow()}
                            className="px-3 py-2 text-xs bg-aeros-dark text-aeros-blue border border-aeros-blue/40 hover:border-aeros-blue cursor-pointer disabled:opacity-50"
                        >
                            {busyAction === 'snapshot' ? 'RUNNING...' : 'REFRESH_SNAPSHOT'}
                        </button>
                    )}
                </div>
            </div>

            {/* Uptime Bar + Outage History */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 border border-aeros-gray bg-aeros-gray/15 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-aeros-blue">RECENT_CHECKS ({samples.length})</span>
                        <span className="text-gray-400">
                            {uptimePct ? `Uptime ${uptimePct}%` : 'No samples yet'}
                            {avgLatency !== null ? ` | Avg ${avgLatency}ms` : ''}
                        </span>
                    </div>
                    {samples.length > 0 ? (
                        <div className="flex items-end gap-0.5 h-16 pt-2">
                            {samples.slice(-60).map((s, idx) => {
                                const heightPct = Math.min(100, Math.max(20, Math.round((s.latencyMs / 1000) * 100)));
                                return (
                                    <div
                                        key={`${s.ts}-${idx}`}
                                        title={`${new Date(s.ts).toLocaleTimeString()} | ${s.up ? 'UP' : 'DOWN'} | ${s.latencyMs}ms`}
                                        style={{ height: `${heightPct}%` }}
                                        className={`flex-1 min-w-[3px] ${s.up ? 'bg-emerald-500/80' : 'bg-red-500'}`}
                                    />
                                );
                            })}
                        </div>
                    ) : (
                        <p className="text-xs text-gray-500 py-4">
                            Waiting for catalog-monitor timer samples in history.json.
                        </p>
                    )}
                </div>

                <div className="p-4 border border-aeros-gray bg-aeros-gray/15 space-y-3">
                    <div className="text-xs font-bold text-aeros-blue">OUTAGE_HISTORY</div>
                    {(backup?.incidents ?? []).length === 0 ? (
                        <p className="text-xs text-gray-500 py-4">No outages recorded.</p>
                    ) : (
                        <div className="space-y-2 max-h-40 overflow-y-auto text-xs">
                            {(backup?.incidents ?? []).map((inc, idx) => (
                                <div
                                    key={`${inc.startedAt}-${idx}`}
                                    className="flex items-center justify-between border-b border-aeros-gray/60 pb-1.5"
                                >
                                    <span className="text-gray-300">{formatTime(inc.startedAt)}</span>
                                    <span className={inc.endedAt ? 'text-amber-300' : 'text-red-400 font-bold'}>
                                        {inc.endedAt ? formatAge(inc.durationSec) : 'ONGOING'}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
