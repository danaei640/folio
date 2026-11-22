import type {
  FieldDefinition,
  LocalServerConnectionState,
  MediaAssetRecord,
  PostRecord,
  ReaderNoteRecord,
  TagRecord,
  UserRecord,
  VisitorProfile,
} from '../types/folio';
import {
  parseLogicalSearchQuery,
  evaluateParsedQueryOnCorpus,
  normalizeSearchString,
  buildContentSnippets,
  type SearchResults,
} from './searchQuery';

const OFFLINE_VAULT_STORAGE_KEY = 'folio_offline_vault_v1';
const OFFLINE_MODE_FLAG_KEY = 'folio_offline_local_mode';
const SERVER_CONN_STORAGE_KEY = 'folio_server_connection_state_v1';

export function getDefaultLocalVaultOwner(visitorHash = 'fl_local_offline'): UserRecord {
  return {
    id: 'usr-local-vault',
    username: 'local_writer',
    displayName: 'نگارنده مخزن محلی (بدون ثبت‌نام)',
    role: 'ADMIN',
    isActive: true,
    createdAt: '2026-10-01T00:00:00.000Z',
    linkedCookieHash: visitorHash,
  };
}

export function getLocalServerConnectionState(): LocalServerConnectionState {
  if (typeof window === 'undefined') {
    return {
      connectedServerUrl: null,
      connectedUsername: null,
      connectedDisplayName: null,
      connectedRole: null,
      lastSyncedAt: null,
      syncedPostIds: {},
    };
  }
  try {
    const raw = localStorage.getItem(SERVER_CONN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        connectedServerUrl: parsed.connectedServerUrl || null,
        connectedUsername: parsed.connectedUsername || null,
        connectedDisplayName: parsed.connectedDisplayName || null,
        connectedRole: parsed.connectedRole || null,
        lastSyncedAt: parsed.lastSyncedAt || null,
        syncedPostIds: parsed.syncedPostIds || {},
      };
    }
  } catch {
    // ignore
  }
  return {
    connectedServerUrl: null,
    connectedUsername: null,
    connectedDisplayName: null,
    connectedRole: null,
    lastSyncedAt: null,
    syncedPostIds: {},
  };
}

export function saveLocalServerConnectionState(
  patch: Partial<LocalServerConnectionState>
): LocalServerConnectionState {
  const current = getLocalServerConnectionState();
  const next: LocalServerConnectionState = {
    ...current,
    ...patch,
    syncedPostIds: {
      ...(current.syncedPostIds || {}),
      ...(patch.syncedPostIds || {}),
    },
  };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SERVER_CONN_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}

export function getLocalOfflinePostsForMigration(visitorHash = 'fl_local_offline'): PostRecord[] {
  const vault = loadLocalOfflineVault(visitorHash);
  return vault.posts || [];
}

export interface FolioOfflineVaultSnapshot {
  version: string;
  exportedAt: string;
  posts: PostRecord[];
  fields: FieldDefinition[];
  tags: TagRecord[];
  files: MediaAssetRecord[];
  visitorProfile: VisitorProfile;
  currentUser: UserRecord | null;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__);
}

export function isForcedOfflineLocalMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(OFFLINE_MODE_FLAG_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setForcedOfflineLocalMode(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(OFFLINE_MODE_FLAG_KEY, enabled ? 'true' : 'false');
    window.dispatchEvent(
      new CustomEvent('folio-offline-mode-changed', { detail: { enabled } })
    );
  } catch {
    // ignore
  }
}

export function isOfflineEngineActive(): boolean {
  if (isTauriRuntime() || isForcedOfflineLocalMode()) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return false;
}

