import React, { useState, useEffect } from 'react';
import {
  Check,
  Cookie,
  Heart,
  Clock,
  BookOpen,
  Hash,
  RotateCcw,
  Sliders,
  X,
  ArrowLeft,
  Sparkles,
  UserPlus,
  LogIn,
  Highlighter,
  MessageSquareText,
  Trash2,
  Edit3,
  Link2,
  Bookmark,
  PlayCircle,
  MoreHorizontal,
  MoreVertical,
  Printer,
  FileText,
} from 'lucide-react';
import type {
  PostRecord,
  TextDirection,
  UserRecord,
  VisitorPreferences,
  VisitorProfile,
} from '../types/folio';
import { formatDateShort, formatDateTime } from '../lib/utils';
import { t, toPersianDigits } from '../lib/i18n';
import { exportNotesToPdf, exportNotesToMarkdown } from '../lib/notesExport';
import { Portal } from './Portal';
import { useLoadMore, LoadMoreButton } from './Pagination';

// ============================================================================
// 1. PERSISTENT BOTTOM COOKIE CONSENT BANNER
// ============================================================================
interface PersistentCookieBannerProps {
  visitorProfile: VisitorProfile | null;
  onAcceptConsent: () => void;
  onOpenHistoryDrawer: () => void;
}

