import React, { useState, useEffect } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CloudUpload,
  Database,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Unlock,
  UserCheck,
} from 'lucide-react';
import {
  CurrentUser,
  Distributor,
  DailyRegisterState,
  Employee,
  ExpenseRecord,
  InvoiceConfig,
  MarketingCampaign,
  Medicine,
  NeededMedOrder,
  OPDVisit,
  OrganizationOnboardingData,
  PatientRecord,
  SalesRecord,
  WorksheetTask,
} from '../../types';
import { ApiError, authApi, securityApi } from '../../lib/api';
import { S3BackupPanel } from '../S3BackupPanel';
import { EncryptedBackupPanel } from '../EncryptedBackupPanel';

interface SystemResetTabProps {
  currentUser?: CurrentUser;
  /** @deprecated no longer used for verification (kept for prop-shape
   * stability) — password checks now go through a real POST /api/auth/login
   * call against currentUser's own credentials, since the backend never
   * exposes a plaintext admin password to the client. */
  adminPass: string;
  invoiceConfig: InvoiceConfig;
  medicines: Medicine[];
  salesHistory: SalesRecord[];
  dailyRegister: DailyRegisterState;
  expenses: ExpenseRecord[];
  patients: PatientRecord[];
  neededMeds: NeededMedOrder[];
  opdVisits: OPDVisit[];
  marketingCampaigns: MarketingCampaign[];
  worksheetTasks: WorksheetTask[];
  employees: Employee[];
  distributors: Distributor[];
  onExecuteFactoryReset: (
    onboardingData: OrganizationOnboardingData,
    newAdminPass: string
  ) => Promise<void>;
  onNavigateToSettings?: () => void;
}