function getDefaultOfflineSeed(
  visitorHash: string,
  includeSampleData = false
): FolioOfflineVaultSnapshot {
  const now = new Date().toISOString();
  const defaultFields: FieldDefinition[] = [
    {
      id: 'fld-subtitle',
      name: 'subtitle',
      label: 'زیرعنوان',
      type: 'STRING',
      isDefault: true,
      isRequired: true,
      options: [],
      createdAt: now,
    },
    {
      id: 'fld-type',
      name: 'type',
      label: 'قالب اثر',
      type: 'KEYWORD',
      isDefault: true,
      isRequired: true,
      options: [
        'رساله پژوهشی',
        'جستار تحلیلی',
        'یادداشت میدانی',
        'مطالعه آرشیوی',
        'سندپژوهی',
        'ترجمه و تصحیح',
      ],
      createdAt: now,
    },
    {
      id: 'fld-sub-subtitle',
      name: 'subSubtitle',
      label: 'زیرعنوان فرعی (اختیاری)',
      type: 'STRING',
      isDefault: true,
      isRequired: false,
      options: [],
      createdAt: now,
    },
    {
      id: 'fld-abstract',
      name: 'abstract',
      label: 'چکیده پژوهش',
      type: 'STRING',
      isDefault: true,
      isRequired: true,
      options: [],
      createdAt: now,
    },
    {
      id: 'fld-resources',
      name: 'resources',
      label: 'منابع و ارجاعات (اختیاری)',
      type: 'STRING',
      isDefault: true,
      isRequired: false,
      options: [],
      createdAt: now,
    },
    {
      id: 'fld-description',
      name: 'description',
      label: 'توضیحات تکمیلی',
      type: 'STRING',
      isDefault: true,
      isRequired: false,
      options: [],
      createdAt: now,
    },
    {
      id: 'fld-reading-time',
      name: 'readingTime',
      label: 'زمان مطالعه (دقیقه)',
      type: 'NUMBER',
      isDefault: false,
      isRequired: false,
      options: [],
      createdAt: now,
    },
    {
      id: 'fld-issue-date',
      name: 'issueDate',
      label: 'تاریخ انتشار',
      type: 'DATE',
      isDefault: false,
      isRequired: false,
      options: [],
      createdAt: now,
    },
  ];

  const defaultTags: TagRecord[] = [
    {
      id: 'tag-1',
      name: 'رساله پژوهشی',
      slug: 'رساله-پژوهشی',
      color: '#1E40AF',
      description:
        'مجموعه تک‌نگاری‌ها و جستارهای بنیادین فولیو که با رویکرد تحلیلی، مستندات آزمایشگاهی و ارجاعات متقابل به بررسی عمیق یک پدیده در تاریخ هنر، معماری و تمدن ایرانی می‌پردازند.',
      postCount: 2,
    },
    {
      id: 'tag-2',
      name: 'سفال و سرامیک',
      slug: 'سفال-و-سرامیک',
      color: '#1E40AF',
      description:
        'پژوهش در دانش کانی‌شناسی گِل‌های رسوبی، شیمی لعاب‌های قلیایی و زرین‌فام، و فن‌آوری پخت در کوره‌های احیا.',
      postCount: 2,
    },
    {
      id: 'tag-3',
      name: 'مخزن اسناد ابسیدین',
      slug: 'مخزن-اسناد-ابسیدین',
      color: '#1E40AF',
      description:
        'یادداشت‌های شبکه‌ای و پرونده‌های واردشده از مخزن دانش ابسیدین با پیوندهای دوطرفه [[WikiLinks]].',
      postCount: 2,
    },
    {
      id: 'tag-4',
      name: 'معماری و هندسه',
      slug: 'معماری-و-هندسه',
      color: '#1E40AF',
      description:
        'مطالعه تناسبات طلایی، هندسه مقرنس و گره‌چینی، رفتار آکوستیکی گنبدها و کارکرد سازه‌ای نور و سایه.',
      postCount: 2,
    },
    {
      id: 'tag-5',
      name: 'کتاب‌آرایی و تذهیب',
      slug: 'کتاب‌آرایی-و-تذهیب',
      color: '#1E40AF',
      description:
        'واکاوی فنون سنتی صفحه‌آرایی نسخ خطی، ساخت کاغذهای دست‌ساز سمرقندی و استخراج رنگدانه‌های معدنی.',
      postCount: 1,
    },
  ];

  const defaultPosts: PostRecord[] = [
    {
      id: 'post-architecture-silence',
      slug: 'معماری-سکوت-هندسه-نور-سایه-مقرنس',
      title: 'معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی',
      coverImage: '/src/assets/images/persian_blue_archival_dome_1794840012968.jpg',
      status: 'RELEASED',
      direction: 'RTL',
      justifyParagraphs: true,
      obsidianFolder: '۰۱-معماری-سکوت',
      authorId: 'usr-admin-01',
      authorName: 'آرشام میرزایی (سردبیر ارشد)',
      authorUsername: 'admin',
      tags: ['رساله پژوهشی', 'مخزن اسناد ابسیدین', 'معماری و هندسه'],
      lock: null,
      createdAt: '2026-10-18T10:00:00.000Z',
      updatedAt: '2026-11-08T14:30:00.000Z',
      publishedAt: '2026-10-20T09:00:00.000Z',
      rawMarkdown: '# معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی',
      fields: {
        subtitle: 'چگونگی دگرگونی نور خورشید به عنصری ساختاری توسط ایوان‌ها و روزن‌های کویری',
        type: 'رساله پژوهشی',
        subSubtitle: 'مجموعه پژوهش‌های معماری ایرانی و اقلیم کویر • سالنامه فولیو شماره ۱۴',
        abstract:
          'رساله‌ای جامع در باب بازشناسی نقش نور خورشید، آجرکاری ختایی و مقرنس در ساختار فضایی مساجد و کاروانسراهای کویری، همراه با سنجش تخلخل آکوستیک مصالح بر مبنای فرمول سابین.',
        description:
          'رساله‌ای جامع در باب بازشناسی نقش نور خورشید، آجرکاری ختایی و مقرنس در ساختار فضایی مساجد و کاروانسراهای کویری.',
        resources:
          'پیرنیا، محمدکریم (۱۳۸۲). سبک‌شناسی معماری ایرانی\n[[کیمیای سفال و سرامیک زرین‌فام نیشابور و کاشان]]',
        readingTime: 7,
        issueDate: '2026-10-20',
      },
      contentBlocks: [
        {
          id: 'blk-101',
          type: 'paragraph',
          content:
            'در سنت معماری اصیل کویر مرکزی ایران، نور و سایه هرگز اموری تصادفی نبوده‌اند. معماران کهن با تراش حجم‌ها، چرخش ایوان‌ها و هندسه مقرنس، سایه را به ماده‌ای بنیادین بدل می‌ساختند—ماده‌ای که گذر تدریجی زمان خورشیدی را بر سطح آجرهای ختایی و سنگ‌های تیشه‌ای روایت می‌کند.',
          direction: 'RTL',
          justify: true,
        },
        {
          id: 'blk-106',
          type: 'paragraph',
          content:
            'هنگامی که آجر قزاقی سنتی با ملات گچ نیم‌کوب و اندود کاه‌گل همراه می‌شود، زمان طنین آکوستیک در فضاهای گنبددار به آرامشی شگرف می‌رسد و پیوند آن با [[کیمیای سفال و سرامیک زرین‌فام نیشابور و کاشان]] و [[شاهنامه‌نگاری مکتب هرات و بایسنقری: رنگدانه‌ها و کتاب‌آرایی]] آشکار می‌گردد.',
          direction: 'RTL',
          justify: true,
        },
      ],
    },
    {
      id: 'post-tactile-clay',
      slug: 'کیمیای-سفال-و-سرامیک-زرین‌فام-نیشابور-کاشان',
      title: 'کیمیای سفال و سرامیک زرین‌فام نیشابور و کاشان',
      coverImage: '/src/assets/images/persian_cobalt_ceramics_studio_1794840013944.jpg',
      status: 'RELEASED',
      direction: 'RTL',
      justifyParagraphs: true,
      obsidianFolder: '۰۲-سفال-و-لعاب',
      authorId: 'usr-editor-02',
      authorName: 'سهراب اخوان (پژوهشگر هنر و معماری)',
      authorUsername: 'elena',
      tags: ['سفال و سرامیک', 'رساله پژوهشی', 'معماری و هندسه'],
      lock: null,
      createdAt: '2026-10-25T11:20:00.000Z',
      updatedAt: '2026-11-09T08:15:00.000Z',
      publishedAt: '2026-10-28T09:00:00.000Z',
      rawMarkdown: '# کیمیای سفال و سرامیک زرین‌فام نیشابور و کاشان',
      fields: {
        subtitle: 'گِل سرخ رسوبی، لعاب‌های خاکستر و آهنگ آرام چرخ سفالگری در کارگاه‌های سنتی',
        type: 'جستار تحلیلی',
        subSubtitle: 'فرهنگ مادی و مردم‌نگاری کوره • یادداشت‌های پخت پاییزه',
        abstract:
          'کاوشی در کارگاه‌های کهن سفالگری کاشان و نیشابور که در آن گِل رسوبی، الک‌های فسفر برنز ۶۰ مِش، لعاب‌های زرین‌فام و اتمسفر کوره احیا، آثاری جاودان پدید می‌آورند.',
        description: 'کاوشی در کارگاه‌های سفالگری کاشان و نیشابور و ثبت هنر زرین‌فام در کوره احیا.',
        resources: '[[معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی]]',
        readingTime: 5,
        issueDate: '2026-10-28',
      },
      contentBlocks: [
        {
          id: 'blk-201',
          type: 'paragraph',
          content:
            'پیش از آنکه کیمیای لعاب زرین‌فام در کوره احیا بازتاب رنگین‌کمانی به خود بگیرد، گِل ورزداده رسوب رودخانه‌ای حافظه کانی‌های کهن را در خود نگه می‌دارد. در کارگاه‌های سنتی کاشان و سفالینه‌های سده چهارم نیشابور، چرخ سفالگری و کتیبه‌نگاری‌های پیرامون لبه ظروف با نظم کوفی، هویتی قدسی و متین خلق می‌کردند.',
          direction: 'RTL',
          justify: true,
        },
      ],
    },
    {
      id: 'post-botanical-herbarium',
      slug: 'شاهنامه‌نگاری-مکتب-هرات-بایسنقری-رنگدانه‌ها',
      title: 'شاهنامه‌نگاری مکتب هرات و بایسنقری: رنگدانه‌ها و کتاب‌آرایی',
      coverImage: '/src/assets/images/lapis_lazuli_manuscript_folio_1794840017369.jpg',
      status: 'RELEASED',
      direction: 'RTL',
      justifyParagraphs: true,
      obsidianFolder: '۰۳-نگارگری-و-نسخ-خطی',
      authorId: 'usr-editor-03',
      authorName: 'پروانه رضوانی (متخصص نسخ خطی)',
      authorUsername: 'darius',
      tags: ['رساله پژوهشی', 'کتاب‌آرایی و تذهیب', 'مخزن اسناد ابسیدین'],
      lock: null,
      createdAt: '2026-11-01T15:00:00.000Z',
      updatedAt: '2026-11-09T18:45:00.000Z',
      publishedAt: '2026-11-03T12:00:00.000Z',
      rawMarkdown: '# شاهنامه‌نگاری مکتب هرات و بایسنقری: رنگدانه‌ها و کتاب‌آرایی',
      fields: {
        subtitle: 'کتاب‌آرایی با لاجورد و شنگرف بر بستر کاغذهای دست‌ساز ۳۰۰ گرمی سمرقندی',
        type: 'مطالعه آرشیوی',
        subSubtitle: 'لوح نسخه‌شناسی و نگارگری تیموری • شاهکار بایسنقری',
        abstract:
          'بررسی موشکافانه شیوه‌های تولید رنگدانه‌های کانی، آهارمهره کردن کاغذ کتان سمرقندی و ترکیب‌بندی هندسی در نگاره‌های شاهنامه بایسنقری مکتب هرات.',
        description:
          'بررسی شیوه‌های تولید رنگدانه‌های کانی و آهارمهره کردن کاغذ سمرقندی در شاهنامه بایسنقری مکتب هرات.',
        resources: '[[معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی]]',
        readingTime: 6,
        issueDate: '2026-11-03',
      },
      contentBlocks: [
        {
          id: 'blk-301',
          type: 'paragraph',
          content:
            'برای سده‌های متمادی، کارگاه‌های کتاب‌آرایی هرات و تبریز با تکیه بر کاغذهای دست‌ساز سمرقندی و رنگدانه‌های طبیعی کانی‌ها نظیر لاجورد بدخشان، شنگرف و زر ناب، آثاری بی‌بدیل خلق نمودند.',
          direction: 'RTL',
          justify: true,
        },
      ],
    },
  ];

  return {
    version: '1.0.0',
    exportedAt: now,
    posts: includeSampleData ? defaultPosts : [],
    fields: defaultFields,
    tags: includeSampleData ? defaultTags : [],
    files: [],
    visitorProfile: {
      cookieHash: visitorHash,
      consentAccepted: true,
      consentAcceptedAt: now,
      preferences: { darkMode: false, readerDirection: 'RTL', readerJustify: true },
      tagAffinity: {},
      readingHistory: [],
      likedPostIds: [],
      readLaterPostIds: [],
      postLikeCounts: {},
      notes: [],
      linkedUserId: null,
      linkedUsername: null,
      linkedDisplayName: null,
      firstSeenAt: now,
      lastSeenAt: now,
    },
    currentUser: null,
  };
}

