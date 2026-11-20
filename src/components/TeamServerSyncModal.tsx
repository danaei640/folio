import React, { useState, useEffect } from 'react';
import {
  X,
  Server,
  KeyRound,
  UserPlus,
  CheckCircle2,
  ArrowLeft,
  ArrowRight,
  UploadCloud,
  Shield,
  FileText,
  Folder,
  AlertCircle,
  Lock,
} from 'lucide-react';
import type { PostRecord, UserRecord, UserRole } from '../types/folio';
import {
  getLocalOfflinePostsForMigration,
  getLocalServerConnectionState,
  saveLocalServerConnectionState,
  setForcedOfflineLocalMode,
} from '../lib/offlineEngine';
import {
  formatDateShort,
  getOrCreateVisitorCookieHash,
  setAuthToken,
  VISITOR_COOKIE_NAME,
  writeBrowserCookie,
} from '../lib/utils';
import { t, toPersianDigits } from '../lib/i18n';
import { Portal } from './Portal';

interface TeamServerSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserRecord | null;
  offlineModeActive: boolean;
  onConnectedAndSynced: (user: UserRecord) => Promise<void> | void;
}

export const TeamServerSyncModal: React.FC<TeamServerSyncModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  offlineModeActive,
  onConnectedAndSynced,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [serverUrl, setServerUrl] = useState<string>(() => {
    const saved = getLocalServerConnectionState().connectedServerUrl;
    return saved || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
  });
  const [secretKey, setSecretKey] = useState<string>('FOLIO-WRITER-INVITE-2026');
  const [verifyingKey, setVerifyingKey] = useState<boolean>(false);
  const [verifiedRole, setVerifiedRole] = useState<'ADMIN' | 'EDITOR' | null>(null);
  const [verifiedRoleLabel, setVerifiedRoleLabel] = useState<string>('');
  const [step1Error, setStep1Error] = useState<string | null>(null);

  const [authMode, setAuthMode] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState<string>('');
  const [displayName, setDisplayName] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [connectingAccount, setConnectingAccount] = useState<boolean>(false);
  const [connectedUser, setConnectedUser] = useState<UserRecord | null>(null);
  const [connectedToken, setConnectedToken] = useState<string | null>(null);
  const [step2Error, setStep2Error] = useState<string | null>(null);

  const [localPosts, setLocalPosts] = useState<PostRecord[]>([]);
  const [selectedPostIds, setSelectedPostIds] = useState<Record<string, boolean>>({});
  const [postTargetActions, setPostTargetActions] = useState<
    Record<string, 'DRAFT' | 'PENDING_REVIEW' | 'RELEASED'>
  >({});
  const [syncingPosts, setSyncingPosts] = useState<boolean>(false);
  const [syncSuccessSummary, setSyncSuccessSummary] = useState<string | null>(null);
  const [step3Error, setStep3Error] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const hash = getOrCreateVisitorCookieHash();
    const postsFromVault = getLocalOfflinePostsForMigration(hash);
    setLocalPosts(postsFromVault);

    const conn = getLocalServerConnectionState();
    const initialSelected: Record<string, boolean> = {};
    const initialActions: Record<string, 'DRAFT' | 'PENDING_REVIEW' | 'RELEASED'> = {};

    for (const p of postsFromVault) {
      const isCustomLocal = p.id.startsWith('post-local-') || Boolean(p.obsidianFolder);
      const alreadySynced = Boolean(conn.syncedPostIds[p.id]);
      initialSelected[p.id] = isCustomLocal && !alreadySynced;
      initialActions[p.id] = p.status === 'RELEASED' ? 'PENDING_REVIEW' : 'DRAFT';
    }
    setSelectedPostIds(initialSelected);
    setPostTargetActions(initialActions);
    setStep1Error(null);
    setStep2Error(null);
    setStep3Error(null);
    setSyncSuccessSummary(null);

    if (
      currentUser &&
      currentUser.id !== 'usr-local-vault' &&
      !currentUser.id.startsWith('usr-offline-') &&
      !offlineModeActive
    ) {
      setConnectedUser(currentUser);
      setVerifiedRole(currentUser.role === 'ADMIN' ? 'ADMIN' : 'EDITOR');
    } else {
      setStep(1);
    }
  }, [isOpen, currentUser, offlineModeActive]);

  if (!isOpen) return null;

  const liveServerFetch = async (path: string, options: RequestInit = {}) => {
    const hash = getOrCreateVisitorCookieHash();
    const headers = new Headers(options.headers || {});
    headers.set('X-Folio-Visitor-Hash', hash);
    headers.set('Content-Type', 'application/json');
    if (connectedToken) {
      headers.set('Authorization', `Bearer ${connectedToken}`);
    }
    const cleanBase = serverUrl.trim().replace(/\/+$/, '');
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const targetUrl =
      !cleanBase || cleanBase === currentOrigin ? path : `${cleanBase}${path}`;
    return window.fetch(targetUrl, {
      ...options,
      headers,
      credentials: 'include',
    });
  };

  const handleVerifyServerAndKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setStep1Error(null);
    setVerifyingKey(true);
    try {
      const res = await liveServerFetch('/api/team/verify-key', {
        method: 'POST',
        body: JSON.stringify({ secretKey: secretKey.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        setStep1Error(data.error || t('teamsync.error_invalid_key'));
        return;
      }
      setVerifiedRole(data.assignedRole);
      setVerifiedRoleLabel(data.roleLabel || data.assignedRole);
      setStep(2);
    } catch {
      setStep1Error(t('teamsync.error_server_unreachable'));
    } finally {
      setVerifyingKey(false);
    }
  };

  const handleConnectAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setStep2Error(null);
    setConnectingAccount(true);
    try {
      const res = await liveServerFetch('/api/team/connect-account', {
        method: 'POST',
        body: JSON.stringify({
          mode: authMode,
          secretKey: secretKey.trim(),
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          password,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStep2Error(data.error || t('teamsync.error_auth_failed'));
        return;
      }

      if (data.token) {
        setAuthToken(data.token);
        setConnectedToken(data.token);
      }
      if (data.mergedCookieHash) {
        writeBrowserCookie(VISITOR_COOKIE_NAME, data.mergedCookieHash);
        try {
          localStorage.setItem(VISITOR_COOKIE_NAME, data.mergedCookieHash);
        } catch {
          // ignore
        }
      }

      setConnectedUser(data.user);
      setVerifiedRole(data.assignedRole || data.user?.role || 'EDITOR');
      saveLocalServerConnectionState({
        connectedServerUrl: serverUrl.trim(),
        connectedUsername: data.user?.username || username.trim(),
        connectedDisplayName: data.user?.displayName || displayName.trim(),
        connectedRole: (data.assignedRole || data.user?.role || 'EDITOR') as UserRole,
      });

      setStep(3);
    } catch {
      setStep2Error(t('teamsync.error_auth_network'));
    } finally {
      setConnectingAccount(false);
    }
  };

  const handleSyncSelectedPosts = async (skipPostMigration = false) => {
    setStep3Error(null);
    setSyncingPosts(true);
    try {
      let syncedCount = 0;
      let syncedMap: Record<string, string> = {};

      if (!skipPostMigration) {
        const chosenPosts = localPosts.filter((p) => selectedPostIds[p.id]);
        if (chosenPosts.length > 0) {
          const items = chosenPosts.map((p) => ({
            localPost: p,
            targetAction: postTargetActions[p.id] || 'DRAFT',
          }));

          const res = await liveServerFetch('/api/team/sync-posts', {
            method: 'POST',
            body: JSON.stringify({ items }),
          });
          const data = await res.json();
          if (!res.ok) {
            setStep3Error(data.error || t('teamsync.error_sync_failed'));
            return;
          }
          syncedCount = data.syncedCount || chosenPosts.length;
          syncedMap = data.syncedMap || {};
        }
      }

      setForcedOfflineLocalMode(false);
      saveLocalServerConnectionState({
        connectedServerUrl: serverUrl.trim(),
        lastSyncedAt: new Date().toISOString(),
        syncedPostIds: syncedMap,
      });

      setSyncSuccessSummary(
        skipPostMigration || syncedCount === 0
          ? t('teamsync.success_connected_only')
          : t('teamsync.success_synced_posts', { count: toPersianDigits(syncedCount) })
      );

      if (connectedUser) {
        await onConnectedAndSynced(connectedUser);
      }
      setTimeout(() => {
        onClose();
      }, 900);
    } catch {
      setStep3Error(t('teamsync.error_sync_failed'));
    } finally {
      setSyncingPosts(false);
    }
  };

  const selectedCount = localPosts.filter((p) => selectedPostIds[p.id]).length;
  const connState = getLocalServerConnectionState();

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs font-sans-ui"
        dir="rtl"
        onClick={onClose}
      >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="teamsync-modal-title"
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-[#0F172A] dark:text-[#F1F5F9] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B] flex items-center justify-between bg-[#F1F5F9] dark:bg-[#111A2E]">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#1E40AF] dark:text-[#38BDF8]">
              <Server className="w-3.5 h-3.5" />
              <span>{t('teamsync.eyebrow')}</span>
            </div>
            <h2 id="teamsync-modal-title" className="text-lg font-serif-display font-bold text-[#0F172A] dark:text-[#F1F5F9]">
              {t('teamsync.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-white hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E40AF]"
            title={t('common.close')}
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Step Progress Bar */}
        <div className="px-6 py-3 border-b border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setStep(1)}
              className={`inline-flex items-center gap-1.5 font-medium ${
                step === 1
                  ? 'text-[#1E40AF] dark:text-[#38BDF8] font-bold'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <span className="w-5 h-5 rounded-full border border-current flex items-center justify-center text-[11px] ">
                {toPersianDigits(1)}
              </span>
              <span>{t('teamsync.step1_label')}</span>
            </button>

            <span className="text-[#CBD5E1] dark:text-[#334155]">←</span>

            <button
              type="button"
              disabled={!verifiedRole}
              onClick={() => verifiedRole && setStep(2)}
              className={`inline-flex items-center gap-1.5 font-medium disabled:opacity-40 ${
                step === 2
                  ? 'text-[#1E40AF] dark:text-[#38BDF8] font-bold'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <span className="w-5 h-5 rounded-full border border-current flex items-center justify-center text-[11px] ">
                {toPersianDigits(2)}
              </span>
              <span>{t('teamsync.step2_label')}</span>
            </button>

            <span className="text-[#CBD5E1] dark:text-[#334155]">←</span>

            <button
              type="button"
              disabled={!connectedUser}
              onClick={() => connectedUser && setStep(3)}
              className={`inline-flex items-center gap-1.5 font-medium disabled:opacity-40 ${
                step === 3
                  ? 'text-[#1E40AF] dark:text-[#38BDF8] font-bold'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <span className="w-5 h-5 rounded-full border border-current flex items-center justify-center text-[11px] ">
                {toPersianDigits(3)}
              </span>
              <span>
                {t('teamsync.step3_label', { count: toPersianDigits(localPosts.length) })}
              </span>
            </button>
          </div>

          {connState.lastSyncedAt && (
            <span className="text-[11px] text-[#64748B] ">
              {t('teamsync.last_synced', { date: formatDateShort(connState.lastSyncedAt) })}
            </span>
          )}
        </div>

        <div className="p-6 space-y-6">
          {/* STEP 1: SERVER URL & DUAL SECRET KEY */}
          {step === 1 && (
            <form onSubmit={handleVerifyServerAndKey} className="space-y-5">
              <div className="p-4 rounded-xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/70 dark:bg-[#111A2E] space-y-2 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                <p className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  {t('teamsync.step1_info_title')}
                </p>
                <p>{t('teamsync.step1_info_desc')}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setSecretKey('FOLIO-WRITER-INVITE-2026')}
                    className={`p-3 rounded-lg border text-right transition-colors ${
                      secretKey === 'FOLIO-WRITER-INVITE-2026'
                        ? 'border-[#1E40AF] dark:border-[#38BDF8] bg-[#1E40AF]/10 dark:bg-[#38BDF8]/10'
                        : 'border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] hover:border-[#1E40AF]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                      <span>{t('teamsync.writer_key_title')}</span>
                      <span className="text-[10px] font-normal text-[#1E40AF] dark:text-[#38BDF8]">
                        {t('teamsync.quick_select')}
                      </span>
                    </div>
                    <div className="text-[11px]  text-[#64748B] mt-1" dir="ltr">
                      FOLIO-WRITER-INVITE-2026
                    </div>
                    <div className="text-[11px] text-[#64748B] mt-1">
                      {t('teamsync.writer_key_desc')}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSecretKey('FOLIO-ADMIN-MASTER-2026')}
                    className={`p-3 rounded-lg border text-right transition-colors ${
                      secretKey === 'FOLIO-ADMIN-MASTER-2026'
                        ? 'border-[#1E40AF] dark:border-[#38BDF8] bg-[#1E40AF]/10 dark:bg-[#38BDF8]/10'
                        : 'border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] hover:border-[#1E40AF]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                      <span>{t('teamsync.admin_key_title')}</span>
                      <span className="text-[10px] font-normal text-[#1E40AF] dark:text-[#38BDF8]">
                        {t('teamsync.quick_select')}
                      </span>
                    </div>
                    <div className="text-[11px]  text-[#64748B] mt-1" dir="ltr">
                      FOLIO-ADMIN-MASTER-2026
                    </div>
                    <div className="text-[11px] text-[#64748B] mt-1">
                      {t('teamsync.admin_key_desc')}
                    </div>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium">{t('teamsync.server_url_label')}</label>
                  <input
                    type="url"
                    required
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://folio.example.com"
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] text-xs  focus:outline-none focus:border-[#1E40AF]"
                    dir="ltr"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium">{t('teamsync.secret_key_label')}</label>
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={secretKey}
                      onChange={(e) => setSecretKey(e.target.value)}
                      placeholder="FOLIO-WRITER-INVITE-2026"
                      className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] text-xs  focus:outline-none focus:border-[#1E40AF]"
                      dir="ltr"
                    />
                  </div>
                </div>
              </div>

              {step1Error && (
                <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{step1Error}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#1E293B]">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={verifyingKey}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#1E40AF] text-white text-xs font-semibold hover:bg-[#1E3A8A] disabled:opacity-50 transition-colors"
                >
                  <span>
                    {verifyingKey ? t('teamsync.verifying_btn') : t('teamsync.verify_next_btn')}
                  </span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          )}

          {/* STEP 2: ACCOUNT REGISTRATION OR LOGIN ON LIVE SERVER */}
          {step === 2 && (
            <form onSubmit={handleConnectAccount} className="space-y-5">
              <div className="p-3.5 rounded-xl border border-emerald-600/30 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-semibold">
                  <Shield className="w-4 h-4 shrink-0" />
                  <span>
                    {t('teamsync.key_verified_banner', { role: verifiedRoleLabel })}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-[11px] underline text-[#64748B] hover:text-[#0F172A]"
                >
                  {t('teamsync.change_key_btn')}
                </button>
              </div>

              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E2E8F0] dark:bg-[#1E293B] w-fit">
                <button
                  type="button"
                  onClick={() => setAuthMode('register')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    authMode === 'register'
                      ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#0F172A] dark:text-[#F1F5F9] shadow-2xs font-semibold'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {t('teamsync.mode_register')}
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('login')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    authMode === 'login'
                      ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#0F172A] dark:text-[#F1F5F9] shadow-2xs font-semibold'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {t('teamsync.mode_login')}
                </button>
              </div>

              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                {t('teamsync.step2_desc')}
              </p>

              {authMode === 'login' && (
                <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#64748B]">{t('teamsync.preset_accounts_label')}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setUsername('elena');
                        setPassword('editor123');
                      }}
                      className="px-2.5 py-1 rounded border border-[#E2E8F0] dark:border-[#1E293B] hover:border-[#1E40AF] text-[11px] "
                    >
                      @elena
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUsername('admin');
                        setPassword('admin123');
                      }}
                      className="px-2.5 py-1 rounded border border-[#E2E8F0] dark:border-[#1E293B] hover:border-[#1E40AF] text-[11px] "
                    >
                      @admin
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium">{t('modal.auth.username')}</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="nima_writer"
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] text-xs  focus:outline-none focus:border-[#1E40AF]"
                    dir="ltr"
                  />
                </div>

                {authMode === 'register' && (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium">{t('modal.auth.display_name')}</label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] text-xs focus:outline-none focus:border-[#1E40AF]"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium">{t('modal.auth.password')}</label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] text-xs  focus:outline-none focus:border-[#1E40AF]"
                    dir="ltr"
                  />
                </div>
              </div>

              {step2Error && (
                <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{step2Error}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#1E293B]">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>{t('common.back')}</span>
                </button>
                <button
                  type="submit"
                  disabled={connectingAccount}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#1E40AF] text-white text-xs font-semibold hover:bg-[#1E3A8A] disabled:opacity-50 transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>
                    {connectingAccount
                      ? t('teamsync.connecting_btn')
                      : authMode === 'register'
                      ? t('teamsync.register_next_btn')
                      : t('teamsync.login_next_btn')}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* STEP 3: SELECTIVE LOCAL POSTS MIGRATION WIZARD */}
          {step === 3 && (
            <div className="space-y-5">
              <div className="p-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/70 dark:bg-[#111A2E] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-[#64748B]">{t('teamsync.connected_as')} </span>
                  <strong className="text-[#0F172A] dark:text-[#F1F5F9]">
                    {connectedUser?.displayName} (@{connectedUser?.username})
                  </strong>
                  <span className="mx-1.5">•</span>
                  <span className="text-[#1E40AF] dark:text-[#38BDF8] font-semibold">
                    {verifiedRole === 'ADMIN' ? t('app.role.admin') : t('app.role.editor')}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      localPosts.forEach((p) => {
                        next[p.id] = true;
                      });
                      setSelectedPostIds(next);
                    }}
                    className="text-[11px] text-[#1E40AF] dark:text-[#38BDF8] hover:underline"
                  >
                    {t('teamsync.select_all', { count: toPersianDigits(localPosts.length) })}
                  </button>
                  <span className="text-[#CBD5E1]">•</span>
                  <button
                    type="button"
                    onClick={() => setSelectedPostIds({})}
                    className="text-[11px] text-[#64748B] hover:underline"
                  >
                    {t('teamsync.deselect_all')}
                  </button>
                </div>
              </div>

              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {localPosts.map((post) => {
                  const isChecked = Boolean(selectedPostIds[post.id]);
                  const action = postTargetActions[post.id] || 'DRAFT';
                  const alreadySyncedId = connState.syncedPostIds[post.id];

                  return (
                    <div
                      key={post.id}
                      className={`p-3.5 rounded-xl border transition-colors flex flex-wrap items-center justify-between gap-3 ${
                        isChecked
                          ? 'border-[#1E40AF] dark:border-[#38BDF8] bg-[#1E40AF]/5 dark:bg-[#38BDF8]/10'
                          : 'border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E]'
                      }`}
                    >
                      <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-[220px]">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) =>
                            setSelectedPostIds((prev) => ({
                              ...prev,
                              [post.id]: e.target.checked,
                            }))
                          }
                          className="mt-1 rounded border-[#1E40AF] text-[#1E40AF] focus:ring-[#1E40AF]"
                        />
                        <div className="space-y-1">
                          <div className="text-xs font-serif-display font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                            {post.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
                            <span className="inline-flex items-center gap-1">
                              <FileText className="w-3 h-3" />
                              <span>
                                {t('teamsync.blocks_count', {
                                  count: toPersianDigits(post.contentBlocks?.length || 0),
                                })}
                              </span>
                            </span>
                            {post.obsidianFolder && (
                              <>
                                <span>•</span>
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                  <Folder className="w-3 h-3" />
                                  <span>{post.obsidianFolder}</span>
                                </span>
                              </>
                            )}
                            {alreadySyncedId && (
                              <>
                                <span>•</span>
                                <span className="text-[#1E40AF] dark:text-[#38BDF8]">
                                  {t('teamsync.already_synced')}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </label>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#64748B]">{t('teamsync.target_status_label')}</span>
                        <select
                          value={action}
                          disabled={!isChecked}
                          onChange={(e) =>
                            setPostTargetActions((prev) => ({
                              ...prev,
                              [post.id]: e.target.value as 'DRAFT' | 'PENDING_REVIEW' | 'RELEASED',
                            }))
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9] dark:bg-[#111A2E] text-xs font-medium disabled:opacity-40"
                        >
                          <option value="DRAFT">{t('teamsync.action_draft')}</option>
                          <option value="PENDING_REVIEW">{t('teamsync.action_review')}</option>
                          {verifiedRole === 'ADMIN' && (
                            <option value="RELEASED">{t('teamsync.action_publish')}</option>
                          )}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>

              {verifiedRole !== 'ADMIN' && (
                <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] text-[11px] text-[#475569] dark:text-[#94A3B8] flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8] shrink-0" />
                  <span>{t('teamsync.moderation_notice')}</span>
                </div>
              )}

              {step3Error && (
                <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{step3Error}</span>
                </div>
              )}

              {syncSuccessSummary && (
                <div className="p-3.5 rounded-lg border border-emerald-600/40 bg-emerald-500/15 text-xs text-emerald-800 dark:text-emerald-300 font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{syncSuccessSummary}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E2E8F0] dark:border-[#1E293B]">
                <button
                  type="button"
                  disabled={syncingPosts}
                  onClick={() => handleSyncSelectedPosts(true)}
                  className="px-3.5 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] text-xs font-medium text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
                >
                  {t('teamsync.skip_migration_btn')}
                </button>

                <button
                  type="button"
                  disabled={syncingPosts}
                  onClick={() => handleSyncSelectedPosts(false)}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#1E40AF] text-white text-xs font-semibold hover:bg-[#1E3A8A] disabled:opacity-50 transition-colors shadow-sm"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>
                    {syncingPosts
                      ? t('teamsync.syncing_btn')
                      : t('teamsync.sync_selected_btn', { count: toPersianDigits(selectedCount) })}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
    </Portal>
  );
};
