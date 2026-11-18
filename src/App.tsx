/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { BookMarked, Moon, Sun, MonitorSmartphone } from 'lucide-react';
import type {
  FieldDefinition,
  PostRecord,
  TagRecord,
  UserRecord,
  VisitorPreferences,
  VisitorProfile,
} from './types/folio';
import {
  GuestPostsIndexView,
  GuestPostDetailLoader,
} from './components/GuestPublicationViews';
import {
  TagsDirectoryView,
  TagSynthesizedArticleView,
} from './components/TagPagesViews';
import {
  EditorDashboardView,
  EditorFilesView,
} from './components/EditorDashboardAndFiles';
import { StaffPostEditorLoader } from './components/StaffPostEditorLoader';
import { ObsidianImportModal } from './components/ObsidianImportModal';
import {
  AuthLoginView,
  AdminDashboardView,
} from './components/AdminAndAuthViews';
import {
  PersistentCookieBanner,
  ReaderAccountMergeModal,
  ReaderHistoryDrawer,
} from './components/CookieBannerAndHistoryDrawer';
import { TauriOfflineModal } from './components/TauriOfflineModal';
import { TeamServerSyncModal } from './components/TeamServerSyncModal';
import {
  getDefaultLocalVaultOwner,
  isOfflineEngineActive,
} from './lib/offlineEngine';
import {
  apiFetch,
  clearAuthToken,
  getOrCreateVisitorCookieHash,
  setAuthToken,
  trackVisitorEvent,
  VISITOR_COOKIE_NAME,
  writeBrowserCookie,
} from './lib/utils';
import { fetchPostSummaries } from './lib/postsApi';
import { t, toPersianDigits } from './lib/i18n';

interface RouteState {
  pathname: string;
  searchParams: URLSearchParams;
}