export function getMockOfflineSeed(visitorHash: string): FolioOfflineVaultSnapshot {
  const seed = getDefaultOfflineSeed(visitorHash, true);
  return {
    ...seed,
    visitorProfile: {
      ...seed.visitorProfile,
      tagAffinity: { 'معماری و هندسه': 8, 'رساله پژوهشی': 6 },
    },
  };
}

const OFFLINE_IMAGE_MIGRATION_MAP: Record<string, string> = {
  '/src/assets/images/editorial_archival_architecture_1794299346633.jpg':
    '/src/assets/images/persian_blue_archival_dome_1794840012968.jpg',
  '/src/assets/images/editorial_ceramic_studio_1794299348172.jpg':
    '/src/assets/images/persian_cobalt_ceramics_studio_1794840013944.jpg',
  '/src/assets/images/editorial_botanical_herbarium_1794299349663.jpg':
    '/src/assets/images/lapis_lazuli_manuscript_folio_1794840017369.jpg',
  '/src/assets/images/editorial_library_monograph_1794299350507.jpg':
    '/src/assets/images/cool_editorial_library_archive_1794840018426.jpg',
  '/src/assets/images/editorial_minimalist_interior_1794299351804.jpg':
    '/src/assets/images/cool_editorial_library_archive_1794840018426.jpg',
};

export function loadLocalOfflineVault(visitorHash: string): FolioOfflineVaultSnapshot {
  try {
    const raw = localStorage.getItem(OFFLINE_VAULT_STORAGE_KEY);
    if (raw) {
      let migratedRaw = raw;
      for (const [oldImg, newImg] of Object.entries(OFFLINE_IMAGE_MIGRATION_MAP)) {
        if (migratedRaw.includes(oldImg)) {
          migratedRaw = migratedRaw.split(oldImg).join(newImg);
        }
      }
      const parsed = JSON.parse(migratedRaw) as FolioOfflineVaultSnapshot;
      if (parsed && Array.isArray(parsed.posts) && parsed.visitorProfile) {
        if (!Array.isArray(parsed.visitorProfile.notes)) {
          parsed.visitorProfile.notes = [];
        }
        if (!Array.isArray(parsed.visitorProfile.readLaterPostIds)) {
          parsed.visitorProfile.readLaterPostIds = (parsed.visitorProfile.readingHistory || [])
            .filter((h) => h.isReadLater)
            .map((h) => h.postId);
        }
        if (Array.isArray(parsed.tags)) {
          parsed.tags = parsed.tags.map((tg) => ({ ...tg, color: '#1E40AF' }));
        }
        return parsed;
      }
    }
  } catch {
    // ignore corrupt storage
  }
  const seed = getDefaultOfflineSeed(visitorHash);
  saveLocalOfflineVault(seed);
  return seed;
}

export function saveLocalOfflineVault(snapshot: FolioOfflineVaultSnapshot): void {
  try {
    snapshot.exportedAt = new Date().toISOString();
    const serialized = JSON.stringify(snapshot);
    localStorage.setItem(OFFLINE_VAULT_STORAGE_KEY, serialized);

    // If running inside Tauri Desktop or Android, also persist to native OS app_data_dir via IPC
    if (isTauriRuntime() && typeof (window as any).__TAURI_INTERNALS__?.invoke === 'function') {
      (window as any).__TAURI_INTERNALS__
        .invoke('folio_save_offline_vault', { payload: serialized })
        .catch(() => {});
    }
  } catch {
    // ignore quota errors
  }
}

