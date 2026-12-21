import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
    readMonitorDirectory,
    validateMonitorBackupDir,
    validateMonitorHealthUrl,
    writeBackupOverride,
} from '../src/system/appMonitor';

describe('appMonitor security and backup state', () => {
    it('allows only loopback http health URLs and blocks SSRF targets', () => {
        assert.equal(validateMonitorHealthUrl('http://127.0.0.1:4000/health/details'), 'http://127.0.0.1:4000/health/details');
        assert.equal(validateMonitorHealthUrl('http://localhost:4000/health'), 'http://localhost:4000/health');
        assert.throws(() => validateMonitorHealthUrl('http://169.254.169.254/latest/meta-data/'), /localhost|127\.0\.0\.1/);
        assert.throws(() => validateMonitorHealthUrl('https://127.0.0.1:4000/health'), /http:\/\//);
        assert.throws(() => validateMonitorHealthUrl('http://example.com/health'), /localhost|127\.0\.0\.1/);
    });

    it('restricts backupDir to safe Linux state directories without traversal', () => {
        assert.equal(validateMonitorBackupDir('/var/lib/pelle-catalog'), '/var/lib/pelle-catalog');
        assert.equal(validateMonitorBackupDir('/opt/pellemarket-backend/backup/'), '/opt/pellemarket-backend/backup');
        assert.throws(() => validateMonitorBackupDir('/etc/shadow'), /\/var\/lib/);
        assert.throws(() => validateMonitorBackupDir('/var/lib/../etc'), /traversal/);
    });

    it('reads state, catalog, history, and writes atomic override.json', async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aeros-monitor-'));
        try {
            const now = Date.now();
            await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify({ down: false, checked: now, latencyMs: 42 }));
            await fs.writeFile(path.join(dir, 'catalog.json'), JSON.stringify({ created: now - 30_000, pages: {} }));
            await fs.writeFile(
                path.join(dir, 'history.json'),
                JSON.stringify({
                    samples: [{ ts: now, up: true, latencyMs: 42 }],
                    incidents: [{ startedAt: now - 600_000, endedAt: now - 540_000, durationSec: 60 }],
                })
            );

            // On Linux tmpdir starts with /tmp/; on Windows test readMonitorDirectory directly.
            const before = await readMonitorDirectory(dir, now);
            assert.equal(before.autoDegraded, false);
            assert.equal(before.manualOverride, false);
            assert.equal(before.backupAvailable, true);
            assert.equal(before.backupAgeSeconds, 30);
            assert.equal(before.samples.length, 1);
            assert.equal(before.incidents.length, 1);

            if (dir.startsWith('/tmp/')) {
                await writeBackupOverride(dir, true, 'Manual drill', now);
                const after = await readMonitorDirectory(dir, now);
                assert.equal(after.manualOverride, true);
                assert.equal(after.manualReason, 'Manual drill');
            }
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    });
});
