/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import {
  ArrowUp,
  BookOpen,
  Bookmark,
  FileText,
  Tags,
  Heart,
  Sliders,
  Laptop,
  Database,
  ShieldCheck,
  RotateCcw,
  Sun,
  Moon,
  Sparkles,
  Cloud,
  PenTool,
  FolderKanban,
  Users,
  Network,
  Compass,
} from 'lucide-react';
import type { UserRecord, VisitorProfile } from '../types/folio';
import { t, toPersianDigits } from '../lib/i18n';

export interface EditorialFooterProps {
  navigate: (url: string) => void;
  onOpenHistoryDrawer: (tab?: 'history' | 'read-later' | 'notes' | 'liked' | 'preferences') => void;
  onOpenTauriModal: () => void;
  onOpenTeamSyncModal: () => void;
  onOpenAccountModal: () => void;
  onResetProfile?: () => void;
  currentUser: UserRecord | null;
  canAccessEditor: boolean;
  canAccessAdmin: boolean;
  offlineModeActive: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  visitorProfile: VisitorProfile | null;
}

export const EditorialFooter: React.FC<EditorialFooterProps> = ({
  navigate,
  onOpenHistoryDrawer,
  onOpenTauriModal,
  onOpenTeamSyncModal,
  onOpenAccountModal,
  onResetProfile,
  currentUser,
  canAccessEditor,
  canAccessAdmin,
  offlineModeActive,
  darkMode,
  onToggleDarkMode,
  visitorProfile,
}) => {
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const readingHistoryCount = visitorProfile?.readingHistory?.length || 0;
  const readLaterCount = visitorProfile?.readLaterPostIds?.length || 0;
  const notesCount = visitorProfile?.notes?.length || 0;
  const likedCount = visitorProfile?.likedPostIds?.length || 0;

  return (
    <footer
      aria-label="پاورقی نشریه و دسترسی‌های سریع"
      className="border-t border-[#1E293B] dark:border-white/10 bg-[#0B111E] dark:bg-[#030712] text-[#94A3B8] font-sans-ui transition-colors duration-200"
    >
      <div className="max-w-6xl mx-auto px-6 sm:px-8 py-12 lg:py-16 space-y-12">
        {/* ========================================================================
            TOP BRAND & STATUS ROW
            ======================================================================== */}
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 pb-8 border-b border-[#1E293B]/80 dark:border-white/10">
          <div className="space-y-2 max-w-xl">
            <div className="flex items-center gap-3">
              <span className="font-serif-display text-2xl font-bold text-white tracking-tight">
                {t('app.brand.name')}
              </span>
              <span className="h-4 w-px bg-white/20" aria-hidden="true" />
              <span className="text-xs font-medium text-[#CBD5E1]">
                {t('app.brand.tagline')}
              </span>
            </div>
            <p className="text-xs text-[#94A3B8] leading-relaxed">
              {t('app.brand.description')}
            </p>
          </div>

          {/* Quick interactive utility badges */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* Offline Engine status badge */}
            <button
              type="button"
              onClick={onOpenTauriModal}
              title={offlineModeActive ? t('app.footer.local_mode_badge') : t('app.footer.online_mode_badge')}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium bg-white/5 border border-white/10 hover:border-white/20 text-[#CBD5E1] hover:text-white transition-colors"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  offlineModeActive ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'
                }`}
                aria-hidden="true"
              />
              <Database className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>
                {offlineModeActive ? t('app.footer.local_mode_badge') : t('app.footer.online_mode_badge')}
              </span>
            </button>

            {/* Quick Dark / Light mode toggle */}
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium bg-white/5 border border-white/10 hover:border-white/20 text-[#CBD5E1] hover:text-white transition-colors"
              title={darkMode ? t('app.theme.light') : t('app.theme.dark')}
              aria-label={darkMode ? t('app.theme.light') : t('app.theme.dark')}
            >
              {darkMode ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-300" />
                  <span>{t('app.theme.light')}</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span>{t('app.theme.dark')}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* ========================================================================
            FOUR COLUMN NAVIGATION GRID
            ======================================================================== */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-10 lg:gap-8">
          {/* Column 1: Monographs & Taxonomy */}
          <div className="space-y-4">
            <h3 className="font-serif-display text-sm font-semibold text-white tracking-wide flex items-center gap-2">
              <Compass className="w-4 h-4 text-[#38BDF8]" />
              {t('app.footer.col_monographs')}
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <a
                  href="/posts"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/posts');
                  }}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5"
                >
                  <FileText className="w-3.5 h-3.5 text-[#64748B]" />
                  {t('app.footer.all_posts')}
                </a>
              </li>
              <li>
                <a
                  href="/tags"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/tags');
                  }}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5"
                >
                  <Tags className="w-3.5 h-3.5 text-[#64748B]" />
                  {t('app.footer.all_tags')}
                </a>
              </li>
              <li>
                <a
                  href="/tags"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/tags');
                  }}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5"
                >
                  <Network className="w-3.5 h-3.5 text-[#64748B]" />
                  {t('app.footer.graph_view')}
                </a>
              </li>
              <li>
                <a
                  href="/posts"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/posts');
                  }}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#64748B]" />
                  {t('app.footer.featured_posts')}
                </a>
              </li>
            </ul>
          </div>

          {/* Column 2: Personal Library & Reader Desk */}
          <div className="space-y-4">
            <h3 className="font-serif-display text-sm font-semibold text-white tracking-wide flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#38BDF8]" />
              {t('app.footer.col_library')}
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <button
                  type="button"
                  onClick={() => onOpenHistoryDrawer('history')}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[#64748B]" />
                  <span className="flex-1">{t('app.footer.reading_history')}</span>
                  {readingHistoryCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-white/10 text-[10px] text-[#CBD5E1]">
                      {toPersianDigits(readingHistoryCount)}
                    </span>
                  )}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onOpenHistoryDrawer('read-later')}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#64748B]" />
                  <span className="flex-1">{t('app.footer.read_later')}</span>
                  {readLaterCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-white/10 text-[10px] text-[#CBD5E1]">
                      {toPersianDigits(readLaterCount)}
                    </span>
                  )}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onOpenHistoryDrawer('notes')}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                >
                  <FileText className="w-3.5 h-3.5 text-[#64748B]" />
                  <span className="flex-1">{t('app.footer.my_notes')}</span>
                  {notesCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-white/10 text-[10px] text-[#CBD5E1]">
                      {toPersianDigits(notesCount)}
                    </span>
                  )}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onOpenHistoryDrawer('liked')}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                >
                  <Heart className="w-3.5 h-3.5 text-[#64748B]" />
                  <span className="flex-1">{t('app.footer.liked_posts')}</span>
                  {likedCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-white/10 text-[10px] text-[#CBD5E1]">
                      {toPersianDigits(likedCount)}
                    </span>
                  )}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onOpenHistoryDrawer('preferences')}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                >
                  <Sliders className="w-3.5 h-3.5 text-[#64748B]" />
                  <span>{t('app.footer.reader_preferences')}</span>
                </button>
              </li>
            </ul>
          </div>

          {/* Column 3: Editorial Studio & Staff */}
          <div className="space-y-4">
            <h3 className="font-serif-display text-sm font-semibold text-white tracking-wide flex items-center gap-2">
              <PenTool className="w-4 h-4 text-[#38BDF8]" />
              {t('app.footer.col_editorial')}
            </h3>
            <ul className="space-y-2 text-xs">
              {canAccessEditor && (
                <>
                  <li>
                    <a
                      href="/editor"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/editor');
                      }}
                      className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5"
                    >
                      <PenTool className="w-3.5 h-3.5 text-[#64748B]" />
                      {t('app.footer.editor_studio')}
                    </a>
                  </li>
                  <li>
                    <a
                      href="/editor/files"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/editor/files');
                      }}
                      className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5"
                    >
                      <FolderKanban className="w-3.5 h-3.5 text-[#64748B]" />
                      {t('app.footer.media_archive')}
                    </a>
                  </li>
                </>
              )}

              {canAccessAdmin && (
                <li>
                  <a
                    href="/admin/users"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate('/admin/users');
                    }}
                    className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-[#38BDF8]"
                  >
                    <Users className="w-3.5 h-3.5 text-[#38BDF8]" />
                    {t('app.footer.admin_panel')}
                  </a>
                </li>
              )}

              <li>
                <button
                  type="button"
                  onClick={onOpenTeamSyncModal}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                >
                  <Cloud className="w-3.5 h-3.5 text-[#64748B]" />
                  <span>{t('app.footer.team_sync')}</span>
                </button>
              </li>

              {!currentUser ? (
                <>
                  <li>
                    <button
                      type="button"
                      onClick={onOpenAccountModal}
                      className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                    >
                      <Users className="w-3.5 h-3.5 text-[#64748B]" />
                      <span>{t('app.footer.login')}</span>
                    </button>
                  </li>
                  <li>
                    <a
                      href="/auth"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/auth');
                      }}
                      className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5"
                    >
                      <PenTool className="w-3.5 h-3.5 text-[#64748B]" />
                      {t('app.nav.staff_login')}
                    </a>
                  </li>
                </>
              ) : (
                <li className="pt-1 text-[11px] text-[#64748B]">
                  {currentUser.displayName || currentUser.username} ({currentUser.role})
                </li>
              )}
            </ul>
          </div>

          {/* Column 4: Platform, SQLite Engine & Privacy */}
          <div className="space-y-4">
            <h3 className="font-serif-display text-sm font-semibold text-white tracking-wide flex items-center gap-2">
              <Laptop className="w-4 h-4 text-[#38BDF8]" />
              {t('app.footer.col_platform')}
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <button
                  type="button"
                  onClick={onOpenTauriModal}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                >
                  <Laptop className="w-3.5 h-3.5 text-[#64748B]" />
                  <span>{t('app.footer.desktop_export')}</span>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenTauriModal}
                  className="hover:text-white hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full"
                >
                  <Database className="w-3.5 h-3.5 text-[#64748B]" />
                  <span>{t('app.footer.sqlite_engine')}</span>
                </button>
              </li>
              <li className="inline-flex items-center gap-2 py-0.5 text-[#64748B]">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>{t('app.footer.privacy_shield')}</span>
              </li>
              {onResetProfile && (
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('آیا از بازنشانی داده‌های موقت و حافظه محلی اطمینان دارید؟')) {
                        onResetProfile();
                      }
                    }}
                    className="hover:text-amber-400 hover:-translate-x-1 transition-all duration-150 inline-flex items-center gap-2 py-0.5 text-right w-full text-[#64748B]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t('app.footer.reset_cache')}</span>
                  </button>
                </li>
              )}
            </ul>
          </div>
        </div>

        {/* ========================================================================
            BOTTOM BAR & COLOPHON
            ======================================================================== */}
        <div className="pt-8 border-t border-[#1E293B]/80 dark:border-white/10 flex flex-col md:flex-row items-center justify-between gap-4 text-[11px] text-[#64748B]">
          <div className="space-y-1 text-center md:text-right">
            <div>
              {t('app.brand.name')} — {t('app.footer.colophon_rights')}{' '}
              <span className="text-[#94A3B8]">{t('app.footer.colophon_license')}</span>
            </div>
            <div>
              {t('app.footer.typography_credit')}
            </div>
          </div>

          {/* Smooth back to top button */}
          <button
            type="button"
            onClick={scrollToTop}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 hover:border-white/20 text-[#CBD5E1] hover:text-white transition-all text-xs font-medium shrink-0 group"
            title={t('app.footer.back_to_top')}
          >
            <span>{t('app.footer.back_to_top')}</span>
            <ArrowUp className="w-3.5 h-3.5 group-hover:-translate-y-0.5 transition-transform" />
          </button>
        </div>
      </div>
    </footer>
  );
};