export function syncOnlineResponseToOfflineVault(
  urlPath: string,
  data: any,
  visitorHash: string
): void {
  if (!data || typeof data !== 'object') return;
  const vault = loadLocalOfflineVault(visitorHash);
  let changed = false;

  const pathOnly = urlPath.split('?')[0];
  if (
    pathOnly === '/api/posts' &&
    Array.isArray(data.posts) &&
    !data.pagination
  ) {
    // Only a legacy full archive may replace the vault. Paginated, summary,
    // recommendation, and graph responses are partial projections.
    vault.posts = data.posts;
    changed = true;
  } else if (pathOnly.startsWith('/api/posts/') && data.post) {
    const idx = vault.posts.findIndex((p) => p.id === data.post.id);
    if (idx >= 0) vault.posts[idx] = data.post;
    else vault.posts.unshift(data.post);
    changed = true;
  }

  if (urlPath.startsWith('/api/fields')) {
    if (Array.isArray(data.fields)) {
      vault.fields = data.fields;
      changed = true;
    }
    if (Array.isArray(data.tags)) {
      vault.tags = data.tags;
      changed = true;
    }
  }

  if (urlPath.startsWith('/api/files') && Array.isArray(data.files)) {
    vault.files = data.files;
    changed = true;
  }

  if (data.profile && data.profile.cookieHash) {
    vault.visitorProfile = data.profile;
    changed = true;
  }

  if (urlPath.startsWith('/api/auth/') && data.user !== undefined) {
    vault.currentUser = data.user;
    changed = true;
  }

  if (changed) {
    saveLocalOfflineVault(vault);
  }
}

export function exportOfflineVaultJson(visitorHash: string): string {
  const vault = loadLocalOfflineVault(visitorHash);
  return JSON.stringify(vault, null, 2);
}

export function importOfflineVaultJson(
  rawJson: string,
  visitorHash: string
): { ok: boolean; error?: string; snapshot?: FolioOfflineVaultSnapshot } {
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || !Array.isArray(parsed.posts)) {
      return { ok: false, error: 'ساختار فایل پشتیبان آفلاین معتبر نیست (فهرست رساله‌ها یافت نشد).' };
    }
    const current = loadLocalOfflineVault(visitorHash);
    const merged: FolioOfflineVaultSnapshot = {
      version: parsed.version || '1.0.0',
      exportedAt: new Date().toISOString(),
      posts: parsed.posts,
      fields: Array.isArray(parsed.fields) ? parsed.fields : current.fields,
      tags: Array.isArray(parsed.tags) ? parsed.tags : current.tags,
      files: Array.isArray(parsed.files) ? parsed.files : current.files,
      visitorProfile: parsed.visitorProfile || current.visitorProfile,
      currentUser: parsed.currentUser !== undefined ? parsed.currentUser : current.currentUser,
    };
    saveLocalOfflineVault(merged);
    return { ok: true, snapshot: merged };
  } catch {
    return { ok: false, error: 'خطا در خواندن فایل JSON مخزن آفلاین.' };
  }
}

export const isTauriDesktopOrMobile = isTauriRuntime;
export const isOfflineLocalModeEnabled = isForcedOfflineLocalMode;
export const setOfflineLocalModeEnabled = setForcedOfflineLocalMode;

export function getOfflineVaultStats(visitorHash = 'fl_local_offline'): {
  postsCount: number;
  tagsCount: number;
  notesCount: number;
  storageBytes: number;
} {
  const vault = loadLocalOfflineVault(visitorHash);
  const raw = JSON.stringify(vault);
  return {
    postsCount: vault.posts?.length || 0,
    tagsCount: vault.tags?.length || 0,
    notesCount: vault.visitorProfile?.notes?.length || 0,
    storageBytes: new Blob([raw]).size,
  };
}

export function exportOfflineVaultJsonString(visitorHash = 'fl_local_offline'): string {
  return exportOfflineVaultJson(visitorHash);
}

export function importOfflineVaultJsonString(
  rawJson: string,
  visitorHash = 'fl_local_offline'
): { ok: boolean; error?: string; postsCount?: number } {
  const res = importOfflineVaultJson(rawJson, visitorHash);
  return {
    ok: res.ok,
    error: res.error,
    postsCount: res.snapshot?.posts?.length || 0,
  };
}


