/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import type {
  FieldDefinition,
  PostRecord,
  TagRecord,
  UserRecord,
} from './types/folio';
import {
  GuestPostsIndexView,
  GuestPostDetailView,
} from './components/GuestPublicationViews';
import {
  EditorDashboardView,
  EditorFilesView,
} from './components/EditorDashboardAndFiles';
import { PlateEditorView } from './components/PlateEditorView';
import { ObsidianImportModal } from './components/ObsidianImportModal';
import {
  AuthLoginView,
  AdminDashboardView,
} from './components/AdminAndAuthViews';
import { apiFetch, clearAuthToken } from './lib/utils';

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
  const [fieldDefinitions, setFieldDefinitions] = useState<FieldDefinition[]>([]);
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [obsidianModalOpen, setObsidianModalOpen] = useState<boolean>(false);
  const [darkMode, setDarkMode] = useState<boolean>(false);

  const navigate = useCallback((url: string) => {
    window.history.pushState({}, '', url);
    setRoute(getCurrentRoute());
  }, []);

  useEffect(() => {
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
      const [meRes, fieldsRes, postsRes] = await Promise.all([
        apiFetch('/api/auth/me'),
        apiFetch('/api/fields'),
        apiFetch('/api/posts'),
      ]);

      if (meRes.ok) {
        const meData = await meRes.json();
        setCurrentUser(meData.user || null);
      }
      if (fieldsRes.ok) {
        const fieldsData = await fieldsRes.json();
        setFieldDefinitions(fieldsData.fields || []);
        setTags(fieldsData.tags || []);
      }
      if (postsRes.ok) {
        const postsData = await postsRes.json();
        setPosts(postsData.posts || []);
      }
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    fetchAllData();
  }, [fetchAllData]);

  // Refresh posts when switching between routes so lock badges stay fresh
  useEffect(() => {
    apiFetch('/api/posts')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.posts) setPosts(d.posts);
      })
      .catch(() => {});
  }, [route.pathname, route.searchParams.toString()]);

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
        title: 'رساله و تک‌نگاری پژوهشی جدید',
        coverImage: '/src/assets/images/editorial_library_monograph_1794299350507.jpg',
        status: 'DRAFT',
        direction: 'RTL',
        justifyParagraphs: true,
        contentBlocks: [
          {
            id: `blk-${Date.now()}`,
            type: 'paragraph',
            content:
              'نگارش رساله پژوهشی خود را از این نقطه آغاز فرمایید. برای پیوند به سایر اسناد تاریخی از نشانه [[ استفاده نمایید تا کارت پیش‌نمایش هوشمند فعال گردد، یا از نوار ابزار بالا برای درج شبکه ۴تایی رسانه‌ها، کادر یادداشت سندی، جدول داده‌های تاریخی، معادلات هندسه و نمودار مرسومات استفاده کنید.',
            direction: 'RTL',
            justify: true,
          },
        ],
        rawMarkdown: '# رساله و تک‌نگاری پژوهشی جدید\n\nنگارش رساله پژوهشی خود را از این نقطه آغاز فرمایید.',
        fields: {
          subtitle: 'یادداشت‌هایی در باب اصالت ماده، هندسه نور و اسناد تاریخی',
          type: 'تک‌نگاری',
          subSubtitle: 'دفتر پژوهش‌های تحریریه · پیش‌نویس',
          abstract: 'چکیده پژوهش تحریریه پیرامون مانایی مواد، هندسه آکوستیک، معماری بناها و اسناد کهن تاریخی.',
          description: 'چکیده پژوهش تحریریه پیرامون مانایی مواد، هندسه آکوستیک، معماری بناها و اسناد کهن تاریخی.',
          resources: 'عرایس الجواهر و نفایس الاطایب · استاندارد حفاظت اسناد ISO 11799 · رساله بوزجانی در هندسه کاربردی',
          readingTime: 4,
          issueDate: new Date().toISOString().slice(0, 10),
        },
        tags: ['تک‌نگاری', 'هنر و معماری'],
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
  };

  // Resolve current route view
  const renderMainViewport = () => {
    if (!authChecked) {
      return (
        <div className="max-w-6xl mx-auto px-6 py-16 text-center text-xs text-[#78716C] font-sans-ui">
          در حال بارگذاری بایگانی تحریریه و اسناد تاریخی فولیو…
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
            navigate('/editor');
          }}
        />
      );
    }

    // 2. Protected /editor, /editor?id=..., /editor/files
    if (route.pathname.startsWith('/editor')) {
      if (!currentUser) {
        return (
          <AuthLoginView
            onLoginSuccess={async (user) => {
              setCurrentUser(user);
              await fetchAllData();
              navigate(route.pathname + (route.searchParams.toString() ? `?${route.searchParams.toString()}` : ''));
            }}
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
        const targetPost = posts.find(
          (p) => p.id === editingPostId || p.slug === editingPostId
        );
        if (targetPost) {
          return (
            <PlateEditorView
              key={targetPost.id}
              post={targetPost}
              allPosts={posts}
              fieldDefinitions={fieldDefinitions}
              availableTags={tags}
              currentUser={currentUser}
              onBackToDashboard={() => navigate('/editor')}
              onPostUpdated={(updated) =>
                setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
              }
              onNavigatePost={(postId) => navigate(`/posts/${postId}`)}
            />
          );
        }
      }

      return (
        <EditorDashboardView
          posts={posts}
          fieldDefinitions={fieldDefinitions}
          currentUser={currentUser}
          onOpenEditor={(postId) => navigate(`/editor?id=${postId}`)}
          onPreviewPost={(postId) => navigate(`/posts/${postId}`)}
          onCreateNewPost={handleCreateNewPost}
          onOpenObsidianModal={() => setObsidianModalOpen(true)}
          onDeletePost={handleDeletePost}
          onNavigateFiles={() => navigate('/editor/files')}
        />
      );
    }

    // 3. Protected /admin/users (Admin RBAC Only)
    if (route.pathname.startsWith('/admin')) {
      if (!currentUser) {
        return (
          <AuthLoginView
            onLoginSuccess={async (user) => {
              setCurrentUser(user);
              await fetchAllData();
              navigate('/admin/users');
            }}
          />
        );
      }
      if (currentUser.role !== 'ADMIN') {
        return (
          <div className="max-w-xl mx-auto px-6 py-20 text-center space-y-4 font-sans-ui">
            <h1 className="text-2xl font-serif-display font-semibold">
              سطح دسترسی مدیر ارشد الزامی است
            </h1>
            <p className="text-xs text-[#78716C]">
              حساب کاربری شما (@{currentUser.username}) دارای نقش «دبیر تحریریه» است. لطفاً با حساب کاربری @admin وارد شوید تا به بخش مدیریت کاربران و پیکربندی فیلدها در مسیر /admin/users دسترسی پیدا کنید.
            </p>
            <button
              type="button"
              onClick={() => navigate('/editor')}
              className="px-4 py-2 rounded bg-[#9A3412] text-white text-xs font-medium"
            >
              بازگشت به استودیو تحریریه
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
        />
      );
    }

    // 4. Guest Reader Detail View: /posts/:id
    if (route.pathname.startsWith('/posts/')) {
      const postIdOrSlug = decodeURIComponent(route.pathname.replace('/posts/', ''));
      const foundPost = posts.find(
        (p) => p.id === postIdOrSlug || p.slug === postIdOrSlug
      );
      if (foundPost) {
        return (
          <GuestPostDetailView
            key={foundPost.id}
            post={foundPost}
            allPosts={posts}
            fieldDefinitions={fieldDefinitions}
            canEdit={Boolean(currentUser)}
            onBack={() => navigate('/posts')}
            onNavigatePost={(id) => navigate(`/posts/${id}`)}
            onEditPost={(id) => navigate(`/editor?id=${id}`)}
          />
        );
      }
    }

    // 5. Default Guest Magazine Index View: /posts
    return (
      <GuestPostsIndexView
        posts={posts}
        fieldDefinitions={fieldDefinitions}
        tags={tags}
        onOpenPost={(postId) => navigate(`/posts/${postId}`)}
      />
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] transition-colors" dir="rtl">
      {/* STRICT 3-ZONE TOP BAR CONTRACT */}
      <header className="flex items-center justify-between gap-8 px-6 py-4 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210]">
        {/* Zone 1: Single Text Element Wordmark */}
        <div className="flex items-baseline gap-2.5 shrink-0">
          <a
            href="/posts"
            onClick={(e) => {
              e.preventDefault();
              navigate('/posts');
            }}
            className="text-2xl font-serif-display font-black tracking-tight text-[#0C0A09] dark:text-[#FAF8F5] whitespace-nowrap"
          >
            فولیو
          </a>
          <span className="hidden sm:inline-block text-xs font-serif-display text-[#9A3412] dark:text-[#FB923C] font-bold">
            هنر و تاریخ
          </span>
        </div>

        {/* Zone 2: 4–5 Clean Single-Line Text Navigation Links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#57534E] dark:text-[#A8A29E] font-sans-ui">
          <a
            href="/posts"
            onClick={(e) => {
              e.preventDefault();
              navigate('/posts');
            }}
            className={`hover:text-[#1C1917] dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
              route.pathname.startsWith('/posts')
                ? 'text-[#1C1917] dark:text-[#F5F2EB] underline font-semibold'
                : ''
            }`}
          >
            رساله‌ها و تک‌نگاری‌ها
          </a>

          <a
            href="/editor"
            onClick={(e) => {
              e.preventDefault();
              navigate('/editor');
            }}
            className={`hover:text-[#1C1917] dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
              route.pathname === '/editor'
                ? 'text-[#1C1917] dark:text-[#F5F2EB] underline font-semibold'
                : ''
            }`}
          >
            استودیو نگارش
          </a>

          <a
            href="/editor/files"
            onClick={(e) => {
              e.preventDefault();
              navigate('/editor/files');
            }}
            className={`hover:text-[#1C1917] dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
              route.pathname === '/editor/files'
                ? 'text-[#1C1917] dark:text-[#F5F2EB] underline font-semibold'
                : ''
            }`}
          >
            مخزن اسناد
          </a>

          <a
            href="/admin/users"
            onClick={(e) => {
              e.preventDefault();
              navigate('/admin/users');
            }}
            className={`hover:text-[#1C1917] dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
              route.pathname.startsWith('/admin')
                ? 'text-[#1C1917] dark:text-[#F5F2EB] underline font-semibold'
                : ''
            }`}
          >
            مدیریت سامانه
          </a>

          <a
            href="#theme"
            onClick={(e) => {
              e.preventDefault();
              setDarkMode((d) => !d);
            }}
            className="hover:text-[#1C1917] dark:hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            {darkMode ? 'حالت روشن (کاغذ)' : 'حالت تیره (مرکب)'}
          </a>
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="flex items-center gap-3 shrink-0 font-sans-ui">
          {currentUser ? (
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 text-xs font-medium text-[#FBF9F5] bg-[#1C1917] dark:bg-[#F5F2EB] dark:text-[#1C1917] rounded-lg hover:bg-[#9A3412] dark:hover:bg-[#FB923C] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              خروج ({currentUser.displayName || currentUser.username})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/auth')}
              className="px-4 py-2 text-xs font-medium text-[#FBF9F5] bg-[#9A3412] rounded-lg hover:bg-[#7C2D12] transition-colors whitespace-nowrap shrink-0 shadow-sm"
            >
              ورود دبیران تحریریه
            </button>
          )}
        </div>
      </header>

      {/* MAIN ROUTE VIEWPORT */}
      <main className="flex-1">{renderMainViewport()}</main>

      {/* QUIET EDITORIAL FOOTER */}
      <footer className="border-t border-[#E7E2D8] dark:border-[#2E2A27] py-8 px-6 font-sans-ui text-xs text-[#78716C] dark:text-[#A8A29E]">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div>
            فولیو — نشریه مستقل هنر، تاریخ، معماری و استودیو مدیریت دانش تحریریه
          </div>
          <div className="flex items-center gap-6">
            <a
              href="/posts"
              onClick={(e) => {
                e.preventDefault();
                navigate('/posts');
              }}
              className="hover:text-[#1C1917] dark:hover:text-white"
            >
              فهرست رساله‌ها
            </a>
            <a
              href="/editor"
              onClick={(e) => {
                e.preventDefault();
                navigate('/editor');
              }}
              className="hover:text-[#1C1917] dark:hover:text-white"
            >
              استودیو تحریریه
            </a>
            <a
              href="/editor/files"
              onClick={(e) => {
                e.preventDefault();
                navigate('/editor/files');
              }}
              className="hover:text-[#1C1917] dark:hover:text-white"
            >
              بایگانی اسناد MinIO
            </a>
            <a
              href="/admin/users"
              onClick={(e) => {
                e.preventDefault();
                navigate('/admin/users');
              }}
              className="hover:text-[#1C1917] dark:hover:text-white"
            >
              مدیریت کاربران
            </a>
            <a
              href="/auth"
              onClick={(e) => {
                e.preventDefault();
                navigate('/auth');
              }}
              className="hover:text-[#1C1917] dark:hover:text-white"
            >
              ورود اعضا
            </a>
          </div>
        </div>
      </footer>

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
