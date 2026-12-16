import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Download,
  HardDrive,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { ApiError, backupApi, LocalBackupConfig, LocalBackupRecord, LocalBackupStatus } from '../lib/api';

const formatBytes = (value?: number) => {
  if (!value) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const formatDate = (value: string) => new Date(value).toLocaleString();

export const EncryptedBackupPanel: React.FC = () => {
  const [status, setStatus] = useState<LocalBackupStatus | null>(null);
  const [config, setConfig] = useState<Pick<LocalBackupConfig, 'enabled' | 'frequency' | 'timeZone' | 'retainCount'>>({
    enabled: true,
    frequency: 'daily',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    retainCount: 30,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<LocalBackupRecord | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadConfirm, setUploadConfirm] = useState('');
  const [restoringUpload, setRestoringUpload] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasLegacySnapshots, setHasLegacySnapshots] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const current = await backupApi.localStatus();
      setStatus(current);
      setConfig({
        enabled: current.config.enabled,
        frequency: current.config.frequency,
        timeZone: current.config.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        retainCount: current.config.retainCount,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.describe() : 'Could not load encrypted backup settings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    try {
      setHasLegacySnapshots(Boolean(window.localStorage.getItem('pcp_backup_snapshots_v1')));
    } catch {
      notify(false, 'Could not inspect legacy browser backup storage.');
    }
  }, []);

  const notify = (ok: boolean, message: string) => {
    setNotice({ ok, message });
    window.setTimeout(() => setNotice(null), 6000);
  };

  const saveConfig = async () => {
    setSaving(true);
    try {
      const saved = await backupApi.saveLocalConfig(config);
      setStatus(saved);
      notify(true, 'Encrypted backup schedule saved.');
    } catch (err) {
      notify(false, err instanceof ApiError ? err.describe() : 'Could not save backup settings.');
    } finally {
      setSaving(false);
    }
  };

  const createBackup = async () => {
    setCreating(true);
    try {
      await backupApi.triggerLocal();
      notify(true, 'Full encrypted database backup completed and verified.');
      await load();
    } catch (err) {
      notify(false, err instanceof ApiError ? err.describe() : 'Encrypted backup failed.');
    } finally {
      setCreating(false);
    }
  };

  const downloadBackup = async (record: LocalBackupRecord) => {
    setDownloadingId(record.id);
    try {
      const { blob, filename } = await backupApi.downloadStoredLocal(record.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(false, err instanceof ApiError ? err.describe() : 'Could not download encrypted backup.');
    } finally {
      setDownloadingId(null);
    }
  };

  const restoreBackup = async () => {
    if (!restoreTarget || confirmText.trim().toUpperCase() !== 'RESTORE') return;
    setRestoringId(restoreTarget.id);
    try {
      await backupApi.restoreStoredLocal(restoreTarget.id);
      notify(true, 'Database restored. The app will reload to use the restored data.');
      window.setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
      notify(false, err instanceof ApiError ? err.describe() : 'Could not restore this backup.');
    } finally {
      setRestoringId(null);
    }
  };

  const restoreUploadedBackup = async () => {
    if (!uploadFile || uploadConfirm.trim().toUpperCase() !== 'RESTORE') return;
    setRestoringUpload(true);
    try {
      await backupApi.restoreLocalUpload(uploadFile);
      notify(true, 'Database restored. The app will reload to use the restored data.');
      window.setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
      notify(false, err instanceof ApiError ? err.describe() : 'Could not restore the uploaded backup.');
    } finally {
      setRestoringUpload(false);
    }
  };

  const clearLegacySnapshots = () => {
    if (!window.confirm('After confirming you have a new encrypted backup, permanently delete the old unencrypted browser-only snapshots from this device?')) return;
    try {
      window.localStorage.removeItem('pcp_backup_snapshots_v1');
      setHasLegacySnapshots(false);
      notify(true, 'Old unencrypted browser snapshots were deleted from this device.');
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Could not delete old browser snapshots.');
    }
  };

  return (
    <section className="space-y-5 rounded-3xl border border-border bg-surface p-5 shadow-xl">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-primary/30 bg-primary/15 text-primary">
            <LockKeyhole className="h-5 w-5" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-text">Encrypted Full Database Backups</h4>
            <p className="text-xs text-text-muted">Inventory, bills, staff accounts, patient IDs, and all other database records.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          aria-label="Refresh backup status"
          className="rounded-xl border border-border bg-bg p-2 text-text-muted transition hover:bg-surface-elevated disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </header>

      {notice && (
        <div className={`flex items-center gap-2 rounded-xl border p-3 text-xs font-semibold ${
          notice.ok
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
        }`}>
          {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          {notice.message}
        </div>
      )}

      {error && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">{error}</p>}

      {hasLegacySnapshots && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="text-xs text-amber-800 dark:text-amber-200">
            This browser still contains legacy unencrypted snapshots. They are not used by the encrypted backup system.
          </p>
          <button
            type="button"
            onClick={clearLegacySnapshots}
            className="rounded-lg border border-amber-600/30 px-3 py-2 text-xs font-bold text-amber-800 transition hover:bg-amber-500/20 dark:text-amber-200"
          >
            Delete old browser snapshots
          </button>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]">
        <div className="space-y-4 rounded-2xl border border-border bg-bg p-4">
          <div>
            <h5 className="flex items-center gap-2 text-xs font-bold text-text">
              <Clock3 className="h-4 w-4 text-primary" /> Automatic schedule
            </h5>
            <p className="mt-1 text-[11px] text-text-muted">
              The first successful login in each new period creates one backup. Failed attempts can retry; duplicate period backups are blocked.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-text">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={event => setConfig(previous => ({ ...previous, enabled: event.target.checked }))}
              className="h-4 w-4 accent-primary"
            />
            Enable automatic backups
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[11px] font-semibold text-text-muted">
              Frequency
              <select
                value={config.frequency}
                onChange={event => setConfig(previous => ({ ...previous, frequency: event.target.value as LocalBackupConfig['frequency'] }))}
                className="mt-1 w-full rounded-lg border border-border bg-surface p-2 text-xs text-text outline-none focus:border-primary"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </label>
            <label className="text-[11px] font-semibold text-text-muted">
              IANA time zone
              <input
                value={config.timeZone}
                onChange={event => setConfig(previous => ({ ...previous, timeZone: event.target.value }))}
                placeholder="Asia/Kolkata"
                className="mt-1 w-full rounded-lg border border-border bg-surface p-2 text-xs text-text outline-none focus:border-primary"
              />
            </label>
            <label className="text-[11px] font-semibold text-text-muted">
              Keep last N backups
              <input
                type="number"
                min="1"
                max="365"
                value={config.retainCount}
                onChange={event => setConfig(previous => ({ ...previous, retainCount: Number(event.target.value) || 1 }))}
                className="mt-1 w-full rounded-lg border border-border bg-surface p-2 text-xs text-text outline-none focus:border-primary"
              />
            </label>
          </div>
          <div className="rounded-xl border border-border bg-surface p-3">
            <p className="flex items-center gap-2 text-[11px] font-bold text-text">
              <HardDrive className="h-4 w-4 text-primary" /> Server storage location
            </p>
            <code className="mt-1 block break-all text-[11px] text-text-muted">
              {status?.config.storageDirectory || (loading ? 'Loading…' : 'Not available')}
            </code>
            <p className="mt-1 text-[10px] text-text-muted">
              This persistent server folder is mounted by the deployment. Download a file to keep an off-device copy.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void saveConfig()}
              disabled={saving || loading}
              className="inline-flex items-center gap-2 rounded-xl bg-surface-elevated px-3 py-2 text-xs font-bold text-text transition hover:brightness-105 disabled:opacity-50"
            >
              <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save schedule'}
            </button>
            <button
              type="button"
              onClick={() => void createBackup()}
              disabled={creating || loading}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground transition hover:brightness-105 disabled:opacity-50"
            >
              <LockKeyhole className={`h-4 w-4 ${creating ? 'animate-pulse' : ''}`} />
              {creating ? 'Creating and verifying…' : 'Backup everything now'}
            </button>
          </div>
          <p className="text-[10px] text-text-muted">
            Archives are AES-256-GCM encrypted before storage. Keep the server’s BACKUP_ENCRYPTION_KEY, or JWT_SECRET when no backup key is configured, safe and unchanged to restore them on another installation.
          </p>
        </div>

        <div className="space-y-3 rounded-2xl border border-border bg-bg p-4">
          <h5 className="flex items-center gap-2 text-xs font-bold text-text">
            <Upload className="h-4 w-4 text-primary" /> Restore an encrypted backup file
          </h5>
          <p className="text-[11px] text-text-muted">
            Choose a downloaded <code>.krxbackup</code> file. Restore replaces the live database; it does not append or duplicate records.
          </p>
          <input
            type="file"
            accept=".krxbackup,application/vnd.kinetirx.encrypted-backup"
            onChange={event => setUploadFile(event.target.files?.[0] || null)}
            className="w-full text-xs text-text-muted file:mr-2 file:rounded-lg file:border-0 file:bg-surface-elevated file:px-3 file:py-2 file:text-xs file:font-semibold file:text-text"
          />
          <label className="block text-[11px] text-text-muted">
            Type <span className="font-mono font-bold text-rose-600">RESTORE</span> to replace all current data
            <input
              value={uploadConfirm}
              onChange={event => setUploadConfirm(event.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-surface p-2 font-mono text-xs text-text outline-none focus:border-rose-500"
              placeholder="RESTORE"
            />
          </label>
          <button
            type="button"
            onClick={() => void restoreUploadedBackup()}
            disabled={!uploadFile || uploadConfirm.trim().toUpperCase() !== 'RESTORE' || restoringUpload}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-500 disabled:opacity-50"
          >
            <ShieldAlert className="h-4 w-4" /> {restoringUpload ? 'Restoring…' : 'Restore selected file'}
          </button>
        </div>
      </div>

      {restoreTarget && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/5 p-4">
          <div className="flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Restoring <b>{restoreTarget.fileName}</b> replaces the entire live database, including staff accounts and patient records. The current database will not be merged.
            </p>
          </div>
          <label className="mt-3 block text-[11px] text-text-muted">
            Type <span className="font-mono font-bold text-rose-600">RESTORE</span> to continue
            <input
              value={confirmText}
              onChange={event => setConfirmText(event.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-bg p-2 font-mono text-xs text-text outline-none focus:border-rose-500 sm:max-w-sm"
              placeholder="RESTORE"
            />
          </label>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => void restoreBackup()}
              disabled={confirmText.trim().toUpperCase() !== 'RESTORE' || restoringId !== null}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" /> {restoringId ? 'Restoring…' : 'Confirm full restore'}
            </button>
            <button
              type="button"
              onClick={() => { setRestoreTarget(null); setConfirmText(''); }}
              className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-text-muted"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h5 className="text-xs font-bold text-text">Stored encrypted backups</h5>
        {!status?.backups.length ? (
          <p className="rounded-xl border border-border bg-bg p-4 text-xs text-text-muted">No encrypted backups have been created yet.</p>
        ) : (
          <div className="max-h-[28rem] space-y-2 overflow-y-auto">
            {status.backups.map(record => (
              <div key={record.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-bg p-3">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-text">{record.fileName}</p>
                  <p className="text-[10px] text-text-muted">
                    {formatDate(record.completedAt || record.startedAt)} · {record.source}{record.frequency ? ` / ${record.frequency}` : ''} · {formatBytes(record.sizeBytes)}
                  </p>
                  {record.status === 'failed' && record.error && <p className="mt-1 text-[10px] text-rose-600">{record.error}</p>}
                </div>
                <div className="flex gap-2">
                  {record.status === 'verified' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void downloadBackup(record)}
                        disabled={downloadingId === record.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-text transition hover:bg-surface-elevated disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" /> {downloadingId === record.id ? 'Preparing…' : 'Download'}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setRestoreTarget(record); setConfirmText(''); }}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-600/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-600/20 dark:text-rose-300"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Restore
                      </button>
                    </>
                  )}
                  {record.status !== 'verified' && <span className="text-[10px] font-semibold uppercase text-text-muted">{record.status}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