export const PersistentCookieBanner: React.FC<PersistentCookieBannerProps> = ({
  visitorProfile,
  onAcceptConsent,
  onOpenHistoryDrawer,
}) => {
  if (!visitorProfile || visitorProfile.consentAccepted) {
    return null;
  }

  return (
    <aside
      aria-label={t('drawer.cookie.banner_title')}
      dir="rtl"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC]/95 dark:bg-[#0B111E]/95 backdrop-blur-md shadow-[0_-8px_28px_rgba(15,23,42,0.12)] px-4 sm:px-6 py-3 font-sans-ui transition-transform duration-150"
    >
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg border border-[#1E40AF]/25 bg-[#1E40AF]/10 text-[#1E40AF] dark:text-[#38BDF8] flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
            <Cookie className="w-4 h-4" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              {t('drawer.cookie.banner_title')}
            </div>
            <p className="text-[11px] sm:text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
              {t('drawer.cookie.banner_desc')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          <button
            type="button"
            onClick={onOpenHistoryDrawer}
            className="px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9] dark:bg-[#111A2E] text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
          >
            {t('drawer.cookie.manage')}
          </button>

          <button
            type="button"
            onClick={onAcceptConsent}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#1E40AF] hover:bg-[#1E3A8A] text-white text-xs font-semibold transition-colors shadow-xs whitespace-nowrap shrink-0"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{t('drawer.cookie.accept')}</span>
          </button>
        </div>
      </div>
    </aside>
  );
};

// ============================================================================
// 2. READER ACCOUNT CREATION & COOKIE-TO-PROFILE MERGE DIALOG
// ============================================================================
interface ReaderAccountMergeModalProps {
  isOpen: boolean;
  onClose: () => void;
  visitorProfile: VisitorProfile | null;
  pendingLikePost: PostRecord | null;
  pendingReadLaterPost?: PostRecord | null;
  onRegisterReaderAndMerge: (payload: {
    username: string;
    displayName: string;
    password: string;
    pendingLikePostId?: string;
    pendingReadLaterPostId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onLoginReaderAndMerge: (payload: {
    username: string;
    password: string;
    pendingLikePostId?: string;
    pendingReadLaterPostId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onLikeWithCookieOnly?: (postId: string) => void;
  onReadLaterWithCookieOnly?: (postId: string) => void;
}

export const ReaderAccountMergeModal: React.FC<ReaderAccountMergeModalProps> = ({
  isOpen,
  onClose,
  visitorProfile,
  pendingLikePost,
  pendingReadLaterPost,
  onRegisterReaderAndMerge,
  onLoginReaderAndMerge,
  onLikeWithCookieOnly,
  onReadLaterWithCookieOnly,
}) => {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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

  if (!isOpen || !visitorProfile) return null;

  const readCount = visitorProfile.readingHistory?.length || 0;
  const notesCount = visitorProfile.notes?.length || 0;
  const likedCount = visitorProfile.likedPostIds?.length || 0;
  const totalDwell = (visitorProfile.readingHistory || []).reduce(
    (sum, h) => sum + (h.totalDwellSeconds || 0),
    0
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    try {
      if (mode === 'register') {
        const res = await onRegisterReaderAndMerge({
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          password,
          pendingLikePostId: pendingLikePost?.id,
          pendingReadLaterPostId: pendingReadLaterPost?.id,
        });
        if (!res.ok) {
          setErrorMsg(res.error || t('app.auth.error_register'));
        } else {
          setUsername('');
          setDisplayName('');
          setPassword('');
          onClose();
        }
      } else {
        const res = await onLoginReaderAndMerge({
          username: username.trim(),
          password,
          pendingLikePostId: pendingLikePost?.id,
          pendingReadLaterPostId: pendingReadLaterPost?.id,
        });
        if (!res.ok) {
          setErrorMsg(res.error || t('app.auth.error_login'));
        } else {
          setUsername('');
          setPassword('');
          onClose();
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 font-sans-ui"
        dir="rtl"
      >
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('modal.auth.general_title')}
        className="relative z-10 w-full max-w-lg rounded-xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] shadow-2xl overflow-hidden"
      >
        <div className="p-5 border-b border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9] dark:bg-[#111A2E] flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1E40AF] dark:text-[#38BDF8]">
              <Link2 className="w-3.5 h-3.5" />
              <span>{t('drawer.account.guest_title')}</span>
            </div>
            <h3 className="text-lg font-serif-display font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {pendingLikePost
                ? t('modal.auth.like_title')
                : pendingReadLaterPost
                ? t('modal.auth.bookmark_title')
                : t('modal.auth.general_title')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-white hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E40AF]"
            aria-label={t('common.close')}
            title={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {pendingLikePost && (
            <div className="p-3.5 rounded-lg border border-[#1E40AF]/30 bg-[#1E40AF]/8 dark:bg-[#38BDF8]/12 flex items-start gap-3">
              <Heart className="w-4 h-4 text-[#1E40AF] dark:text-[#38BDF8] fill-current shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <div className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  {toPersianDigits(pendingLikePost.title)}
                </div>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                  {t('modal.auth.subtitle')}
                </p>
              </div>
            </div>
          )}

          {pendingReadLaterPost && (
            <div className="p-3.5 rounded-lg border border-[#1E40AF]/30 bg-[#1E40AF]/8 dark:bg-[#38BDF8]/12 flex items-start gap-3">
              <Bookmark className="w-4 h-4 text-[#1E40AF] dark:text-[#38BDF8] fill-current shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <div className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  {toPersianDigits(pendingReadLaterPost.title)}
                </div>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                  {t('modal.auth.subtitle')}
                </p>
              </div>
            </div>
          )}

          {/* Library Summary Box */}
          <div className="p-3.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/70 dark:bg-[#111A2E] space-y-2.5">
            <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              {t('modal.auth.merge_summary_label')}
            </div>

            <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
              <div className="p-2 rounded bg-[#F8FAFC] dark:bg-[#0B111E] border border-[#E2E8F0] dark:border-[#1E293B]">
                <div className=" font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                  {toPersianDigits(readCount)}
                </div>
                <div className="text-[10px] text-[#64748B]">{t('drawer.stat.read')}</div>
              </div>
              <div className="p-2 rounded bg-[#F8FAFC] dark:bg-[#0B111E] border border-[#E2E8F0] dark:border-[#1E293B]">
                <div className=" font-bold text-[#1E40AF] dark:text-[#38BDF8]">
                  {toPersianDigits(notesCount)}
                </div>
                <div className="text-[10px] text-[#64748B]">{t('drawer.stat.notes')}</div>
              </div>
              <div className="p-2 rounded bg-[#F8FAFC] dark:bg-[#0B111E] border border-[#E2E8F0] dark:border-[#1E293B]">
                <div className=" font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                  {toPersianDigits(likedCount)}
                </div>
                <div className="text-[10px] text-[#64748B]">{t('drawer.stat.liked')}</div>
              </div>
              <div className="p-2 rounded bg-[#F8FAFC] dark:bg-[#0B111E] border border-[#E2E8F0] dark:border-[#1E293B]">
                <div className=" font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                  {t('common.minutes_short', {
                    min: Math.max(1, Math.round(totalDwell / 60)),
                  })}
                </div>
                <div className="text-[10px] text-[#64748B]">{t('drawer.stat.time')}</div>
              </div>
            </div>
          </div>

          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#E2E8F0] dark:bg-[#1E293B] text-xs">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMsg(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-md font-semibold transition-colors ${
                mode === 'register'
                  ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{t('modal.auth.tab_register')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-md font-semibold transition-colors ${
                mode === 'login'
                  ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{t('modal.auth.tab_login')}</span>
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 text-xs">
              {toPersianDigits(errorMsg)}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            <div className="space-y-1">
              <label className="block font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                {t('modal.auth.username')}
              </label>
              <input
                type="text"
                dir="ltr"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="kaveh_reader"
                className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-[#0F172A] dark:text-[#F1F5F9]  focus:outline-none focus:border-[#1E40AF]"
              />
            </div>

            {mode === 'register' && (
              <div className="space-y-1">
                <label className="block font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  {t('modal.auth.display_name')}
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={t('modal.auth.display_name_placeholder')}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#1E40AF]"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="block font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                {t('modal.auth.password')}
              </label>
              <input
                type="password"
                dir="ltr"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-[#0F172A] dark:text-[#F1F5F9]  focus:outline-none focus:border-[#1E40AF]"
              />
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#1E40AF] hover:bg-[#1E3A8A] disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-2 transition-colors shadow-xs"
              >
                {mode === 'register' ? (
                  <>
                    <UserPlus className="w-4 h-4" />
                    <span>
                      {submitting
                        ? t('common.saving')
                        : t('modal.auth.submit_register')}
                    </span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4" />
                    <span>
                      {submitting ? t('common.loading') : t('modal.auth.submit_login')}
                    </span>
                  </>
                )}
              </button>

              {pendingLikePost && onLikeWithCookieOnly && (
                <button
                  type="button"
                  onClick={() => {
                    onLikeWithCookieOnly(pendingLikePost.id);
                    onClose();
                  }}
                  className="w-full py-2 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9] dark:bg-[#111A2E] hover:border-[#1E40AF] text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] font-medium transition-colors"
                >
                  {t('modal.auth.continue_guest')}
                </button>
              )}

              {pendingReadLaterPost && onReadLaterWithCookieOnly && (
                <button
                  type="button"
                  onClick={() => {
                    onReadLaterWithCookieOnly(pendingReadLaterPost.id);
                    onClose();
                  }}
                  className="w-full py-2 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9] dark:bg-[#111A2E] hover:border-[#1E40AF] text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] font-medium transition-colors"
                >
                  {t('modal.auth.continue_guest')}
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
    </Portal>
  );
};

// ============================================================================
// 3. READER HISTORY, NOTES, LIKED MONOGRAPHS & PERSONAL LIBRARY DRAWER
// ============================================================================
interface ReaderHistoryDrawerProps {
  isOpen: boolean;
  initialTab?: 'history' | 'read-later' | 'notes' | 'liked' | 'preferences';
  onClose: () => void;
  visitorProfile: VisitorProfile | null;
  currentUser: UserRecord | null;
  posts: PostRecord[];
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onUpdatePreferences: (prefs: Partial<VisitorPreferences>) => void;
  onToggleLikePost: (postId: string) => void;
  onToggleReadLaterPost: (postId: string) => void;
  onUpdateReaderNote: (noteId: string, noteText: string) => void;
  onDeleteReaderNote: (noteId: string) => void;
  onOpenAccountMergeModal: () => void;
  onResetProfile: () => void;
  onAcceptConsent: () => void;
  onOpenPost: (postId: string, resume?: boolean) => void;
  onOpenTag: (tagName: string) => void;
}

export const ReaderHistoryDrawer: React.FC<ReaderHistoryDrawerProps> = ({
  isOpen,
  initialTab,
  onClose,
  visitorProfile,
  currentUser,
  posts,
  darkMode,
  onToggleDarkMode,
  onUpdatePreferences,
  onToggleLikePost,
  onToggleReadLaterPost,
  onUpdateReaderNote,
  onDeleteReaderNote,
  onOpenAccountMergeModal,
  onResetProfile,
  onOpenPost,
  onOpenTag,
}) => {
  const [activeTab, setActiveTab] = useState<
    'history' | 'read-later' | 'notes' | 'liked' | 'preferences'
  >(initialTab || 'history');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteText, setEditingNoteText] = useState('');
  const [exportAllMenuOpen, setExportAllMenuOpen] = useState(false);
  const [openNoteMenuId, setOpenNoteMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && initialTab) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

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

  if (!isOpen || !visitorProfile) return null;

  const allHistoryItems = (visitorProfile.readingHistory || [])
    .map((entry) => {
      const post = posts.find((p) => p.id === entry.postId);
      return post ? { entry, post } : null;
    })
    .filter((x): x is { entry: NonNullable<typeof x>['entry']; post: PostRecord } => Boolean(x));

  const historyItems = allHistoryItems.filter((item) => item.entry.viewCount > 0);
  const likedItems = allHistoryItems.filter((item) => item.entry.isLiked);
  const readLaterItems = allHistoryItems.filter(
    (item) =>
      Boolean(item.entry.isReadLater) ||
      Boolean(visitorProfile.readLaterPostIds?.includes(item.post.id))
  );
  const notesList = visitorProfile.notes || [];

  const historyPagination = useLoadMore(historyItems, 15, {
    getItemKey: (item) => item.entry.postId,
  });
  const readLaterPagination = useLoadMore(readLaterItems, 15, {
    getItemKey: (item) => item.entry.postId,
  });
  const notesPagination = useLoadMore(notesList, 15, {
    getItemKey: (note) => note.id,
  });
  const likedPagination = useLoadMore(likedItems, 15, {
    getItemKey: (item) => item.entry.postId,
  });

  const sortedAffinityTags = Object.entries(visitorProfile.tagAffinity || {})
    .map(([tag, score]) => ({ tag, score: Number(score) }))
    .filter((tg) => tg.score > 0)
    .sort((a, b) => b.score - a.score);

  const totalDwellSeconds = historyItems.reduce(
    (acc, item) => acc + (item.entry.totalDwellSeconds || 0),
    0
  );

  const formatDurationFa = (seconds: number): string => {
    if (seconds < 60) return t('common.seconds_short', { sec: seconds });
    const mins = Math.floor(seconds / 60);
    return t('common.minutes_short', { min: mins });
  };

  const linkedDisplayName =
    currentUser?.displayName || visitorProfile.linkedDisplayName || null;

  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex justify-end font-sans-ui" dir="rtl">
        <div
          onClick={onClose}
          className="fixed inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity"
        />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={t('drawer.title')}
        className="relative z-10 w-full max-w-md h-full bg-[#F8FAFC] dark:bg-[#0B111E] border-r border-[#E2E8F0] dark:border-[#1E293B] shadow-2xl flex flex-col justify-between overflow-hidden"
      >
        {/* Top Header */}
        <div className="p-5 border-b border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/90 dark:bg-[#111A2E] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#1E40AF] dark:text-[#38BDF8]" />
              <h2 className="text-base font-serif-display font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {t('drawer.title')}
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

          {/* Account Sync Card (Clean, No Raw Cookie Hash) */}
          <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] flex items-center justify-between gap-2 text-xs">
            {linkedDisplayName ? (
              <div className="flex items-center gap-1.5 text-[11px] text-[#1E40AF] dark:text-[#38BDF8] font-medium">
                <Link2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {t('drawer.account.logged_in_as')}: <strong>{linkedDisplayName}</strong>
                </span>
              </div>
            ) : (
              <>
                <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  {t('drawer.account.guest_title')}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAccountMergeModal();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1E40AF]/10 hover:bg-[#1E40AF]/20 text-[#1E40AF] dark:text-[#38BDF8] text-[11px] font-semibold transition-colors shrink-0"
                >
                  <UserPlus className="w-3 h-3" />
                  <span>{t('drawer.account.login_cta')}</span>
                </button>
              </>
            )}
          </div>

          {/* Quick Stats Row */}
          <div className="grid grid-cols-4 gap-1.5 pt-1 text-center">
            <div className="p-2 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E]">
              <div className="text-sm  font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                {toPersianDigits(historyItems.length)}
              </div>
              <div className="text-[10px] text-[#64748B]">{t('drawer.stat.read')}</div>
            </div>
            <div className="p-2 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E]">
              <div className="text-sm  font-bold text-[#1E40AF] dark:text-[#38BDF8]">
                {toPersianDigits(notesList.length)}
              </div>
              <div className="text-[10px] text-[#64748B]">{t('drawer.stat.notes')}</div>
            </div>
            <div className="p-2 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E]">
              <div className="text-sm  font-bold text-[#1E40AF] dark:text-[#38BDF8]">
                {toPersianDigits(likedItems.length)}
              </div>
              <div className="text-[10px] text-[#64748B]">{t('drawer.stat.liked')}</div>
            </div>
            <div className="p-2 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E]">
              <div className="text-xs  font-bold text-[#0F172A] dark:text-[#F1F5F9] truncate">
                {formatDurationFa(totalDwellSeconds)}
              </div>
              <div className="text-[10px] text-[#64748B]">{t('drawer.stat.time')}</div>
            </div>
          </div>

          {/* Segmented Tab Switcher */}
          <div role="tablist" aria-label={t('drawer.title')} className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-[#E2E8F0] dark:bg-[#1E293B] text-[10px]">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              onClick={() => setActiveTab('history')}
              className={`min-h-[44px] flex items-center justify-center p-1.5 rounded-md font-medium transition-colors text-center ${
                activeTab === 'history'
                  ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs font-semibold'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              {t('drawer.tab.history', { count: historyItems.length })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'read-later'}
              onClick={() => setActiveTab('read-later')}
              className={`min-h-[44px] flex items-center justify-center p-1.5 rounded-md font-medium transition-colors text-center ${
                activeTab === 'read-later'
                  ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs font-semibold'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              {t('drawer.tab.continue', { count: readLaterItems.length })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'notes'}
              onClick={() => setActiveTab('notes')}
              className={`min-h-[44px] flex items-center justify-center p-1.5 rounded-md font-medium transition-colors text-center ${
                activeTab === 'notes'
                  ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs font-semibold'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              {t('drawer.tab.notes', { count: notesList.length })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'liked'}
              onClick={() => setActiveTab('liked')}
              className={`min-h-[44px] flex items-center justify-center p-1.5 rounded-md font-medium transition-colors text-center ${
                activeTab === 'liked'
                  ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs font-semibold'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              {t('drawer.tab.liked', { count: likedItems.length })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'preferences'}
              onClick={() => setActiveTab('preferences')}
              className={`min-h-[44px] flex items-center justify-center p-1.5 rounded-md font-medium transition-colors text-center ${
                activeTab === 'preferences'
                  ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs font-semibold'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              {t('drawer.tab.settings')}
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {sortedAffinityTags.length > 0 && (
            <div className="space-y-2 pb-4 border-b border-[#E2E8F0] dark:border-[#1E293B]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8]" />
                  <span>{t('drawer.affinity.title')}</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {sortedAffinityTags.slice(0, 6).map((item) => (
                  <button
                    key={item.tag}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTag(item.tag);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9] dark:bg-[#111A2E] hover:border-[#1E40AF] text-xs transition-colors"
                  >
                    <Hash className="w-3 h-3 text-[#1E40AF] dark:text-[#38BDF8]" />
                    <span>{item.tag}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* TAB 1: READING HISTORY */}
          {activeTab === 'history' && (
            <div className="space-y-3">
              {historyItems.length === 0 ? (
                <div className="py-12 text-center space-y-2 text-xs text-[#64748B]">
                  <BookOpen className="w-6 h-6 mx-auto opacity-60" />
                  <p>{t('drawer.empty.history')}</p>
                </div>
              ) : (
                historyPagination.visibleItems.map(({ entry, post }) => {
                  const resumePct = entry.lastScrollPct || entry.maxScrollPct || 0;
                  const isReadLater =
                    Boolean(entry.isReadLater) ||
                    Boolean(visitorProfile.readLaterPostIds?.includes(post.id));
                  return (
                    <div
                      key={post.id}
                      className="p-3.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] hover:border-[#1E40AF] transition-colors space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenPost(post.id, resumePct >= 5 && resumePct < 95);
                          }}
                          className="text-right font-serif-display font-bold text-sm text-[#0F172A] dark:text-[#F8FAFC] hover:text-[#1E40AF] dark:hover:text-[#38BDF8] leading-snug"
                        >
                          {toPersianDigits(post.title)}
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onToggleReadLaterPost(post.id)}
                            className={`p-1.5 rounded-md border transition-colors ${
                              isReadLater
                                ? 'border-[#CA8A04] bg-[#CA8A04]/12 text-[#A16207] dark:text-[#FACC15]'
                                : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#64748B] hover:text-[#1E40AF]'
                            }`}
                          >
                            <Bookmark
                              className={`w-3.5 h-3.5 ${isReadLater ? 'fill-current' : ''}`}
                            />
                          </button>

                          <button
                            type="button"
                            onClick={() => onToggleLikePost(post.id)}
                            className={`p-1.5 rounded-md border transition-colors ${
                              entry.isLiked
                                ? 'border-[#1E40AF] bg-[#1E40AF]/12 text-[#1E40AF] dark:text-[#38BDF8]'
                                : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#64748B] hover:text-[#1E40AF]'
                            }`}
                          >
                            <Heart
                              className={`w-3.5 h-3.5 ${entry.isLiked ? 'fill-current' : ''}`}
                            />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B] ">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>{formatDurationFa(entry.totalDwellSeconds)}</span>
                        </span>
                        <span aria-hidden="true">•</span>
                        <span>
                          {t('posts.section.reading_progress', {
                            percent: entry.maxScrollPct,
                          })}
                        </span>
                      </div>

                      <div className="w-full h-1.5 rounded-full bg-[#E2E8F0] dark:bg-[#1E293B] overflow-hidden">
                        <div
                          style={{ width: `${Math.max(5, entry.maxScrollPct)}%` }}
                          className="h-full bg-[#1E40AF] dark:bg-[#38BDF8]"
                        />
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-[#64748B] pt-1">
                        <span>{formatDateShort(entry.lastReadAt)}</span>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenPost(post.id, true);
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#1E40AF] hover:bg-[#1E3A8A] text-white font-semibold inline-flex items-center gap-1.5 transition-colors shadow-2xs"
                        >
                          <PlayCircle className="w-3.5 h-3.5" />
                          <span>{t('drawer.action.resume', { percent: resumePct })}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              <LoadMoreButton
                hasMore={historyPagination.hasMore}
                remaining={historyPagination.remaining}
                onClick={historyPagination.loadMore}
                className="pt-2"
              />
            </div>
          )}

          {/* TAB 2: READ LATER QUEUE */}
          {activeTab === 'read-later' && (
            <div className="space-y-3">
              {readLaterItems.length === 0 ? (
                <div className="py-12 text-center space-y-2 text-xs text-[#64748B]">
                  <Bookmark className="w-6 h-6 mx-auto opacity-60" />
                  <p>{t('drawer.empty.continue')}</p>
                </div>
              ) : (
                readLaterPagination.visibleItems.map(({ entry, post }) => {
                  const resumePct = entry.lastScrollPct || entry.maxScrollPct || 0;
                  return (
                    <div
                      key={`rl-${post.id}`}
                      className="p-3.5 rounded-lg border border-[#1E40AF]/30 bg-[#F1F5F9]/70 dark:bg-[#111A2E] space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenPost(post.id, resumePct >= 5 && resumePct < 95);
                          }}
                          className="text-right font-serif-display font-bold text-sm text-[#0F172A] dark:text-[#F8FAFC] hover:text-[#1E40AF] dark:hover:text-[#38BDF8] leading-snug"
                        >
                          {toPersianDigits(post.title)}
                        </button>

                        <button
                          type="button"
                          onClick={() => onToggleReadLaterPost(post.id)}
                          className="p-1.5 rounded-md border border-[#CA8A04] bg-[#CA8A04]/15 text-[#A16207] dark:text-[#FACC15] shrink-0"
                          title={t('drawer.action.remove_bookmark')}
                        >
                          <Bookmark className="w-3.5 h-3.5 fill-current" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-[#64748B] pt-1">
                        <span>
                          {formatDateShort(entry.readLaterAddedAt || entry.lastReadAt)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenPost(post.id, resumePct >= 5 && resumePct < 95);
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#1E40AF] hover:bg-[#1E3A8A] text-white font-semibold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <PlayCircle className="w-3.5 h-3.5" />
                          <span>
                            {resumePct >= 5 && resumePct < 95
                              ? t('drawer.action.resume', { percent: resumePct })
                              : t('posts.card.read_more')}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              <LoadMoreButton
                hasMore={readLaterPagination.hasMore}
                remaining={readLaterPagination.remaining}
                onClick={readLaterPagination.loadMore}
                className="pt-2"
              />
            </div>
          )}

          {/* TAB 3: READER HIGHLIGHTS & NOTES */}
          {activeTab === 'notes' && (
            <div className="space-y-3">
              {notesList.length > 0 && (
                <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0] dark:border-[#1E293B]">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <Highlighter className="w-3.5 h-3.5 text-[#CA8A04] dark:text-[#EAB308]" />
                    <span>{t('drawer.tab.notes', { count: notesList.length })}</span>
                  </div>

                  <div className="relative" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setExportAllMenuOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-xs font-medium text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white transition-colors"
                      title={t('reader.notes.more_options')}
                    >
                      <MoreHorizontal className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8]" />
                      <span>{t('reader.notes.export_dropdown')}</span>
                    </button>

                    {exportAllMenuOpen && (
                      <div className="absolute left-0 top-full mt-1.5 z-50 w-52 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#111A2E] shadow-2xl p-1 text-xs space-y-1 font-sans-ui">
                        <button
                          type="button"
                          onClick={() => {
                            setExportAllMenuOpen(false);
                            exportNotesToPdf({
                              postTitle: 'یادداشت‌های شخصی خواننده',
                              notes: notesList,
                            });
                          }}
                          className="w-full px-2.5 py-2 rounded flex items-center gap-2 hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] text-[#0F172A] dark:text-[#F8FAFC] text-right transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8] shrink-0" />
                          <span>{t('reader.notes.export_pdf')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExportAllMenuOpen(false);
                            exportNotesToMarkdown({
                              postTitle: 'یادداشت‌های شخصی خواننده',
                              notes: notesList,
                            });
                          }}
                          className="w-full px-2.5 py-2 rounded flex items-center gap-2 hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] text-[#0F172A] dark:text-[#F8FAFC] text-right transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5 text-[#CA8A04] dark:text-[#EAB308] shrink-0" />
                          <span>{t('reader.notes.export_markdown')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {notesList.length === 0 ? (
                <div className="py-12 text-center space-y-2 text-xs text-[#64748B]">
                  <Highlighter className="w-6 h-6 mx-auto opacity-60" />
                  <p>{t('drawer.empty.notes')}</p>
                </div>
              ) : (
                notesPagination.visibleItems.map((note) => {
                  const post = posts.find((p) => p.id === note.postId);
                  const isEditing = editingNoteId === note.id;
                  const isMenuOpen = openNoteMenuId === note.id;
                  return (
                    <div
                      key={note.id}
                      className="p-3.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/70 dark:bg-[#111A2E] space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenPost(note.postId);
                          }}
                          className="text-right text-xs font-serif-display font-bold text-[#1E40AF] dark:text-[#38BDF8] hover:underline leading-snug"
                        >
                          {toPersianDigits(
                            post?.title || note.postTitle || t('app.new_post.default_type')
                          )}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNoteId(isEditing ? null : note.id);
                              setEditingNoteText(note.noteText || '');
                            }}
                            className="p-1 rounded text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
                            title={t('reader.note.edit')}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteReaderNote(note.id)}
                            className="p-1 rounded text-[#64748B] hover:text-red-600"
                            title={t('reader.note.delete')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <div className="relative" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => setOpenNoteMenuId(isMenuOpen ? null : note.id)}
                              className="p-1 rounded text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
                              title={t('reader.notes.more_options')}
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                            {isMenuOpen && (
                              <div className="absolute left-0 top-full mt-1 z-50 w-48 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#111A2E] shadow-2xl p-1 text-xs space-y-1 font-sans-ui">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenNoteMenuId(null);
                                    exportNotesToPdf({
                                      postTitle: post?.title || note.postTitle || 'یادداشت مطالعه',
                                      notes: [note],
                                    });
                                  }}
                                  className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] text-[#0F172A] dark:text-[#F8FAFC] text-right"
                                >
                                  <Printer className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8] shrink-0" />
                                  <span>{t('reader.notes.export_single_pdf')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenNoteMenuId(null);
                                    exportNotesToMarkdown({
                                      postTitle: post?.title || note.postTitle || 'یادداشت مطالعه',
                                      notes: [note],
                                    });
                                  }}
                                  className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] text-[#0F172A] dark:text-[#F8FAFC] text-right"
                                >
                                  <FileText className="w-3.5 h-3.5 text-[#CA8A04] dark:text-[#EAB308] shrink-0" />
                                  <span>{t('reader.notes.export_single_markdown')}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <blockquote className="p-2.5 rounded border-r-2 border-[#CA8A04] bg-[#EAB308]/12 dark:bg-[#EAB308]/15 text-xs font-serif-body text-[#0F172A] dark:text-[#F1F5F9] leading-relaxed">
                        «{toPersianDigits(note.selectedText)}»
                      </blockquote>

                      {isEditing ? (
                        <div className="space-y-2 pt-1">
                          <textarea
                            rows={3}
                            value={editingNoteText}
                            onChange={(e) => setEditingNoteText(e.target.value)}
                            placeholder={t('reader.selection.note_placeholder')}
                            className="w-full p-2.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-xs text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#1E40AF]"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingNoteId(null)}
                              className="px-2.5 py-1 rounded text-[11px] text-[#64748B] hover:text-[#0F172A]"
                            >
                              {t('common.cancel')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateReaderNote(note.id, editingNoteText);
                                setEditingNoteId(null);
                              }}
                              className="px-3 py-1 rounded bg-[#1E40AF] text-white text-[11px] font-semibold hover:bg-[#1E3A8A]"
                            >
                              {t('reader.selection.save_note')}
                            </button>
                          </div>
                        </div>
                      ) : note.noteText ? (
                        <div className="p-2.5 rounded-md bg-[#F8FAFC] dark:bg-[#0B111E] border border-[#E2E8F0] dark:border-[#1E293B] text-xs text-[#334155] dark:text-[#CBD5E1] space-y-1">
                          <div className="flex items-center gap-1 text-[10px] font-semibold text-[#1E40AF] dark:text-[#38BDF8]">
                            <MessageSquareText className="w-3 h-3" />
                            <span>{t('reader.note.hover_label')}:</span>
                          </div>
                          <p className="leading-relaxed whitespace-pre-wrap">
                            {toPersianDigits(note.noteText)}
                          </p>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(note.id);
                            setEditingNoteText('');
                          }}
                          className="text-[11px] text-[#64748B] hover:text-[#1E40AF] inline-flex items-center gap-1"
                        >
                          <MessageSquareText className="w-3 h-3" />
                          <span>+ {t('reader.selection.add_note')}</span>
                        </button>
                      )}

                      <div className="flex items-center justify-between text-[10px] text-[#64748B] pt-0.5">
                        <span>{formatDateTime(note.createdAt)}</span>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenPost(note.postId);
                          }}
                          className="text-[#1E40AF] dark:text-[#38BDF8] font-medium inline-flex items-center gap-1 hover:underline"
                        >
                          <span>{t('posts.card.read_more')}</span>
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              <LoadMoreButton
                hasMore={notesPagination.hasMore}
                remaining={notesPagination.remaining}
                onClick={notesPagination.loadMore}
                className="pt-2"
              />
            </div>
          )}

          {/* TAB 4: LIKED MONOGRAPHS */}
          {activeTab === 'liked' && (
            <div className="space-y-3">
              {likedItems.length === 0 ? (
                <div className="py-12 text-center space-y-2 text-xs text-[#64748B]">
                  <Heart className="w-6 h-6 mx-auto opacity-60" />
                  <p>{t('drawer.empty.liked')}</p>
                </div>
              ) : (
                likedPagination.visibleItems.map(({ entry, post }) => (
                  <div
                    key={post.id}
                    className="p-3.5 rounded-lg border border-[#1E40AF]/30 bg-[#F1F5F9]/70 dark:bg-[#111A2E] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenPost(post.id);
                        }}
                        className="text-right font-serif-display font-bold text-sm text-[#0F172A] dark:text-[#F8FAFC] hover:text-[#1E40AF] leading-snug"
                      >
                        {toPersianDigits(post.title)}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleLikePost(post.id)}
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-1.5 rounded-md border border-[#1E40AF] bg-[#1E40AF]/15 text-[#1E40AF] dark:text-[#38BDF8] shrink-0"
                        title={t('common.delete')}
                        aria-label={t('common.delete')}
                      >
                        <Heart className="w-4 h-4 fill-current" />
                      </button>
                    </div>
                    <div className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      {formatDurationFa(entry.totalDwellSeconds)} •{' '}
                      {t('posts.section.reading_progress', { percent: entry.maxScrollPct })}
                    </div>
                  </div>
                ))
              )}
              <LoadMoreButton
                hasMore={likedPagination.hasMore}
                remaining={likedPagination.remaining}
                onClick={likedPagination.loadMore}
                className="pt-2"
              />
            </div>
          )}

          {/* TAB 5: PREFERENCES */}
          {activeTab === 'preferences' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                <Sliders className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8]" />
                <span>{t('drawer.tab.settings')}</span>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] flex items-center justify-between">
                  <div className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                    {t('drawer.settings.theme_label')}
                  </div>
                  <button
                    type="button"
                    onClick={onToggleDarkMode}
                    className="px-3 py-1.5 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] font-semibold text-[#1E40AF] dark:text-[#38BDF8]"
                  >
                    {darkMode ? t('app.theme.dark') : t('app.theme.light')}
                  </button>
                </div>

                <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] flex items-center justify-between">
                  <div className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                    {t('tags.detail.text_direction')}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nextDir: TextDirection =
                        visitorProfile.preferences?.readerDirection === 'LTR' ? 'RTL' : 'LTR';
                      onUpdatePreferences({ readerDirection: nextDir });
                    }}
                    className="px-3 py-1.5 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E]  font-semibold text-[#1E40AF] dark:text-[#38BDF8]"
                  >
                    {visitorProfile.preferences?.readerDirection === 'LTR'
                      ? t('reader.direction_ltr')
                      : t('reader.direction_rtl')}
                  </button>
                </div>

                <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] flex items-center justify-between">
                  <div className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                    {t('reader.justify_on')}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const current = visitorProfile.preferences?.readerJustify ?? true;
                      onUpdatePreferences({ readerJustify: !current });
                    }}
                    className="px-3 py-1.5 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] font-semibold text-[#1E40AF] dark:text-[#38BDF8]"
                  >
                    {(visitorProfile.preferences?.readerJustify ?? true)
                      ? t('common.active')
                      : t('common.inactive')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Reset Action */}
        <div className="p-4 border-t border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/70 dark:bg-[#111A2E] flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={onResetProfile}
            className="inline-flex items-center gap-1.5 text-[#64748B] hover:text-red-600 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t('drawer.action.clear_history')}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A] font-medium"
          >
            {t('common.close')}
          </button>
        </div>
      </aside>
    </div>
    </Portal>
  );
};