export const SystemResetTab: React.FC<SystemResetTabProps> = ({
  currentUser,
  adminPass,
  invoiceConfig,
  medicines,
  salesHistory,
  dailyRegister,
  expenses,
  patients,
  neededMeds,
  opdVisits,
  marketingCampaigns,
  worksheetTasks,
  employees,
  distributors,
  onExecuteFactoryReset,
  onNavigateToSettings,
}) => {
  // Password Verification State
  const [enteredPass, setEnteredPass] = useState('');
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);

  // Master Security PIN — a second factor required (on top of the admin
  // password above) before the reset controls unlock. Verified server-side
  // via POST /api/security/master-pin/verify; this component never holds or
  // compares the real PIN itself.
  const [masterPinStatus, setMasterPinStatus] = useState<{ isSet: boolean; lockedUntil?: string } | null>(null);
  const [masterPinInput, setMasterPinInput] = useState('');
  const [masterPinVerified, setMasterPinVerified] = useState(false);
  const [masterPinError, setMasterPinError] = useState<string | null>(null);
  const [verifyingMasterPin, setVerifyingMasterPin] = useState(false);
  const [newMasterPin, setNewMasterPin] = useState('');
  const [newMasterPinConfirm, setNewMasterPinConfirm] = useState('');
  const [settingMasterPin, setSettingMasterPin] = useState(false);

  useEffect(() => {
    if (!isUnlocked) return;
    let cancelled = false;
    securityApi
      .status()
      .then(s => {
        if (!cancelled) setMasterPinStatus(s);
      })
      .catch(() => {
        if (!cancelled) setMasterPinStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isUnlocked]);

  const handleVerifyMasterPin = async () => {
    setVerifyingMasterPin(true);
    setMasterPinError(null);
    try {
      const { valid } = await securityApi.verify(masterPinInput);
      if (valid) {
        setMasterPinVerified(true);
      } else {
        setMasterPinError('Incorrect Master PIN.');
      }
    } catch (err) {
      setMasterPinError(
        err instanceof ApiError ? err.describe() : 'Could not verify the Master PIN with the server.'
      );
    } finally {
      setVerifyingMasterPin(false);
    }
  };

  const handleSetMasterPin = async () => {
    setMasterPinError(null);
    if (!/^[0-9]{4,8}$/.test(newMasterPin)) {
      setMasterPinError('PIN must be 4 to 8 digits.');
      return;
    }
    if (newMasterPin !== newMasterPinConfirm) {
      setMasterPinError('PIN and confirmation do not match.');
      return;
    }
    setSettingMasterPin(true);
    try {
      const status = await securityApi.set(newMasterPin);
      setMasterPinStatus(status);
      setNewMasterPin('');
      setNewMasterPinConfirm('');
      setStatusMessage({ type: 'success', text: 'Master Security PIN configured.' });
      setTimeout(() => setStatusMessage(null), 3500);
    } catch (err) {
      setMasterPinError(err instanceof ApiError ? err.describe() : 'Could not save the Master PIN.');
    } finally {
      setSettingMasterPin(false);
    }
  };

  const [activeSubTab, setActiveSubTab] = useState<'reset_wizard' | 'encrypted_backups' | 's3_backup'>('reset_wizard');

  // New Organization Onboarding Form State
  const [onboardingForm, setOnboardingForm] = useState<OrganizationOnboardingData>({
    storeName: invoiceConfig.storeName || invoiceConfig.name || '',
    subtitle: invoiceConfig.subtitle || '',
    phone: invoiceConfig.phone || '',
    address: invoiceConfig.addr || '',
    gstin: invoiceConfig.gstin || invoiceConfig.gst || '',
    dlNo: invoiceConfig.dl || '',
    currency: invoiceConfig.currency || 'INR',
    openingCash: 0,
    adminPassword: '',
    directorName: invoiceConfig.director || '',
    pharmacistName: invoiceConfig.pharmacist || '',
    welcomeNotes: 'Welcome to our pharmacy & healthcare centre.',
  });

  const [confirmResetText, setConfirmResetText] = useState('');
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [verifyingPass, setVerifyingPass] = useState(false);

  // Check admin authorization by actually re-authenticating against the
  // server with the currently signed-in employee's id and the entered
  // password — the client never holds a plaintext password to compare
  // against locally.
  const verifyPassword = async () => {
    if (!currentUser) {
      setPassError('No signed-in user context available.');
      return;
    }
    setVerifyingPass(true);
    setPassError(null);
    try {
      await authApi.login(currentUser.id, enteredPass);
      setIsUnlocked(true);
      setStatusMessage({ type: 'success', text: 'Admin authorization verified successfully.' });
      setTimeout(() => setStatusMessage(null), 3500);
    } catch (err) {
      setIsUnlocked(false);
      setPassError(
        err instanceof ApiError && err.status === 401
          ? 'Incorrect password. Please enter your current administrator password.'
          : 'Could not verify password with the server. Check your connection and try again.'
      );
    } finally {
      setVerifyingPass(false);
    }
  };

  // Handle Reset Execution
  const handleExecuteReset = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!isUnlocked) {
      setPassError('Please unlock with Admin Password before executing reset.');
      return;
    }

    if (masterPinStatus?.isSet && !masterPinVerified) {
      setMasterPinError('Please verify the Master Security PIN before executing reset.');
      return;
    }

    if (confirmResetText.trim().toUpperCase() !== 'RESET') {
      setStatusMessage({
        type: 'error',
        text: 'Please type "RESET" in the confirmation box to confirm factory reset.',
      });
      return;
    }

    if (!onboardingForm.storeName.trim()) {
      setStatusMessage({
        type: 'error',
        text: 'Please specify the New Organization / Pharmacy Name.',
      });
      return;
    }

    const finalNewAdminPass = onboardingForm.adminPassword?.trim() || adminPass;
    setStatusMessage(null);
    try {
      await onExecuteFactoryReset(onboardingForm, finalNewAdminPass);
      setConfirmResetText('');
      setStatusMessage({
        type: 'success',
        text: 'Factory reset complete. The encrypted full-database backup was saved first.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof ApiError ? err.describe() : 'Factory reset failed. The encrypted pre-reset backup may not have completed.',
      });
    }
  };

  return (
    <div className="w-full space-y-6 text-text pb-12">
      {onNavigateToSettings && (
        <button
          type="button"
          onClick={onNavigateToSettings}
          className="text-xs text-text-muted hover:text-text font-semibold flex items-center gap-1 transition cursor-pointer"
        >
          <span>← Back to Invoice & Shop Settings</span>
        </button>
      )}
      {/* 1. TOP HEADER BANNER */}
      <div className="p-6 rounded-3xl bg-danger/8 backdrop-blur-2xl border border-danger/30 shadow-2xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <div className="w-8 h-8 rounded-xl bg-danger/20 border border-danger/40 flex items-center justify-center text-danger">
              <RotateCcw className="w-4 h-4" />
            </div>
            <h3 className="text-xl font-bold text-text tracking-tight">
              System Factory Reset & Encrypted Backup Hub
            </h3>
            <span className="bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs px-2.5 py-0.5 rounded-full font-bold border border-rose-500/30">
              Admin Only
            </span>
          </div>
          <p className="text-xs text-text-muted max-w-2xl leading-relaxed">
            Reset the software for new organization handover, clear demo records, configure initial store parameters, and manage encrypted full-database backups.
          </p>
        </div>

        {/* Security Lock Badge */}
        <div className="flex items-center gap-3">
          {isUnlocked ? (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold shadow-lg">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Admin Authorized</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-rose-500/20 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-bold shadow-lg animate-pulse">
              <Lock className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              <span>Admin Locked</span>
            </div>
          )}
        </div>
      </div>

      {/* STATUS ALERT TOAST */}
      {statusMessage && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between text-xs font-semibold backdrop-blur-xl transition-all shadow-xl ${
            statusMessage.type === 'success'
              ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-500/20 border-rose-500/40 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button
            onClick={() => setStatusMessage(null)}
            className="text-text-muted hover:text-text text-xs ml-4"
          >
            ✕
          </button>
        </div>
      )}

      {/* 2. ADMIN PASSWORD AUTHENTICATION GATEWAY */}
      {!isUnlocked && (
        <div className="p-6 rounded-3xl bg-surface/5 backdrop-blur-2xl border border-rose-500/30 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-text">Administrator Security Verification</h4>
              <p className="text-xs text-text-muted">
                System reset and backup restoration are restricted. Please enter the current Administrator Password to unlock controls.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
            <div className="relative flex-1">
              <input
                type={showPassword ? 'text' : 'password'}
                id="input-admin-pass-unlock"
                value={enteredPass}
                onChange={e => {
                  setEnteredPass(e.target.value);
                  setPassError(null);
                }}
                onKeyDown={e => e.key === 'Enter' && verifyPassword()}
                placeholder="Enter Administrator Password"
                className="w-full pl-4 pr-10 py-2.5 bg-bg/80 border border-border rounded-2xl text-text text-xs outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-500/20 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-text"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button
              id="btn-unlock-admin-reset"
              onClick={verifyPassword}
              className="btn-danger px-6 py-2.5 rounded-2xl text-xs"
            >
              <Unlock className="w-4 h-4" />
              <span>Verify & Unlock</span>
            </button>
          </div>

          {passError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium flex items-center gap-1.5 mt-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{passError}</span>
            </p>
          )}
        </div>
      )}

      {/* 2b. MASTER SECURITY PIN — second factor, gates the reset controls
          below in addition to the admin password above. */}
      {isUnlocked && masterPinStatus && (
        <div className="p-6 rounded-3xl bg-surface/5 backdrop-blur-2xl border border-amber-500/30 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-text">Master Security PIN</h4>
              <p className="text-xs text-text-muted">
                {masterPinStatus.isSet
                  ? 'A second, shared 4–8 digit PIN required to authorize destructive admin actions like Factory Reset — separate from your login password, so it can be shared with a trusted senior staff member without handing out admin credentials.'
                  : 'No Master PIN is configured yet. Set one below — it will then be required (alongside your admin password) to execute a Factory Reset.'}
              </p>
            </div>
          </div>

          {masterPinStatus.isSet ? (
            masterPinVerified ? (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>Master PIN verified — reset controls unlocked.</span>
              </p>
            ) : (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <input
                  type="password"
                  inputMode="numeric"
                  id="input-master-pin-verify"
                  value={masterPinInput}
                  onChange={e => {
                    setMasterPinInput(e.target.value);
                    setMasterPinError(null);
                  }}
                  onKeyDown={e => e.key === 'Enter' && handleVerifyMasterPin()}
                  placeholder="Enter Master PIN"
                  className="flex-1 p-2.5 bg-bg/80 border border-border rounded-2xl text-text text-xs outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-500/20 font-mono"
                />
                <button
                  type="button"
                  id="btn-verify-master-pin"
                  onClick={handleVerifyMasterPin}
                  disabled={verifyingMasterPin || !masterPinInput}
                  className="px-6 py-2.5 rounded-2xl text-xs font-bold bg-amber-600 hover:brightness-105 text-text disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
                >
                  <Unlock className="w-4 h-4" />
                  <span>{verifyingMasterPin ? 'Verifying...' : 'Verify PIN'}</span>
                </button>
              </div>
            )
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="font-medium text-text-muted block mb-1 text-xs">New Master PIN (4–8 digits)</label>
                <input
                  type="password"
                  inputMode="numeric"
                  id="input-new-master-pin"
                  value={newMasterPin}
                  onChange={e => setNewMasterPin(e.target.value)}
                  className="w-full p-2.5 bg-bg/80 border border-border rounded-2xl text-text text-xs outline-none focus:border-amber-400 font-mono"
                />
              </div>
              <div>
                <label className="font-medium text-text-muted block mb-1 text-xs">Confirm PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  id="input-new-master-pin-confirm"
                  value={newMasterPinConfirm}
                  onChange={e => setNewMasterPinConfirm(e.target.value)}
                  className="w-full p-2.5 bg-bg/80 border border-border rounded-2xl text-text text-xs outline-none focus:border-amber-400 font-mono"
                />
              </div>
              <button
                type="button"
                id="btn-set-master-pin"
                onClick={handleSetMasterPin}
                disabled={settingMasterPin || !newMasterPin || !newMasterPinConfirm}
                className="px-6 py-2.5 rounded-2xl text-xs font-bold bg-amber-600 hover:brightness-105 text-text disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{settingMasterPin ? 'Saving...' : 'Set Master PIN'}</span>
              </button>
            </div>
          )}

          {masterPinError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{masterPinError}</span>
            </p>
          )}
        </div>
      )}

      {/* 3. NAVIGATION SUB-TABS */}
      <div className="flex items-center gap-2 border-b border-border pb-3 flex-wrap">
        <button
          id="subtab-reset-wizard"
          onClick={() => setActiveSubTab('reset_wizard')}
          className={`px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeSubTab === 'reset_wizard'
              ? 'bg-rose-600 text-text shadow-lg border border-rose-400/30'
              : 'bg-surface/5 text-text-muted hover:text-text hover:bg-surface/10 border border-border'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Factory Reset & New Organization Setup</span>
        </button>

        <button
          id="subtab-encrypted-backups"
          onClick={() => setActiveSubTab('encrypted_backups')}
          className={`px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeSubTab === 'encrypted_backups'
              ? 'bg-primary text-primary-foreground shadow-lg shadow-primary/30 border border-primary/40'
              : 'bg-surface/5 text-text-muted hover:text-text hover:bg-surface/10 border border-border'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Encrypted Full Backups</span>
        </button>

        <button
          id="subtab-s3-backup"
          onClick={() => setActiveSubTab('s3_backup')}
          className={`px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeSubTab === 's3_backup'
              ? 'bg-emerald-600 text-text shadow-lg border border-emerald-400/30'
              : 'bg-surface/5 text-text-muted hover:text-text hover:bg-surface/10 border border-border'
          }`}
        >
          <CloudUpload className="w-3.5 h-3.5" />
          <span>Optional S3 Offsite Backup</span>
        </button>
      </div>

      {activeSubTab === 'encrypted_backups' && <EncryptedBackupPanel />}

      {/* Optional S3-compatible offsite backup */}
      {activeSubTab === 's3_backup' && <S3BackupPanel />}

      {/* 4A. SUBTAB 1: FACTORY RESET WIZARD */}
      {activeSubTab === 'reset_wizard' && (
        <div className="space-y-6">
          {/* Current System Overview Card */}
          <div className="p-5 rounded-3xl bg-surface/5 backdrop-blur-xl border border-border shadow-xl">
            <h4 className="text-xs font-bold uppercase tracking-wider text-text-muted mb-3 flex items-center gap-2">
              <Database className="w-4 h-4 text-primary" />
              <span>Current System Data Summary (Encrypted full backup is required before wipe)</span>
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 text-center">
              <div className="p-3 rounded-2xl bg-surface/5 border border-border">
                <p className="text-[10px] text-text-muted">Medicine SKUs</p>
                <p className="text-base font-bold text-text font-mono mt-0.5">{medicines.length}</p>
              </div>
              <div className="p-3 rounded-2xl bg-surface/5 border border-border">
                <p className="text-[10px] text-text-muted">Sales Invoices</p>
                <p className="text-base font-bold text-emerald-600 dark:text-emerald-400 font-mono mt-0.5">{salesHistory.length}</p>
              </div>
              <div className="p-3 rounded-2xl bg-surface/5 border border-border">
                <p className="text-[10px] text-text-muted">Patients</p>
                <p className="text-base font-bold text-teal-600 dark:text-teal-400 font-mono mt-0.5">{patients.length}</p>
              </div>
              <div className="p-3 rounded-2xl bg-surface/5 border border-border">
                <p className="text-[10px] text-text-muted">OPD Records</p>
                <p className="text-base font-bold text-cyan-600 dark:text-cyan-400 font-mono mt-0.5">{opdVisits.length}</p>
              </div>
              <div className="p-3 rounded-2xl bg-surface/5 border border-border">
                <p className="text-[10px] text-text-muted">Expenses</p>
                <p className="text-base font-bold text-orange-600 dark:text-orange-400 font-mono mt-0.5">{expenses.length}</p>
              </div>
              <div className="p-3 rounded-2xl bg-surface/5 border border-border">
                <p className="text-[10px] text-text-muted">Staff Accounts</p>
                <p className="text-base font-bold text-purple-600 dark:text-purple-400 font-mono mt-0.5">{employees.length}</p>
              </div>
            </div>
          </div>

          {/* New Organization Onboarding Form */}
          <form onSubmit={handleExecuteReset} className="space-y-6">
            <div className="p-6 rounded-3xl bg-surface/5 backdrop-blur-2xl border border-border shadow-2xl space-y-5">
              <div className="flex items-center justify-between border-b border-border pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-primary/20 border border-primary/30 flex items-center justify-center text-primary">
                    <Store className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-text">
                      New Organization & Clean Setup Details
                    </h4>
                    <p className="text-xs text-text-muted">
                      Enter the new company, clinic, or pharmacy details to start completely clean after reset.
                    </p>
                  </div>
                </div>
                <span className="text-xs bg-primary/20 text-primary px-3 py-1 rounded-xl border border-primary/30 font-semibold hidden sm:inline">
                  Step 1: Fill New Details
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="font-semibold text-text-muted block mb-1.5">
                    Organization / Pharmacy Name <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    id="new-org-name"
                    value={onboardingForm.storeName}
                    onChange={e => setOnboardingForm({ ...onboardingForm, storeName: e.target.value })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary font-medium"
                    placeholder="e.g. M.R.S. Medical & Diagnostic Centre"
                    required
                  />
                </div>

                <div>
                  <label className="font-semibold text-text-muted block mb-1.5">
                    Tagline / Subtitle / Specialization
                  </label>
                  <input
                    type="text"
                    id="new-org-subtitle"
                    value={onboardingForm.subtitle}
                    onChange={e => setOnboardingForm({ ...onboardingForm, subtitle: e.target.value })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary"
                    placeholder="e.g. Complete Healthcare & Medicine Store"
                  />
                </div>

                <div>
                  <label className="font-semibold text-text-muted block mb-1.5">
                    Primary Phone / WhatsApp Number <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    id="new-org-phone"
                    value={onboardingForm.phone}
                    onChange={e => setOnboardingForm({ ...onboardingForm, phone: e.target.value })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary font-mono"
                    placeholder="e.g. 9876543210"
                    required
                  />
                </div>

                <div>
                  <label className="font-semibold text-text-muted block mb-1.5">
                    Drug License Number (D.L. No.)
                  </label>
                  <input
                    type="text"
                    id="new-org-dl"
                    value={onboardingForm.dlNo}
                    onChange={e => setOnboardingForm({ ...onboardingForm, dlNo: e.target.value })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary font-mono"
                    placeholder="e.g. DL-2026-WB-8899"
                  />
                </div>

                <div>
                  <label className="font-semibold text-text-muted block mb-1.5">
                    GSTIN Number
                  </label>
                  <input
                    type="text"
                    id="new-org-gstin"
                    value={onboardingForm.gstin}
                    onChange={e => setOnboardingForm({ ...onboardingForm, gstin: e.target.value })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary font-mono"
                    placeholder="e.g. 19ABCDE1234F1Z5"
                  />
                </div>

                <div>
                  <label className="font-semibold text-text-muted block mb-1.5">
                    Opening Cash in Drawer (₹)
                  </label>
                  <input
                    type="number"
                    id="new-org-cash"
                    value={onboardingForm.openingCash}
                    onChange={e => setOnboardingForm({ ...onboardingForm, openingCash: parseFloat(e.target.value) || 0 })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary font-mono"
                    placeholder="0"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="font-semibold text-text-muted block mb-1.5">
                    Complete Shop / Facility Address <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    id="new-org-address"
                    value={onboardingForm.address}
                    onChange={e => setOnboardingForm({ ...onboardingForm, address: e.target.value })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary"
                    placeholder="e.g. 12/B Medical Square, Station Road, District Center"
                    required
                  />
                </div>

                <div>
                  <label className="font-semibold text-text-muted block mb-1.5">
                    Director / Doctor In-Charge Name
                  </label>
                  <input
                    type="text"
                    id="new-org-director"
                    value={onboardingForm.directorName}
                    onChange={e => setOnboardingForm({ ...onboardingForm, directorName: e.target.value })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary"
                    placeholder="e.g. Dr. A. K. Sharma"
                  />
                </div>

                <div>
                  <label className="font-semibold text-text-muted block mb-1.5">
                    Admin Master Password (Optional: Leave blank to retain current)
                  </label>
                  <input
                    type="password"
                    id="new-org-newpass"
                    value={onboardingForm.adminPassword || ''}
                    onChange={e => setOnboardingForm({ ...onboardingForm, adminPassword: e.target.value })}
                    className="w-full p-2.5 bg-bg/80 border border-border rounded-xl text-text outline-none focus:border-primary font-mono"
                    placeholder="Enter new admin password or leave empty"
                  />
                </div>
              </div>
            </div>

            {/* Confirmation & Reset Action Box */}
            <div className="p-6 rounded-3xl bg-rose-950/40 backdrop-blur-2xl border border-rose-500/40 shadow-2xl space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 border border-rose-500/40 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 mt-0.5">
                  <AlertOctagon className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-rose-800 dark:text-rose-200">
                    Step 2: Confirm Reset & Required Encrypted Backup
                  </h4>
                  <p className="text-xs text-rose-700 dark:text-rose-300/80 leading-relaxed mt-0.5">
                    Reset starts only after the backend creates and verifies a full encrypted database backup. If backup creation fails, no reset is performed. Sales history remains as a permanent audit trail.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="font-semibold text-xs text-rose-800 dark:text-rose-200 block mb-1">
                    Type <span className="font-mono bg-rose-500/30 px-1.5 py-0.5 rounded text-text">RESET</span> to confirm:
                  </label>
                  <input
                    type="text"
                    id="input-confirm-reset"
                    value={confirmResetText}
                    onChange={e => setConfirmResetText(e.target.value)}
                    placeholder="Type RESET"
                    className="w-full p-2.5 bg-bg/90 border border-rose-500/50 rounded-xl text-text text-xs font-mono outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-500/30"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    id="btn-execute-factory-reset"
                    disabled={
                      !isUnlocked ||
                      (masterPinStatus?.isSet === true && !masterPinVerified) ||
                      confirmResetText.trim().toUpperCase() !== 'RESET'
                    }
                    className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition shadow-lg ${
                      isUnlocked &&
                      (!masterPinStatus?.isSet || masterPinVerified) &&
                      confirmResetText.trim().toUpperCase() === 'RESET'
                        ? 'bg-danger hover:brightness-105 text-primary-foreground cursor-pointer'
                        : 'bg-surface/10 text-text-muted border border-border cursor-not-allowed'
                    }`}
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Execute Factory Reset & Save Encrypted Backup</span>
                  </button>
                </div>
              </div>
            </div>
          </form>
        </div>
      )}

    </div>
  );
};