function getCurrentRoute(): RouteState {
  const pathname = window.location.pathname === '/' ? '/posts' : window.location.pathname;
  const searchParams = new URLSearchParams(window.location.search);
  return { pathname, searchParams };
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(getCurrentRoute);
  const [currentUser, setCurrentUser] = useState<UserRecord | null>(null);
  const [authChecked, setAuthChecked] = useState<boolean>(false);

  const [posts, setPosts] = useState<PostRecord[]>([]);
  const [postsLoading, setPostsLoading] = useState<boolean>(false);
  const [readerPostCache, setReaderPostCache] = useState<Record<string, PostRecord>>({});
  const lastFullPostsFetchRef = useRef<string | null>(null);
  const [fieldDefinitions, setFieldDefinitions] = useState<FieldDefinition[]>([]);
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [obsidianModalOpen, setObsidianModalOpen] = useState<boolean>(false);
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [visitorProfile, setVisitorProfile] = useState<VisitorProfile | null>(null);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState<boolean>(false);
  const [historyDrawerTab, setHistoryDrawerTab] = useState<
    'history' | 'read-later' | 'notes' | 'liked' | 'preferences'
  >('history');
  const [accountMergeModalOpen, setAccountMergeModalOpen] = useState<boolean>(false);
  const [pendingLikePostId, setPendingLikePostId] = useState<string | null>(null);
  const [pendingReadLaterPostId, setPendingReadLaterPostId] = useState<string | null>(null);
  const [tauriModalOpen, setTauriModalOpen] = useState<boolean>(false);
  const [teamSyncModalOpen, setTeamSyncModalOpen] = useState<boolean>(false);
  const [offlineModeActive, setOfflineModeActive] = useState<boolean>(isOfflineEngineActive);

  const navigate = useCallback((url: string) => {
    window.history.pushState({}, '', url);
    setRoute(getCurrentRoute());
  }, []);

  useEffect(() => {
    getOrCreateVisitorCookieHash();
    const handlePopState = () => setRoute(getCurrentRoute());
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  const fetchAllData = useCallback(async () => {
    try {
      const meRes = await apiFetch('/api/auth/me');
      let meUser: UserRecord | null = null;
      if (meRes.ok) {
        const meData = await meRes.json();
        meUser = meData.user || null;
        setCurrentUser(meUser);
      }

      // Guest and editor feeds load their own pages. Only the admin dashboard
      // still needs the full archive during Phase 2; tag routes fetch it on
      // demand in the route effect below.
      const needsFullPosts = Boolean(
        meUser &&
          meUser.role === 'ADMIN' &&
          window.location.pathname.startsWith('/admin')
      );

      if (needsFullPosts) {
        lastFullPostsFetchRef.current = `${window.location.pathname}${window.location.search}`;
        setPostsLoading(true);
      }

      const [fieldsRes, visitorRes, postsRes] = await Promise.all([
        apiFetch('/api/fields'),
        apiFetch('/api/visitor/profile'),
        needsFullPosts ? apiFetch('/api/posts') : Promise.resolve(null),
      ]);

      if (fieldsRes.ok) {
        const fieldsData = await fieldsRes.json();
        setFieldDefinitions(fieldsData.fields || []);
        setTags(fieldsData.tags || []);
      }
      if (postsRes && postsRes.ok) {
        const postsData = await postsRes.json();
        setPosts(postsData.posts || []);
      } else if (!needsFullPosts) {
        setPosts([]);
      }
      if (visitorRes.ok) {
        const visitorData = await visitorRes.json();
        if (visitorData.profile) {
          setVisitorProfile(visitorData.profile);
          if (visitorData.profile.preferences?.darkMode !== undefined) {
            setDarkMode(Boolean(visitorData.profile.preferences.darkMode));
          }
        }
      }
    } finally {
      setPostsLoading(false);
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    fetchAllData();
  }, [fetchAllData]);

  useEffect(() => {
    const handleOfflineChanged = () => {
      setOfflineModeActive(isOfflineEngineActive());
      fetchAllData();
    };
    window.addEventListener('folio-offline-mode-changed', handleOfflineChanged);
    return () => window.removeEventListener('folio-offline-mode-changed', handleOfflineChanged);
  }, [fetchAllData]);

  // Guests no longer hold the full corpus, so reader UI (drawer, pending-like
  // modal) resolves only the summaries it actually needs.
  const ensureReaderPosts = useCallback(
    async (ids: string[]) => {
      const missing = Array.from(new Set(ids.filter(Boolean))).filter(
        (id) => !readerPostCache[id]
      );
      if (missing.length === 0) return;
      try {
        const fetched = await fetchPostSummaries(missing);
        if (fetched.length === 0) return;
        setReaderPostCache((previous) => {
          const next = { ...previous };
          for (const post of fetched) next[post.id] = post;
          return next;
        });
      } catch {
        // Keep whatever summaries are already cached.
      }
    },
    [readerPostCache]
  );

  const postsForReader = useMemo(() => {
    const isStaff = Boolean(
      currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'EDITOR')
    );
    if (isStaff && posts.length > 0) return posts;
    return Object.values(readerPostCache);
  }, [currentUser, posts, readerPostCache]);

  useEffect(() => {
    if (!historyDrawerOpen) return;
    const ids = new Set<string>();
    for (const entry of visitorProfile?.readingHistory || []) ids.add(entry.postId);
    for (const id of visitorProfile?.readLaterPostIds || []) ids.add(id);
    for (const note of visitorProfile?.notes || []) ids.add(note.postId);
    if (ids.size > 0) void ensureReaderPosts(Array.from(ids));
  }, [historyDrawerOpen, visitorProfile, ensureReaderPosts]);

  const handleAcceptCookieConsent = useCallback(async () => {
    const res = await apiFetch('/api/visitor/consent', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      if (data.profile) setVisitorProfile(data.profile);
    }
  }, []);

  const handleUpdateVisitorPreferences = useCallback(
    async (prefs: Partial<VisitorPreferences>) => {
      const res = await apiFetch('/api/visitor/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences: prefs }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.profile) setVisitorProfile(data.profile);
      }
    },
    []
  );

  const handleToggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      handleUpdateVisitorPreferences({ darkMode: next });
      return next;
    });
  }, [handleUpdateVisitorPreferences]);

  const handleDirectCookieLike = useCallback(async (postId: string) => {
    const res = await apiFetch('/api/visitor/like', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postId }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.profile) setVisitorProfile(data.profile);
    }
  }, []);

  const handleDirectCookieReadLater = useCallback(async (postId: string) => {
    const res = await apiFetch('/api/visitor/read-later', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postId }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.profile) setVisitorProfile(data.profile);
    }
  }, []);

  const handleToggleLikePost = useCallback(
    async (postId: string) => {
      if (!currentUser) {
        void ensureReaderPosts([postId]);
        setPendingLikePostId(postId);
        setPendingReadLaterPostId(null);
        setAccountMergeModalOpen(true);
        return;
      }
      await handleDirectCookieLike(postId);
    },
    [currentUser, ensureReaderPosts, handleDirectCookieLike]
  );

  const handleToggleReadLaterPost = useCallback(
    async (postId: string) => {
      await handleDirectCookieReadLater(postId);
    },
    [handleDirectCookieReadLater]
  );

  const handleRegisterReaderAndMerge = useCallback(
    async (payload: {
      username: string;
      displayName: string;
      password: string;
      pendingLikePostId?: string;
      pendingReadLaterPostId?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await apiFetch('/api/auth/register-reader', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          return { ok: false, error: data.error || t('app.auth.error_register') };
        }
        if (data.token) {
          setAuthToken(data.token);
        }
        if (data.mergedCookieHash) {
          writeBrowserCookie(VISITOR_COOKIE_NAME, data.mergedCookieHash);
          try {
            localStorage.setItem(VISITOR_COOKIE_NAME, data.mergedCookieHash);
          } catch {
            // ignore
          }
        }
        if (data.user) {
          setCurrentUser(data.user);
        }
        if (data.profile) {
          setVisitorProfile(data.profile);
        }
        setPendingLikePostId(null);
        setPendingReadLaterPostId(null);
        return { ok: true };
      } catch {
        return { ok: false, error: t('app.auth.error_server') };
      }
    },
    []
  );

  const handleLoginReaderAndMerge = useCallback(
    async (payload: {
      username: string;
      password: string;
      pendingLikePostId?: string;
      pendingReadLaterPostId?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await apiFetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          return { ok: false, error: data.error || t('app.auth.error_login') };
        }
        if (data.token) {
          setAuthToken(data.token);
        }
        if (data.mergedCookieHash) {
          writeBrowserCookie(VISITOR_COOKIE_NAME, data.mergedCookieHash);
          try {
            localStorage.setItem(VISITOR_COOKIE_NAME, data.mergedCookieHash);
          } catch {
            // ignore
          }
        }
        if (data.user) {
          setCurrentUser(data.user);
        }
        if (data.profile) {
          setVisitorProfile(data.profile);
        }
        setPendingLikePostId(null);
        setPendingReadLaterPostId(null);
        return { ok: true };
      } catch {
        return { ok: false, error: t('app.auth.error_server') };
      }
    },
    []
  );

  const handleCreateReaderNote = useCallback(
    async (postId: string, selectedText: string, noteText: string) => {
      const res = await apiFetch('/api/visitor/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId, selectedText, noteText }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.profile) setVisitorProfile(data.profile);
      }
    },
    []
  );

  const handleUpdateReaderNote = useCallback(async (noteId: string, noteText: string) => {
    const res = await apiFetch(`/api/visitor/notes/${noteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ noteText }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.profile) setVisitorProfile(data.profile);
    }
  }, []);

  const handleDeleteReaderNote = useCallback(async (noteId: string) => {
    const res = await apiFetch(`/api/visitor/notes/${noteId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = await res.json();
      if (data.profile) setVisitorProfile(data.profile);
    }
  }, []);

  const handleRecordReadingProgress = useCallback(
    async (
      postId: string,
      dwellSecondsDelta: number,
      scrollPct: number,
      incrementView = false
    ) => {
      const res = await apiFetch('/api/visitor/reading-progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postId,
          dwellSecondsDelta,
          scrollPct,
          incrementView,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.profile) setVisitorProfile(data.profile);
      }
    },
    []
  );

  const handleResetVisitorProfile = useCallback(async () => {
    const res = await apiFetch('/api/visitor/reset', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      if (data.profile) setVisitorProfile(data.profile);
    }
  }, []);

  useEffect(() => {
    const isTagRoute =
      route.pathname === '/tags' || route.pathname.startsWith('/tags/');
    const isAdmin =
      Boolean(currentUser && currentUser.role === 'ADMIN');
    const isAdminRoute = route.pathname.startsWith('/admin');
    const isEditorRoute =
      route.pathname === '/editor' || route.pathname.startsWith('/editor/');
    const needsFullArchive =
      isTagRoute ||
      (isAdmin && isAdminRoute) ||
      (offlineModeActive && !isEditorRoute);

    if (!needsFullArchive) return;

    const routeKey = `${route.pathname}${route.searchParams.toString() ? `?${route.searchParams.toString()}` : ''}`;
    if (lastFullPostsFetchRef.current === routeKey) return;
    lastFullPostsFetchRef.current = routeKey;

    let cancelled = false;
    setPostsLoading(true);
    apiFetch('/api/posts')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.posts) setPosts(d.posts);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPostsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    route.pathname,
    route.searchParams.toString(),
    currentUser,
    offlineModeActive,
  ]);

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    clearAuthToken();
    setCurrentUser(null);
    await fetchAllData();
    navigate('/posts');
  };

  const handleCreateNewPost = async () => {
    const res = await apiFetch('/api/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: t('app.new_post.default_title'),
        coverImage: '/src/assets/images/cool_editorial_library_archive_1794840018426.jpg',
        status: 'DRAFT',
        direction: 'RTL',
        justifyParagraphs: true,
        contentBlocks: [
          {
            id: `blk-${Date.now()}`,
            type: 'paragraph',
            content: t('app.new_post.default_paragraph'),
            direction: 'RTL',
            justify: true,
          },
        ],
        rawMarkdown: t('app.new_post.default_markdown'),
        fields: {
          subtitle: t('app.new_post.default_subtitle'),
          type: t('app.new_post.default_type'),
          subSubtitle: t('app.new_post.default_subsubtitle'),
          abstract: t('app.new_post.default_abstract'),
          description: t('app.new_post.default_abstract'),
          resources: t('app.new_post.default_resources'),
          readingTime: 4,
          issueDate: new Date().toISOString().slice(0, 10),
        },
        tags: [t('app.new_post.tag_monograph'), t('app.new_post.tag_architecture')],
      }),
    });

    if (res.ok) {
      const { post } = await res.json();
      setPosts((prev) => [post, ...prev]);
      navigate(`/editor?id=${post.id}`);
    }
  };

  const handleDeletePost = async (postId: string) => {
    const res = await apiFetch(`/api/posts/${postId}`, { method: 'DELETE' });
    if (res.ok) {
      setPosts((prev) => prev.filter((p) => p.id !== postId));
    }
    return res.ok;
  };

  const handleSubmitPostForReview = async (postId: string) => {
    const res = await apiFetch(`/api/posts/${postId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'PENDING_REVIEW' }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.post) {
        setPosts((prev) => prev.map((p) => (p.id === data.post.id ? data.post : p)));
      }
    }
    return res.ok;
  };

  // Production Role-Gating Flags
  const canAccessEditor = Boolean(
    offlineModeActive ||
      (currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'EDITOR'))
  );
  const canAccessAdmin = Boolean(currentUser && currentUser.role === 'ADMIN');

  const libraryItemsCount =
    (visitorProfile?.notes?.length || 0) + (visitorProfile?.readLaterPostIds?.length || 0);

  const renderMainViewport = () => {
    if (!authChecked) {
      return (
        <div className="max-w-6xl mx-auto px-6 py-16 text-center text-xs text-[#64748B] dark:text-[#94A3B8] font-sans-ui">
          {t('common.loading_archive')}
        </div>
      );
    }

    // 1. /auth — Login Page
    if (route.pathname === '/auth') {
      return (
        <AuthLoginView
          onLoginSuccess={async (user) => {
            setCurrentUser(user);
            await fetchAllData();
            navigate(user.role === 'READER' ? '/posts' : '/editor');
          }}
          onOpenTeamSyncModal={() => setTeamSyncModalOpen(true)}
        />
      );
    }

    // 2. Protected /editor, /editor?id=..., /editor/files
    if (route.pathname.startsWith('/editor')) {
      const effectiveEditorUser =
        offlineModeActive && (!currentUser || currentUser.role === 'READER')
          ? getDefaultLocalVaultOwner(visitorProfile?.cookieHash || 'fl_local_offline')
          : currentUser;

      if (!effectiveEditorUser || effectiveEditorUser.role === 'READER') {
        return (
          <AuthLoginView
            onLoginSuccess={async (user) => {
              setCurrentUser(user);
              await fetchAllData();
              navigate(
                user.role === 'READER'
                  ? '/posts'
                  : route.pathname +
                      (route.searchParams.toString() ? `?${route.searchParams.toString()}` : '')
              );
            }}
            onOpenTeamSyncModal={() => setTeamSyncModalOpen(true)}
          />
        );
      }

      if (route.pathname === '/editor/files') {
        return (
          <EditorFilesView
            onBackToEditor={() => navigate('/editor')}
            onOpenPost={(postId) => navigate(`/editor?id=${postId}`)}
          />
        );
      }

      const editingPostId = route.searchParams.get('id');
      if (editingPostId) {
        return (
          <StaffPostEditorLoader
            key={editingPostId}
            postIdOrSlug={editingPostId}
            fieldDefinitions={fieldDefinitions}
            availableTags={tags}
            currentUser={effectiveEditorUser}
            offlineModeActive={offlineModeActive}
            onBackToDashboard={() => navigate('/editor')}
            onNavigatePost={(postId) => navigate(`/posts/${postId}`)}
          />
        );
      }

      return (
        <EditorDashboardView
          fieldDefinitions={fieldDefinitions}
          currentUser={effectiveEditorUser}
          offlineModeActive={offlineModeActive}
          onOpenEditor={(postId) => navigate(`/editor?id=${postId}`)}
          onPreviewPost={(postId) => navigate(`/posts/${postId}`)}
          onCreateNewPost={handleCreateNewPost}
          onOpenObsidianModal={() => setObsidianModalOpen(true)}
          onOpenTeamSyncModal={() => setTeamSyncModalOpen(true)}
          onSubmitPostForReview={handleSubmitPostForReview}
          onDeletePost={handleDeletePost}
          onNavigateFiles={() => navigate('/editor/files')}
        />
      );
    }

    // 3. Protected /admin/users (Admin Only)
    if (route.pathname.startsWith('/admin')) {
      if (!currentUser) {
        return (
          <AuthLoginView
            onLoginSuccess={async (user) => {
              setCurrentUser(user);
              await fetchAllData();
              navigate('/admin/users');
            }}
            onOpenTeamSyncModal={() => setTeamSyncModalOpen(true)}
          />
        );
      }
      if (currentUser.role !== 'ADMIN') {
        return (
          <div className="max-w-xl mx-auto px-6 py-20 text-center space-y-4 font-sans-ui">
            <h1 className="text-2xl font-serif-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              {t('app.admin_required.title')}
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
              {t('app.admin_required.desc')}
            </p>
            <button
              type="button"
              onClick={() => navigate('/editor')}
              className="px-4 py-2 rounded-lg bg-[#1E40AF] text-white text-xs font-medium hover:bg-[#1E3A8A] transition-colors"
            >
              {t('app.admin_required.back')}
            </button>
          </div>
        );
      }

      return (
        <AdminDashboardView
          currentUser={currentUser}
          fieldDefinitions={fieldDefinitions}
          tags={tags}
          onRefreshSchema={fetchAllData}
          onOpenEditor={(postId) => navigate(`/editor?id=${postId}`)}
          onPreviewPost={(postId) => navigate(`/posts/${postId}`)}
        />
      );
    }

    if (
      (route.pathname === '/tags' || route.pathname.startsWith('/tags/')) &&
      postsLoading &&
      posts.length === 0
    ) {
      return (
        <div className="max-w-6xl mx-auto px-6 py-16 text-center text-xs text-[#64748B] dark:text-[#94A3B8] font-sans-ui">
          {t('common.loading_archive')}
        </div>
      );
    }

    // 4. Synthesized Tag Monograph View: /tags/:tag
    if (route.pathname.startsWith('/tags/')) {
      const tagName = decodeURIComponent(route.pathname.replace('/tags/', ''));
      return (
        <TagSynthesizedArticleView
          key={tagName}
          tagNameOrSlug={tagName}
          posts={posts}
          tags={tags}
          isAdmin={currentUser?.role === 'ADMIN'}
          onBackToTags={() => navigate('/tags')}
          onBackToPosts={() => navigate('/posts')}
          onOpenPost={(postId) => navigate(`/posts/${postId}`)}
          onOpenTag={(nextTagName) => {
            trackVisitorEvent({
              category: 'FEATURE_USE',
              action: 'tag_article_view',
              targetId: nextTagName,
              metadata: { tag: nextTagName },
            });
            navigate(`/tags/${encodeURIComponent(nextTagName)}`);
          }}
          onTagUpdated={fetchAllData}
        />
      );
    }

    // 5. Tags Glossary Directory View: /tags
    if (route.pathname === '/tags') {
      return (
        <TagsDirectoryView
          posts={posts}
          tags={tags}
          onOpenTag={(tagName) => {
            trackVisitorEvent({
              category: 'FEATURE_USE',
              action: 'tag_article_view',
              targetId: tagName,
              metadata: { tag: tagName },
            });
            navigate(`/tags/${encodeURIComponent(tagName)}`);
          }}
          onBackToPosts={() => navigate('/posts')}
        />
      );
    }

    // 6. Guest Reader Detail View: /posts/:idOrSlug
    if (route.pathname.startsWith('/posts/')) {
      const postIdOrSlug = decodeURIComponent(route.pathname.replace('/posts/', ''));
      return (
        <GuestPostDetailLoader
          key={postIdOrSlug}
          postIdOrSlug={postIdOrSlug}
          fieldDefinitions={fieldDefinitions}
          canEdit={canAccessEditor}
          visitorProfile={visitorProfile}
          autoResumeOnMount={route.searchParams.get('resume') === '1'}
          onToggleLikePost={handleToggleLikePost}
          onToggleReadLaterPost={handleToggleReadLaterPost}
          onCreateReaderNote={handleCreateReaderNote}
          onUpdateReaderNote={handleUpdateReaderNote}
          onDeleteReaderNote={handleDeleteReaderNote}
          onOpenNotesDrawer={() => setHistoryDrawerOpen(true)}
          onRecordReadingProgress={handleRecordReadingProgress}
          onUpdateVisitorPreferences={handleUpdateVisitorPreferences}
          onBack={() => navigate('/posts')}
          onNavigatePost={(id) => navigate(`/posts/${id}`)}
          onEditPost={(id) => navigate(`/editor?id=${id}`)}
          onOpenTag={(tagName) => {
            trackVisitorEvent({
              category: 'FEATURE_USE',
              action: 'tag_article_view',
              targetId: tagName,
              metadata: { tag: tagName },
            });
            navigate(`/tags/${encodeURIComponent(tagName)}`);
          }}
        />
      );
    }

    // 7. Default Guest Magazine Index View: /posts
    return (
      <GuestPostsIndexView
        fieldDefinitions={fieldDefinitions}
        tags={tags}
        visitorProfile={visitorProfile}
        onToggleLikePost={handleToggleLikePost}
        onToggleReadLaterPost={handleToggleReadLaterPost}
        onOpenHistoryDrawer={() => setHistoryDrawerOpen(true)}
        onOpenPost={(postId, resume) =>
          navigate(resume ? `/posts/${postId}?resume=1` : `/posts/${postId}`)
        }
        onOpenTag={(tagName) => {
          trackVisitorEvent({
            category: 'FEATURE_USE',
            action: 'tag_article_view',
            targetId: tagName,
            metadata: { tag: tagName },
          });
          navigate(`/tags/${encodeURIComponent(tagName)}`);
        }}
        onOpenTagsDirectory={() => navigate('/tags')}
      />
    );
  };

  return (
    <div
      className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#0B111E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors"
      dir="rtl"
    >
      {/* ROLE-GATED COOL EDITORIAL TOP BAR */}
      <header className="flex items-center justify-between gap-6 px-6 h-[68px] border-b border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC]/95 dark:bg-[#0B111E]/95 backdrop-blur-sm sticky top-0 z-30">
        {/* Zone 1: Editorial Wordmark */}
        <div className="flex items-center gap-3.5 shrink-0">
          <a
            href="/posts"
            onClick={(e) => {
              e.preventDefault();
              navigate('/posts');
            }}
            className="flex items-center gap-3 group"
          >
            <img
              src="/logo.svg"
              alt="Folio Logo"
              className="w-9 h-9 shrink-0 transition-transform group-hover:scale-105"
            />
            <span className="text-2xl font-serif-display font-black tracking-tight text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
              {t('app.brand.name')}
            </span>
          </a>
          <span className="hidden sm:inline-block text-xs font-serif-display text-[#1E40AF] dark:text-[#38BDF8] font-semibold">
            {t('app.brand.tagline')}
          </span>
        </div>

        {/* Zone 2: Role-Gated Navigation Links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#64748B] dark:text-[#94A3B8] font-sans-ui">
          <a
            href="/posts"
            onClick={(e) => {
              e.preventDefault();
              navigate('/posts');
            }}
            className={`hover:text-[#0F172A] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              route.pathname.startsWith('/posts')
                ? 'text-[#1E40AF] dark:text-[#38BDF8] font-bold underline underline-offset-8 decoration-2'
                : ''
            }`}
          >
            {t('app.nav.posts')}
          </a>

          <a
            href="/tags"
            onClick={(e) => {
              e.preventDefault();
              navigate('/tags');
            }}
            className={`hover:text-[#0F172A] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              route.pathname.startsWith('/tags')
                ? 'text-[#1E40AF] dark:text-[#38BDF8] font-bold underline underline-offset-8 decoration-2'
                : ''
            }`}
          >
            {t('app.nav.tags')}
          </a>

          <button
            type="button"
            onClick={() => setHistoryDrawerOpen(true)}
            className="inline-flex items-center gap-1.5 hover:text-[#0F172A] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <BookMarked className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8]" />
            <span>{t('app.nav.library')}</span>
            {libraryItemsCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-[#1E40AF]/10 dark:bg-[#38BDF8]/15 text-[#1E40AF] dark:text-[#38BDF8] font-bold">
                {toPersianDigits(libraryItemsCount)}
              </span>
            )}
          </button>

          {canAccessEditor && (
            <a
              href="/editor"
              onClick={(e) => {
                e.preventDefault();
                navigate('/editor');
              }}
              className={`hover:text-[#0F172A] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                route.pathname.startsWith('/editor')
                  ? 'text-[#1E40AF] dark:text-[#38BDF8] font-bold underline underline-offset-8 decoration-2'
                  : ''
              }`}
            >
              {t('app.nav.editor')}
            </a>
          )}

          {canAccessAdmin && (
            <a
              href="/admin/users"
              onClick={(e) => {
                e.preventDefault();
                navigate('/admin/users');
              }}
              className={`hover:text-[#0F172A] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                route.pathname.startsWith('/admin')
                  ? 'text-[#1E40AF] dark:text-[#38BDF8] font-bold underline underline-offset-8 decoration-2'
                  : ''
              }`}
            >
              {t('app.nav.admin')}
            </a>
          )}
        </nav>

        {/* Zone 3: Theme Toggle, Reader Library Mobile Trigger & Account Action */}
        <div className="flex items-center gap-2.5 shrink-0 font-sans-ui">
          <button
            type="button"
            onClick={handleToggleDarkMode}
            className="p-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F1F5F9] dark:hover:bg-[#111A2E] transition-colors"
            title={darkMode ? t('app.theme.light') : t('app.theme.dark')}
          >
            {darkMode ? <Sun className="w-4 h-4 text-[#EAB308]" /> : <Moon className="w-4 h-4" />}
          </button>

          {(canAccessEditor || offlineModeActive) && (
            <button
              type="button"
              onClick={() => setTauriModalOpen(true)}
              className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 hidden sm:flex items-center gap-1.5 ${
                offlineModeActive
                  ? 'border-[#CA8A04]/40 bg-[#CA8A04]/10 text-[#A16207] dark:text-[#FACC15]'
                  : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F1F5F9] dark:hover:bg-[#111A2E]'
              }`}
            >
              <MonitorSmartphone className="w-3.5 h-3.5" />
              <span>{offlineModeActive ? t('app.nav.local_mode') : t('app.nav.desktop_app')}</span>
            </button>
          )}

          {currentUser ? (
            <button
              type="button"
              onClick={handleLogout}
              className="px-3.5 py-2 text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9] bg-[#F1F5F9] dark:bg-[#111A2E] border border-[#E2E8F0] dark:border-[#1E293B] rounded-lg hover:border-[#1E40AF] dark:hover:border-[#38BDF8] transition-colors whitespace-nowrap shrink-0"
            >
              {t('app.nav.logout', { name: currentUser.displayName || currentUser.username })}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setPendingLikePostId(null);
                setPendingReadLaterPostId(null);
                setAccountMergeModalOpen(true);
              }}
              className="px-4 py-2 text-xs font-medium text-white bg-[#1E40AF] dark:bg-[#0284C7] rounded-lg hover:bg-[#1E3A8A] dark:hover:bg-[#0369A1] transition-colors whitespace-nowrap shrink-0 shadow-xs"
            >
              {t('app.nav.login_register')}
            </button>
          )}
        </div>
      </header>

      {/* MAIN ROUTE VIEWPORT */}
      <main className="flex-1">{renderMainViewport()}</main>

      {/* QUIET ROLE-GATED EDITORIAL FOOTER */}
      <footer className="border-t border-[#E2E8F0] dark:border-[#1E293B] py-8 px-6 font-sans-ui text-xs text-[#64748B] dark:text-[#94A3B8] bg-[#F1F5F9]/50 dark:bg-[#0B111E]">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="font-medium text-[#475569] dark:text-[#94A3B8]">
            {t('app.brand.name')} — {t('app.brand.description')}
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a
              href="/posts"
              onClick={(e) => {
                e.preventDefault();
                navigate('/posts');
              }}
              className="hover:text-[#0F172A] dark:hover:text-white transition-colors"
            >
              {t('app.footer.all_posts')}
            </a>
            <a
              href="/tags"
              onClick={(e) => {
                e.preventDefault();
                navigate('/tags');
              }}
              className="hover:text-[#0F172A] dark:hover:text-white transition-colors"
            >
              {t('app.footer.all_tags')}
            </a>
            <a
              href="#library"
              onClick={(e) => {
                e.preventDefault();
                setHistoryDrawerOpen(true);
              }}
              className="hover:text-[#0F172A] dark:hover:text-white font-medium text-[#1E40AF] dark:text-[#38BDF8] transition-colors"
            >
              {t('app.footer.reading_history')}
            </a>

            {canAccessEditor && (
              <>
                <a
                  href="/editor"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/editor');
                  }}
                  className="hover:text-[#0F172A] dark:hover:text-white transition-colors"
                >
                  {t('app.footer.editor_studio')}
                </a>
                <a
                  href="/editor/files"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/editor/files');
                  }}
                  className="hover:text-[#0F172A] dark:hover:text-white transition-colors"
                >
                  {t('app.footer.media_archive')}
                </a>
              </>
            )}

            {canAccessAdmin && (
              <a
                href="/admin/users"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/admin/users');
                }}
                className="hover:text-[#0F172A] dark:hover:text-white transition-colors"
              >
                {t('app.footer.admin_panel')}
              </a>
            )}

            <a
              href="#desktop"
              onClick={(e) => {
                e.preventDefault();
                setTauriModalOpen(true);
              }}
              className="hover:text-[#0F172A] dark:hover:text-white transition-colors"
            >
              {t('app.footer.desktop_export')}
            </a>

            {!currentUser && (
              <a
                href="/auth"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/auth');
                }}
                className="hover:text-[#0F172A] dark:hover:text-white transition-colors"
              >
                {t('app.nav.staff_login')}
              </a>
            )}
          </div>
        </div>
      </footer>

      {/* PERSISTENT BOTTOM COOKIE CONSENT BANNER */}
      <PersistentCookieBanner
        visitorProfile={visitorProfile}
        onAcceptConsent={handleAcceptCookieConsent}
        onOpenHistoryDrawer={() => setHistoryDrawerOpen(true)}
      />

      {/* READER HISTORY, NOTES, READ-LATER, LIKED MONOGRAPHS & PREFERENCES DRAWER */}
      <ReaderHistoryDrawer
        isOpen={historyDrawerOpen}
        onClose={() => setHistoryDrawerOpen(false)}
        visitorProfile={visitorProfile}
        currentUser={currentUser}
        posts={postsForReader}
        darkMode={darkMode}
        onToggleDarkMode={handleToggleDarkMode}
        onUpdatePreferences={handleUpdateVisitorPreferences}
        onToggleLikePost={handleToggleLikePost}
        onToggleReadLaterPost={handleToggleReadLaterPost}
        onUpdateReaderNote={handleUpdateReaderNote}
        onDeleteReaderNote={handleDeleteReaderNote}
        onOpenAccountMergeModal={() => {
          setPendingLikePostId(null);
          setPendingReadLaterPostId(null);
          setAccountMergeModalOpen(true);
        }}
        onResetProfile={handleResetVisitorProfile}
        onAcceptConsent={handleAcceptCookieConsent}
        onOpenPost={(postId, resume) =>
          navigate(resume ? `/posts/${postId}?resume=1` : `/posts/${postId}`)
        }
        onOpenTag={(tagName) => navigate(`/tags/${encodeURIComponent(tagName)}`)}
      />

      {/* READER ACCOUNT CREATION & COOKIE-TO-PROFILE MERGE MODAL */}
      <ReaderAccountMergeModal
        isOpen={accountMergeModalOpen}
        onClose={() => {
          setAccountMergeModalOpen(false);
          setPendingLikePostId(null);
          setPendingReadLaterPostId(null);
        }}
        visitorProfile={visitorProfile}
        pendingLikePost={
          pendingLikePostId
            ? postsForReader.find((p) => p.id === pendingLikePostId) || null
            : null
        }
        pendingReadLaterPost={
          pendingReadLaterPostId
            ? postsForReader.find((p) => p.id === pendingReadLaterPostId) || null
            : null
        }
        onRegisterReaderAndMerge={handleRegisterReaderAndMerge}
        onLoginReaderAndMerge={handleLoginReaderAndMerge}
        onLikeWithCookieOnly={handleDirectCookieLike}
        onReadLaterWithCookieOnly={handleDirectCookieReadLater}
      />

      {/* TAURI V2 & OFFLINE LOCAL ENGINE STUDIO MODAL */}
      <TauriOfflineModal
        isOpen={tauriModalOpen}
        onClose={() => setTauriModalOpen(false)}
        onVaultChanged={fetchAllData}
        onOpenTeamSyncModal={() => setTeamSyncModalOpen(true)}
      />

      {/* OFFLINE-TO-SERVER TEAM CONNECTION, DUAL-KEY ROLE & SELECTIVE POST MIGRATION MODAL */}
      <TeamServerSyncModal
        isOpen={teamSyncModalOpen}
        onClose={() => setTeamSyncModalOpen(false)}
        currentUser={currentUser}
        offlineModeActive={offlineModeActive}
        onConnectedAndSynced={async (user) => {
          setCurrentUser(user);
          setOfflineModeActive(false);
          await fetchAllData();
          navigate(user.role === 'ADMIN' ? '/admin/users' : '/editor');
        }}
      />

      {/* OBSIDIAN FOLDER IMPORT MODAL */}
      <ObsidianImportModal
        isOpen={obsidianModalOpen}
        onClose={() => setObsidianModalOpen(false)}
        onImportComplete={(createdPost) => {
          setPosts((prev) => [createdPost, ...prev]);
          setObsidianModalOpen(false);
          navigate(`/editor?id=${createdPost.id}`);
        }}
      />
    </div>
  );
}