function jsonResponse(body: any, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function summarizeOfflinePost(post: PostRecord): PostRecord {
  const contentBlocks = post.contentBlocks || [];
  const mediaPlateCount =
    post.mediaPlateCount ??
    contentBlocks.reduce((count, block) => {
      if (block?.type !== 'media-group' || !Array.isArray(block.mediaItems)) return count;
      return count + block.mediaItems.length;
    }, 0);

  const inlineTagCounts: Record<string, number> = {};
  for (const block of contentBlocks) {
    const content = typeof block?.content === 'string' ? block.content : '';
    if (!content) continue;
    for (const match of content.matchAll(/(?:^|\s)#([a-zA-Z0-9_\u0600-\u06FF-]+)/g)) {
      const tagName = match[1];
      if (tagName) inlineTagCounts[tagName] = (inlineTagCounts[tagName] || 0) + 1;
    }
  }

  return {
    ...post,
    contentBlocks: [],
    rawMarkdown: '',
    mediaPlateCount,
    blockCount: post.blockCount ?? contentBlocks.length,
    inlineTags: post.inlineTags ?? Object.keys(inlineTagCounts),
    inlineTagCounts: post.inlineTagCounts ?? inlineTagCounts,
  };
}

function offlinePostTime(post: PostRecord): number {
  const parsed = Date.parse(
    String(post.fields?.issueDate || post.publishedAt || post.updatedAt || post.createdAt || '')
  );
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildOfflineFacets(posts: PostRecord[]) {
  const released = posts.filter((post) => post.status === 'RELEASED');
  const tagMap = new Map<string, number>();
  const typeMap = new Map<string, number>();
  const fieldValues: Record<string, string[]> = {};
  const excluded = new Set([
    'description',
    'abstract',
    'subtitle',
    'subSubtitle',
    'type',
    'resources',
  ]);

  for (const post of released) {
    for (const tag of post.tags || []) {
      tagMap.set(tag, (tagMap.get(tag) || 0) + 1);
    }
    const typeValue = String(post.fields?.type || '').trim();
    if (typeValue) typeMap.set(typeValue, (typeMap.get(typeValue) || 0) + 1);

    for (const [fieldName, rawValue] of Object.entries(post.fields || {})) {
      if (excluded.has(fieldName)) continue;
      if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') continue;
      if (!fieldValues[fieldName]) fieldValues[fieldName] = [];
      if (!fieldValues[fieldName].includes(String(rawValue))) {
        fieldValues[fieldName].push(String(rawValue));
      }
    }
  }

  const toSorted = (map: Map<string, number>) =>
    Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    total: released.length,
    tags: toSorted(tagMap),
    types: toSorted(typeMap),
    fieldValues,
  };
}

/**
 * Local Offline API Router that executes inside Tauri Desktop/Mobile builds
 * or when Offline Local Mode is enabled in the browser.
 */
export async function handleOfflineApiRequest(
  input: string,
  init: RequestInit,
  visitorHash: string
): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const url = input.split('?')[0];
  const vault = loadLocalOfflineVault(visitorHash);
  const now = new Date().toISOString();

  let bodyObj: any = {};
  if (typeof init.body === 'string') {
    try {
      bodyObj = JSON.parse(init.body);
    } catch {
      bodyObj = {};
    }
  }

  // 1. AUTHENTICATION & READER MERGE (Zero-Login Local Workspace by default)
  if (url === '/api/auth/me') {
    const effectiveUser = vault.currentUser || getDefaultLocalVaultOwner(visitorHash);
    return jsonResponse({ user: effectiveUser, isLocalZeroAuth: !vault.currentUser });
  }

  if (url === '/api/auth/login' && method === 'POST') {
    const { username = 'admin', pendingLikePostId } = bodyObj;
    const role =
      username.toLowerCase() === 'admin'
        ? 'ADMIN'
        : username.toLowerCase() === 'elena' || username.toLowerCase() === 'darius'
        ? 'EDITOR'
        : 'READER';
    const user: UserRecord = {
      id: `usr-offline-${username.toLowerCase()}`,
      username,
      displayName:
        username.toLowerCase() === 'admin'
          ? 'آرشام میرزایی (آفلاین)'
          : `${username} (نمایه آفلاین)`,
      role,
      isActive: true,
      createdAt: now,
      linkedCookieHash: vault.visitorProfile.cookieHash,
    };
    vault.currentUser = user;
    vault.visitorProfile.linkedUserId = user.id;
    vault.visitorProfile.linkedUsername = user.username;
    vault.visitorProfile.linkedDisplayName = user.displayName;

    if (pendingLikePostId) {
      toggleOfflineLike(vault, pendingLikePostId, true);
    }
    if (bodyObj.pendingReadLaterPostId) {
      toggleOfflineReadLater(vault, bodyObj.pendingReadLaterPostId, true);
    }
    saveLocalOfflineVault(vault);
    return jsonResponse({
      token: `offline_tok_${Date.now()}`,
      mergedCookieHash: vault.visitorProfile.cookieHash,
      user,
      profile: vault.visitorProfile,
    });
  }

  if (url === '/api/auth/register-reader' && method === 'POST') {
    const { username = 'reader', displayName = 'خواننده آفلاین', pendingLikePostId } = bodyObj;
    const user: UserRecord = {
      id: `usr-reader-${Date.now().toString(36)}`,
      username,
      displayName,
      role: 'READER',
      isActive: true,
      createdAt: now,
      linkedCookieHash: vault.visitorProfile.cookieHash,
    };
    vault.currentUser = user;
    vault.visitorProfile.linkedUserId = user.id;
    vault.visitorProfile.linkedUsername = user.username;
    vault.visitorProfile.linkedDisplayName = user.displayName;

    if (pendingLikePostId) {
      toggleOfflineLike(vault, pendingLikePostId, true);
    }
    if (bodyObj.pendingReadLaterPostId) {
      toggleOfflineReadLater(vault, bodyObj.pendingReadLaterPostId, true);
    }
    saveLocalOfflineVault(vault);
    return jsonResponse(
      {
        token: `offline_tok_${Date.now()}`,
        mergedCookieHash: vault.visitorProfile.cookieHash,
        user,
        profile: vault.visitorProfile,
      },
      201
    );
  }

  if (url === '/api/auth/logout' && method === 'POST') {
    vault.currentUser = null;
    saveLocalOfflineVault(vault);
    return jsonResponse({ ok: true });
  }

  // 2. FIELDS & TAGS
  if (url === '/api/fields' && method === 'GET') {
    const query = new URLSearchParams(input.split('?')[1] || '');
    const page = query.get('page') ? Math.max(1, parseInt(query.get('page') || '1', 10)) : null;
    const pageSize = query.get('pageSize') ? Math.min(100, Math.max(1, parseInt(query.get('pageSize') || '20', 10))) : null;

    let fields = vault.fields;
    let pagination;
    if (page !== null && pageSize !== null) {
      const total = fields.length;
      fields = fields.slice((page - 1) * pageSize, page * pageSize);
      pagination = { page, pageSize, total, totalPages: Math.ceil(total / pageSize) || 1 };
    }
    return jsonResponse({ fields, tags: vault.tags, ...(pagination ? { pagination } : {}) });
  }

  // 3. POSTS CRUD
  if (url === '/api/posts' && method === 'GET') {
    const query = new URLSearchParams(input.split('?')[1] || '');
    const hasPagingIntent =
      query.has('page') ||
      query.has('pageSize') ||
      query.has('sort') ||
      query.has('type') ||
      query.has('tag') ||
      query.has('locked') ||
      query.has('status') ||
      query.has('q') ||
      query.has('facets') ||
      query.has('counts') ||
      Array.from(query.keys()).some((key) => key.startsWith('field.'));

    if (!hasPagingIntent) {
      return jsonResponse({ posts: vault.posts });
    }

    const includeDrafts = Boolean(
      vault.currentUser &&
        (vault.currentUser.role === 'ADMIN' || vault.currentUser.role === 'EDITOR')
    );
    let filtered = vault.posts.filter(
      (post) => includeDrafts || post.status === 'RELEASED'
    );

    const statusParam = query.get('status');
    if (includeDrafts && statusParam) {
      const statuses = new Set(
        statusParam.split(',').map((status) => status.trim().toUpperCase())
      );
      filtered = filtered.filter((post) => statuses.has(post.status));
    }

    const typeFilter = query.get('type');
    if (typeFilter && typeFilter !== 'ALL') {
      filtered = filtered.filter(
        (post) => String(post.fields?.type || '') === typeFilter
      );
    }

    const tagFilter = query.get('tag');
    if (tagFilter && tagFilter !== 'ALL') {
      filtered = filtered.filter((post) => (post.tags || []).includes(tagFilter));
    }

    if (query.get('locked') === '1' || query.get('locked') === 'true') {
      filtered = filtered.filter((post) => Boolean(post.lock));
    }

    for (const [key, rawValue] of query.entries()) {
      if (!key.startsWith('field.')) continue;
      const fieldName = key.slice('field.'.length);
      const value = String(rawValue || '').trim();
      if (!fieldName || !value || value === 'ALL') continue;
      const needle = value.toLowerCase();
      filtered = filtered.filter((post) =>
        String(post.fields?.[fieldName] ?? '').toLowerCase().includes(needle)
      );
    }

    const searchTerm = query.get('q');
    if (searchTerm) {
      const needle = searchTerm.toLowerCase();
      filtered = filtered.filter((post) =>
        `${post.title} ${post.rawMarkdown || ''} ${Object.values(post.fields || {})
          .map((value) => String(value ?? ''))
          .join(' ')}`
          .toLowerCase()
          .includes(needle)
      );
    }

    const sort = String(query.get('sort') || 'newest').toUpperCase();
    filtered.sort((a, b) => {
      if (sort === 'OLDEST') return offlinePostTime(a) - offlinePostTime(b);
      if (sort === 'TITLE') return a.title.localeCompare(b.title, 'fa');
      if (sort === 'READING_TIME') {
        return Number(b.fields?.readingTime || 0) - Number(a.fields?.readingTime || 0);
      }
      return offlinePostTime(b) - offlinePostTime(a);
    });

    const rawPage = Number.parseInt(query.get('page') || '1', 10);
    const rawPageSize = Number.parseInt(query.get('pageSize') || '24', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const pageSize = Number.isFinite(rawPageSize)
      ? Math.min(100, Math.max(1, rawPageSize))
      : 24;
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const startIndex = (page - 1) * pageSize;
    const pagePosts = filtered
      .slice(startIndex, startIndex + pageSize)
      .map(summarizeOfflinePost);

    const response: any = {
      posts: pagePosts,
      pagination: { page, pageSize, total, totalPages },
    };

    if (query.get('facets') === '1' || query.get('facets') === 'true') {
      response.facets = buildOfflineFacets(vault.posts);
    }
    if (
      (query.get('counts') === '1' || query.get('counts') === 'true') &&
      includeDrafts
    ) {
      const counts: Record<string, number> = {
        DRAFT: 0,
        PENDING_REVIEW: 0,
        REJECTED: 0,
        RELEASED: 0,
        LOCKED: 0,
      };
      for (const post of vault.posts) {
        counts[post.status] = (counts[post.status] || 0) + 1;
      }
      counts.LOCKED = vault.posts.filter((post) => post.lock).length;
      response.counts = counts;
    }

    return jsonResponse(response);
  }

  if (url === '/api/posts/summaries' && method === 'GET') {
    const query = new URLSearchParams(input.split('?')[1] || '');
    const ids = String(query.get('ids') || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 100);
    const byId = new Map(vault.posts.map((post) => [post.id, post]));
    const posts = ids
      .map((id) => byId.get(id))
      .filter((post): post is PostRecord => Boolean(post))
      .map(summarizeOfflinePost);
    return jsonResponse({ posts });
  }

  if (url === '/api/posts/recommended' && method === 'GET') {
    const query = new URLSearchParams(input.split('?')[1] || '');
    const rawLimit = Number.parseInt(query.get('limit') || '3', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(10, Math.max(1, rawLimit)) : 3;
    const excludeId = query.get('excludeId');
    const affinity = vault.visitorProfile?.tagAffinity || {};
    const liked = new Set(vault.visitorProfile?.likedPostIds || []);

    const scored = vault.posts
      .filter((post) => post.status === 'RELEASED' && post.id !== excludeId)
      .map((post) => {
        let score = (post.tags || []).reduce(
          (sum, tag) => sum + Number(affinity[tag] || 0) * 3,
          0
        );
        if (liked.has(post.id)) score += 6;
        if (score === 0) score += 1;
        return { post, score };
      })
      .sort(
        (a, b) =>
          b.score - a.score || offlinePostTime(b.post) - offlinePostTime(a.post)
      );

    return jsonResponse({
      posts: scored.slice(0, limit).map((item) => summarizeOfflinePost(item.post)),
    });
  }

  if (url === '/api/graph' && method === 'GET') {
    const includeDrafts = Boolean(
      vault.currentUser &&
        (vault.currentUser.role === 'ADMIN' || vault.currentUser.role === 'EDITOR')
    );
    return jsonResponse({
      posts: vault.posts
        .filter((post) => includeDrafts || post.status === 'RELEASED')
        .map(summarizeOfflinePost),
    });
  }

  if (url === '/api/search' && method === 'GET') {
    const query = new URLSearchParams(input.split('?')[1] || '');
    const rawQuery = query.get('q') || '';
    const parsed = parseLogicalSearchQuery(rawQuery);
    if (!parsed.clauses.length) {
      return jsonResponse({
        matchedTags: [],
        matchedTypes: [],
        matchedTitlePosts: [],
        matchedContentPosts: [],
        totalCount: 0,
      });
    }

    const includeDrafts = Boolean(
      vault.currentUser &&
        (vault.currentUser.role === 'ADMIN' || vault.currentUser.role === 'EDITOR')
    );
    const candidatePosts = vault.posts.filter(
      (p) => includeDrafts || p.status === 'RELEASED'
    );

    const tagMap = new Map<string, { count: number; posts: { id: string; title: string; subtitle?: string; subsubtitle?: string }[] }>();
    for (const post of candidatePosts) {
      for (const tag of post.tags || []) {
        if (!tagMap.has(tag)) tagMap.set(tag, { count: 0, posts: [] });
        const item = tagMap.get(tag)!;
        item.count++;
        item.posts.push({
          id: post.id,
          title: post.title,
          subtitle: String(post.fields?.subtitle || ''),
          subsubtitle: String(post.fields?.subSubtitle || ''),
        });
      }
    }

    const matchedTags: { name: string; count: number; posts: { id: string; title: string }[] }[] = [];
    for (const [tagName, data] of tagMap.entries()) {
      const tagCorpus = [
        tagName,
        `#${tagName}`,
        ...data.posts.map((p) => `${p.title} ${p.subtitle || ''} ${p.subsubtitle || ''}`),
      ].join(' ');
      if (evaluateParsedQueryOnCorpus(parsed, tagCorpus)) {
        matchedTags.push({
          name: tagName,
          count: data.count,
          posts: data.posts.slice(0, 2).map((p) => ({ id: p.id, title: p.title })),
        });
      }
    }

    const typeMap = new Map<string, { count: number; posts: { id: string; title: string; subtitle?: string }[] }>();
    for (const post of candidatePosts) {
      const typeVal = String(post.fields?.type || '').trim();
      if (!typeVal) continue;
      if (!typeMap.has(typeVal)) typeMap.set(typeVal, { count: 0, posts: [] });
      const item = typeMap.get(typeVal)!;
      item.count++;
      item.posts.push({
        id: post.id,
        title: post.title,
        subtitle: String(post.fields?.subtitle || ''),
      });
    }

    const matchedTypes: { name: string; count: number; posts: { id: string; title: string }[] }[] = [];
    for (const [typeName, data] of typeMap.entries()) {
      const typeCorpus = [
        typeName,
        ...data.posts.map((p) => `${p.title} ${p.subtitle || ''}`),
      ].join(' ');
      if (evaluateParsedQueryOnCorpus(parsed, typeCorpus)) {
        matchedTypes.push({
          name: typeName,
          count: data.count,
          posts: data.posts.slice(0, 2).map((p) => ({ id: p.id, title: p.title })),
        });
      }
    }

    const matchedTitlePosts: SearchResults['matchedTitlePosts'] = [];
    const matchedContentPosts: SearchResults['matchedContentPosts'] = [];

    for (const post of candidatePosts) {
      const titleStr = post.title || '';
      const subStr = String(post.fields?.subtitle || '');
      const subSubStr = String(post.fields?.subSubtitle || '');
      const combinedHeadings = `${titleStr} ${subStr} ${subSubStr}`;

      if (evaluateParsedQueryOnCorpus(parsed, combinedHeadings)) {
        const posTerms = parsed.positiveTerms;
        const inTitle =
          posTerms.length === 0 ||
          posTerms.some((tItem) =>
            normalizeSearchString(titleStr).includes(normalizeSearchString(tItem))
          );
        const inSubtitle = posTerms.some((tItem) =>
          normalizeSearchString(subStr).includes(normalizeSearchString(tItem))
        );
        const inSubSubtitle = posTerms.some((tItem) =>
          normalizeSearchString(subSubStr).includes(normalizeSearchString(tItem))
        );

        matchedTitlePosts.push({
          post: summarizeOfflinePost(post) as any,
          inTitle,
          inSubtitle,
          inSubSubtitle,
        });
      }

      const bodyText = [
        String(post.fields?.abstract || ''),
        String(post.fields?.description || ''),
        String(post.fields?.resources || ''),
        post.rawMarkdown || '',
        ...(post.contentBlocks || []).map((b) =>
          [
            b.content,
            b.calloutTitle,
            ...(b.listItems?.map((li) => li.text) || []),
            ...(b.tableRows?.flatMap((r) => r) || []),
          ]
            .filter(Boolean)
            .join(' ')
        ),
      ].join(' ');

      if (evaluateParsedQueryOnCorpus(parsed, bodyText)) {
        const snippets = buildContentSnippets(post, parsed.positiveTerms, rawQuery);
        matchedContentPosts.push({
          post: summarizeOfflinePost(post) as any,
          snippets,
        });
      }
    }

    const totalCount =
      matchedTags.length +
      matchedTypes.length +
      matchedTitlePosts.length +
      matchedContentPosts.length;

    return jsonResponse({
      matchedTags,
      matchedTypes,
      matchedTitlePosts,
      matchedContentPosts,
      totalCount,
    });
  }

  if (url.startsWith('/api/posts/') && method === 'GET') {
    const idOrSlug = decodeURIComponent(url.replace('/api/posts/', '').split('/')[0]);
    const post = vault.posts.find(
      (candidate) => candidate.id === idOrSlug || candidate.slug === idOrSlug
    );
    if (!post) return jsonResponse({ error: 'Post not found' }, 404);
    return jsonResponse({ post });
  }

  if (url === '/api/posts' && method === 'POST') {
    const newPost: PostRecord = {
      id: `post-local-${Date.now().toString(36)}`,
      slug: `post-${Date.now().toString(36)}`,
      title: bodyObj.title || 'رساله آفلاین جدید',
      coverImage: bodyObj.coverImage || null,
      status: bodyObj.status || 'DRAFT',
      direction: bodyObj.direction || 'RTL',
      justifyParagraphs: Boolean(bodyObj.justifyParagraphs ?? true),
      contentBlocks: Array.isArray(bodyObj.contentBlocks) ? bodyObj.contentBlocks : [],
      rawMarkdown: bodyObj.rawMarkdown || '',
      obsidianFolder: bodyObj.obsidianFolder || null,
      authorId: vault.currentUser?.id || 'usr-local-vault',
      authorName: vault.currentUser?.displayName || 'نگارنده مخزن محلی',
      authorUsername: vault.currentUser?.username || 'local_writer',
      fields: bodyObj.fields || {},
      tags: Array.isArray(bodyObj.tags) ? bodyObj.tags : [],
      lock: null,
      createdAt: now,
      updatedAt: now,
      publishedAt: bodyObj.status === 'RELEASED' ? now : null,
    };
    vault.posts.unshift(newPost);
    saveLocalOfflineVault(vault);
    return jsonResponse({ post: newPost }, 201);
  }

  if (url.startsWith('/api/posts/') && method === 'PUT') {
    const id = url.replace('/api/posts/', '').split('/')[0];
    const idx = vault.posts.findIndex((p) => p.id === id);
    if (idx === -1) return jsonResponse({ error: 'Post not found' }, 404);
    const existing = vault.posts[idx];
    const updated: PostRecord = {
      ...existing,
      title: bodyObj.title ?? existing.title,
      coverImage: bodyObj.coverImage !== undefined ? bodyObj.coverImage : existing.coverImage,
      status: bodyObj.status ?? existing.status,
      direction: bodyObj.direction ?? existing.direction,
      justifyParagraphs:
        bodyObj.justifyParagraphs !== undefined
          ? Boolean(bodyObj.justifyParagraphs)
          : existing.justifyParagraphs,
      contentBlocks: bodyObj.contentBlocks ?? existing.contentBlocks,
      rawMarkdown: bodyObj.rawMarkdown ?? existing.rawMarkdown,
      fields: bodyObj.fields ?? existing.fields,
      tags: bodyObj.tags ?? existing.tags,
      updatedAt: now,
      publishedAt:
        bodyObj.status === 'RELEASED' && !existing.publishedAt ? now : existing.publishedAt,
    };
    vault.posts[idx] = updated;
    saveLocalOfflineVault(vault);
    return jsonResponse({ post: updated });
  }

  if (url.startsWith('/api/posts/') && method === 'DELETE' && !url.endsWith('/lock')) {
    const id = url.replace('/api/posts/', '');
    vault.posts = vault.posts.filter((p) => p.id !== id);
    saveLocalOfflineVault(vault);
    return jsonResponse({ ok: true });
  }

  if (url.endsWith('/lock')) {
    return jsonResponse({ acquired: true, released: true, lock: null });
  }

  // 4. FILES
  if (url === '/api/files' && method === 'GET') {
    const query = new URLSearchParams(input.split('?')[1] || '');
    const page = query.get('page') ? Math.max(1, parseInt(query.get('page') || '1', 10)) : null;
    const pageSize = query.get('pageSize') ? Math.min(100, Math.max(1, parseInt(query.get('pageSize') || '20', 10))) : null;

    let files = vault.files;
    let pagination;
    if (page !== null && pageSize !== null) {
      const total = files.length;
      files = files.slice((page - 1) * pageSize, page * pageSize);
      pagination = { page, pageSize, total, totalPages: Math.ceil(total / pageSize) || 1 };
    }
    return jsonResponse({ files, ...(pagination ? { pagination } : {}) });
  }

  // 5. VISITOR PROFILE, LIKES, NOTES & READING PROGRESS
  if (url === '/api/visitor/profile' && method === 'GET') {
    return jsonResponse({ profile: vault.visitorProfile });
  }

  if (url === '/api/visitor/consent' && method === 'POST') {
    vault.visitorProfile.consentAccepted = true;
    vault.visitorProfile.consentAcceptedAt = now;
    saveLocalOfflineVault(vault);
    return jsonResponse({ profile: vault.visitorProfile });
  }

  if (url === '/api/visitor/preferences' && method === 'PATCH') {
    const incoming = bodyObj.preferences || bodyObj || {};
    vault.visitorProfile.preferences = {
      ...vault.visitorProfile.preferences,
      ...incoming,
    };
    saveLocalOfflineVault(vault);
    return jsonResponse({ profile: vault.visitorProfile });
  }

  if (url === '/api/visitor/like' && method === 'POST') {
    const isLiked = toggleOfflineLike(vault, bodyObj.postId);
    saveLocalOfflineVault(vault);
    return jsonResponse({ profile: vault.visitorProfile, isLiked });
  }

  if (url === '/api/visitor/read-later' && method === 'POST') {
    const isReadLater = toggleOfflineReadLater(vault, bodyObj.postId);
    saveLocalOfflineVault(vault);
    return jsonResponse({ profile: vault.visitorProfile, isReadLater });
  }

  if (url === '/api/visitor/notes' && method === 'POST') {
    const { postId, selectedText, noteText = '', color = 'amber' } = bodyObj;
    const post = vault.posts.find((p) => p.id === postId);
    const newNote: ReaderNoteRecord = {
      id: `rnote-local-${Date.now().toString(36)}`,
      cookieHash: vault.visitorProfile.cookieHash,
      userId: vault.currentUser?.id || null,
      postId,
      postTitle: post?.title || '',
      selectedText: String(selectedText || '').trim(),
      noteText: String(noteText || '').trim(),
      color: color || 'amber',
      createdAt: now,
      updatedAt: now,
    };
    vault.visitorProfile.notes = [newNote, ...(vault.visitorProfile.notes || [])];
    saveLocalOfflineVault(vault);
    return jsonResponse({ noteId: newNote.id, profile: vault.visitorProfile }, 201);
  }

  if (url.startsWith('/api/visitor/notes/') && method === 'PATCH') {
    const noteId = url.replace('/api/visitor/notes/', '');
    vault.visitorProfile.notes = (vault.visitorProfile.notes || []).map((n) =>
      n.id === noteId
        ? {
            ...n,
            noteText: bodyObj.noteText !== undefined ? String(bodyObj.noteText) : n.noteText,
            updatedAt: now,
          }
        : n
    );
    saveLocalOfflineVault(vault);
    return jsonResponse({ profile: vault.visitorProfile });
  }

  if (url.startsWith('/api/visitor/notes/') && method === 'DELETE') {
    const noteId = url.replace('/api/visitor/notes/', '');
    vault.visitorProfile.notes = (vault.visitorProfile.notes || []).filter(
      (n) => n.id !== noteId
    );
    saveLocalOfflineVault(vault);
    return jsonResponse({ profile: vault.visitorProfile });
  }

  if (url === '/api/visitor/reading-progress' && method === 'POST') {
    const { postId, dwellSecondsDelta = 0, scrollPct = 0, incrementView = false } = bodyObj;
    const hist = vault.visitorProfile.readingHistory || [];
    const existingIdx = hist.findIndex((h) => h.postId === postId);
    const cleanScroll = Number(scrollPct) || 0;
    if (existingIdx === -1) {
      hist.unshift({
        postId,
        viewCount: 1,
        totalDwellSeconds: Number(dwellSecondsDelta) || 0,
        maxScrollPct: cleanScroll || 10,
        lastScrollPct: cleanScroll || 10,
        isLiked: false,
        isReadLater: false,
        readLaterAddedAt: null,
        firstReadAt: now,
        lastReadAt: now,
      });
    } else {
      const cur = hist[existingIdx];
      hist[existingIdx] = {
        ...cur,
        viewCount: cur.viewCount + (incrementView ? 1 : 0),
        totalDwellSeconds: cur.totalDwellSeconds + (Number(dwellSecondsDelta) || 0),
        maxScrollPct: Math.max(cur.maxScrollPct, cleanScroll),
        lastScrollPct: cleanScroll > 0 ? cleanScroll : (cur.lastScrollPct ?? cur.maxScrollPct ?? 0),
        lastReadAt: now,
      };
    }
    vault.visitorProfile.readingHistory = hist;
    saveLocalOfflineVault(vault);
    return jsonResponse({ profile: vault.visitorProfile });
  }

  if (url === '/api/visitor/reset' && method === 'POST') {
    vault.visitorProfile.readingHistory = [];
    vault.visitorProfile.likedPostIds = [];
    vault.visitorProfile.readLaterPostIds = [];
    vault.visitorProfile.notes = [];
    vault.visitorProfile.tagAffinity = {};
    saveLocalOfflineVault(vault);
    return jsonResponse({ profile: vault.visitorProfile });
  }

  if (url === '/api/visitor/event') {
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: true });
}

function toggleOfflineLike(
  vault: FolioOfflineVaultSnapshot,
  postId: string,
  forceOn?: boolean
): boolean {
  if (!postId) return false;
  const now = new Date().toISOString();
  const hist = vault.visitorProfile.readingHistory || [];
  const idx = hist.findIndex((h) => h.postId === postId);
  let nextLiked = true;

  if (idx === -1) {
    nextLiked = true;
    hist.unshift({
      postId,
      viewCount: 1,
      totalDwellSeconds: 0,
      maxScrollPct: 0,
      lastScrollPct: 0,
      isLiked: true,
      isReadLater: false,
      readLaterAddedAt: null,
      firstReadAt: now,
      lastReadAt: now,
    });
  } else {
    nextLiked = forceOn === true ? true : !hist[idx].isLiked;
    hist[idx] = { ...hist[idx], isLiked: nextLiked, lastReadAt: now };
  }

  vault.visitorProfile.readingHistory = hist;
  vault.visitorProfile.likedPostIds = hist.filter((h) => h.isLiked).map((h) => h.postId);
  const prevCount = vault.visitorProfile.postLikeCounts?.[postId] || 0;
  vault.visitorProfile.postLikeCounts = {
    ...vault.visitorProfile.postLikeCounts,
    [postId]: Math.max(0, prevCount + (nextLiked ? 1 : -1)),
  };
  return nextLiked;
}

function toggleOfflineReadLater(
  vault: FolioOfflineVaultSnapshot,
  postId: string,
  forceOn?: boolean
): boolean {
  if (!postId) return false;
  const now = new Date().toISOString();
  const hist = vault.visitorProfile.readingHistory || [];
  const idx = hist.findIndex((h) => h.postId === postId);
  let nextReadLater = true;

  if (idx === -1) {
    nextReadLater = true;
    hist.unshift({
      postId,
      viewCount: 0,
      totalDwellSeconds: 0,
      maxScrollPct: 0,
      lastScrollPct: 0,
      isLiked: false,
      isReadLater: true,
      readLaterAddedAt: now,
      firstReadAt: now,
      lastReadAt: now,
    });
  } else {
    nextReadLater = forceOn === true ? true : !hist[idx].isReadLater;
    hist[idx] = {
      ...hist[idx],
      isReadLater: nextReadLater,
      readLaterAddedAt: nextReadLater ? now : null,
    };
  }

  vault.visitorProfile.readingHistory = hist;
  vault.visitorProfile.readLaterPostIds = hist
    .filter((h) => h.isReadLater)
    .map((h) => h.postId);
  return nextReadLater;
}
