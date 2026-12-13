import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  parseLogicalSearchQuery,
  buildFts5MatchExpression,
  normalizeSearchString,
  buildContentSnippets,
  evaluateParsedQueryOnCorpus,
  type SearchResults,
} from './src/lib/searchQuery';

const PORT = parseInt(process.env.PORT || '3000', 10);
const AUTH_SECRET = process.env.AUTH_SECRET || 'folio_airgapped_hmac_secret_key_2026';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const MINIO_BUCKET_DIR = path.join(DATA_DIR, 'minio-bucket', 'folio-media-vault');

fs.mkdirSync(MINIO_BUCKET_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'folio.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ============================================================================
// 1. DATABASE INITIALIZATION (Mirrors prisma/schema.prisma)
// ============================================================================
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'EDITOR',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS field_definitions (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    label TEXT NOT NULL,
    type TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    is_required INTEGER NOT NULL DEFAULT 0,
    options TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    color TEXT NOT NULL DEFAULT '#9A3412',
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    cover_image TEXT,
    status TEXT NOT NULL DEFAULT 'DRAFT',
    direction TEXT NOT NULL DEFAULT 'LTR',
    justify_paragraphs INTEGER NOT NULL DEFAULT 0,
    content_blocks TEXT NOT NULL,
    raw_markdown TEXT NOT NULL,
    obsidian_folder TEXT,
    author_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    published_at TEXT,
    FOREIGN KEY (author_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS post_field_values (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    field_definition_id TEXT NOT NULL,
    string_value TEXT,
    number_value REAL,
    date_value TEXT,
    keyword_value TEXT,
    UNIQUE(post_id, field_definition_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (field_definition_id) REFERENCES field_definitions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    sha256_hash TEXT UNIQUE NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_key TEXT NOT NULL,
    public_url TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS post_media_links (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    media_asset_id TEXT NOT NULL,
    usage_context TEXT NOT NULL DEFAULT 'attachment',
    caption TEXT,
    UNIQUE(post_id, media_asset_id, usage_context),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (media_asset_id) REFERENCES media_assets(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS post_tags (
    post_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    PRIMARY KEY (post_id, tag_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS document_locks (
    post_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    acquired_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    username TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS visitor_profiles (
    cookie_hash TEXT PRIMARY KEY,
    consent_accepted INTEGER NOT NULL DEFAULT 0,
    consent_accepted_at TEXT,
    preferences_json TEXT NOT NULL DEFAULT '{}',
    tag_affinity_json TEXT NOT NULL DEFAULT '{}',
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS visitor_reading_history (
    cookie_hash TEXT NOT NULL,
    post_id TEXT NOT NULL,
    view_count INTEGER NOT NULL DEFAULT 1,
    total_dwell_seconds INTEGER NOT NULL DEFAULT 0,
    max_scroll_pct INTEGER NOT NULL DEFAULT 0,
    is_liked INTEGER NOT NULL DEFAULT 0,
    first_read_at TEXT NOT NULL,
    last_read_at TEXT NOT NULL,
    PRIMARY KEY (cookie_hash, post_id),
    FOREIGN KEY (cookie_hash) REFERENCES visitor_profiles(cookie_hash) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS visitor_events (
    id TEXT PRIMARY KEY,
    cookie_hash TEXT NOT NULL,
    category TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (cookie_hash) REFERENCES visitor_profiles(cookie_hash) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reader_notes (
    id TEXT PRIMARY KEY,
    cookie_hash TEXT NOT NULL,
    user_id TEXT,
    post_id TEXT NOT NULL,
    selected_text TEXT NOT NULL,
    note_text TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT 'amber',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS team_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

// Safe idempotent column migrations for linking cookies with user profiles & post moderation queue
try {
  const userCols = db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  if (!userCols.some((c) => c.name === 'linked_cookie_hash')) {
    db.prepare(`ALTER TABLE users ADD COLUMN linked_cookie_hash TEXT`).run();
  }
  const vpCols = db.prepare(`PRAGMA table_info(visitor_profiles)`).all() as { name: string }[];
  if (!vpCols.some((c) => c.name === 'user_id')) {
    db.prepare(`ALTER TABLE visitor_profiles ADD COLUMN user_id TEXT`).run();
  }
  const vhCols = db.prepare(`PRAGMA table_info(visitor_reading_history)`).all() as { name: string }[];
  if (!vhCols.some((c) => c.name === 'last_scroll_pct')) {
    db.prepare(`ALTER TABLE visitor_reading_history ADD COLUMN last_scroll_pct INTEGER NOT NULL DEFAULT 0`).run();
  }
  if (!vhCols.some((c) => c.name === 'is_read_later')) {
    db.prepare(`ALTER TABLE visitor_reading_history ADD COLUMN is_read_later INTEGER NOT NULL DEFAULT 0`).run();
  }
  if (!vhCols.some((c) => c.name === 'read_later_added_at')) {
    db.prepare(`ALTER TABLE visitor_reading_history ADD COLUMN read_later_added_at TEXT`).run();
  }
  const postCols = db.prepare(`PRAGMA table_info(posts)`).all() as { name: string }[];
  if (!postCols.some((c) => c.name === 'review_note')) {
    db.prepare(`ALTER TABLE posts ADD COLUMN review_note TEXT`).run();
  }
  if (!postCols.some((c) => c.name === 'reviewed_by')) {
    db.prepare(`ALTER TABLE posts ADD COLUMN reviewed_by TEXT`).run();
  }
  if (!postCols.some((c) => c.name === 'reviewed_at')) {
    db.prepare(`ALTER TABLE posts ADD COLUMN reviewed_at TEXT`).run();
  }
  if (!postCols.some((c) => c.name === 'submitted_at')) {
    db.prepare(`ALTER TABLE posts ADD COLUMN submitted_at TEXT`).run();
  }
} catch {
  // ignore if columns already exist
}

// Feed, filter, and hydration indexes (Phase 0 of docs/server-side-pagination.md)
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_posts_feed
    ON posts(status, published_at DESC, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_posts_slug
    ON posts(slug);
  CREATE INDEX IF NOT EXISTS idx_post_tags_tag
    ON post_tags(tag_id, post_id);
  CREATE INDEX IF NOT EXISTS idx_post_tags_post
    ON post_tags(post_id);
  CREATE INDEX IF NOT EXISTS idx_pfv_post
    ON post_field_values(post_id);
  CREATE INDEX IF NOT EXISTS idx_pfv_field
    ON post_field_values(field_definition_id);
  CREATE INDEX IF NOT EXISTS idx_locks_post
    ON document_locks(post_id);
  CREATE INDEX IF NOT EXISTS idx_history_cookie
    ON visitor_reading_history(cookie_hash, last_read_at DESC);
  CREATE INDEX IF NOT EXISTS idx_notes_cookie
    ON reader_notes(cookie_hash, created_at DESC);

  CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
    post_id UNINDEXED,
    status UNINDEXED,
    title,
    subtitle,
    subsubtitle,
    excerpt,
    body,
    tags,
    type,
    tokenize = 'unicode61'
  );

  CREATE TRIGGER IF NOT EXISTS trg_posts_fts_delete AFTER DELETE ON posts BEGIN
    DELETE FROM posts_fts WHERE post_id = old.id;
  END;
`);

const DEFAULT_ADMIN_MASTER_KEY = process.env.FOLIO_ADMIN_MASTER_KEY || 'FOLIO-ADMIN-MASTER-2026';
const DEFAULT_WRITER_INVITE_KEY = process.env.FOLIO_WRITER_INVITE_KEY || 'FOLIO-WRITER-INVITE-2026';

function ensureTeamSettingsSeeded() {
  const now = new Date().toISOString();
  const upsert = db.prepare(
    `INSERT OR IGNORE INTO team_settings (key, value, updated_at) VALUES (?, ?, ?)`
  );
  upsert.run('admin_master_key', DEFAULT_ADMIN_MASTER_KEY, now);
  upsert.run('writer_invite_key', DEFAULT_WRITER_INVITE_KEY, now);
  upsert.run('require_review_for_writers', '1', now);
}

ensureTeamSettingsSeeded();

function getTeamSettings() {
  const rows = db.prepare(`SELECT key, value, updated_at FROM team_settings`).all() as {
    key: string;
    value: string;
    updated_at: string;
  }[];
  const map: Record<string, string> = {};
  let latestUpdated = new Date().toISOString();
  for (const r of rows) {
    map[r.key] = r.value;
    if (r.updated_at > latestUpdated) latestUpdated = r.updated_at;
  }
  return {
    adminMasterKey: map.admin_master_key || DEFAULT_ADMIN_MASTER_KEY,
    writerInviteKey: map.writer_invite_key || DEFAULT_WRITER_INVITE_KEY,
    requireReviewForWriters: map.require_review_for_writers !== '0',
    updatedAt: latestUpdated,
  };
}

// ============================================================================
// 2. AAA SECURITY: PASSWORD HASHING & SIGNED SESSION TOKENS
// ============================================================================
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(derived, 'hex'));
}

interface SessionPayload {
  userId: string;
  username: string;
  displayName: string;
  role: 'ADMIN' | 'EDITOR' | 'READER';
  exp: number;
}

function signToken(payload: SessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', AUTH_SECRET).update(data).digest('base64url');
  if (sig !== expectedSig) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function logAudit(userId: string | null, username: string, action: string, details: string) {
  db.prepare(
    `INSERT INTO audit_logs (id, user_id, username, action, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`aud-${crypto.randomUUID().slice(0, 8)}`, userId, username, action, details, new Date().toISOString());
}

// ============================================================================
// 3. SEED INITIAL ADMIN USER, DYNAMIC FIELDS, MINIO ASSETS & EDITORIAL POSTS
// ============================================================================
export function ensureSystemDefaults() {
  ensureTeamSettingsSeeded();

  const now = new Date().toISOString();

  // 1. Ensure Dynamic Field Definitions (Persian canonical metadata fields)
  const insertField = db.prepare(`
    INSERT OR IGNORE INTO field_definitions (id, name, label, type, is_default, is_required, options, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const fieldSubtitleId = 'fld-subtitle';
  const fieldTypeId = 'fld-type';
  const fieldSubSubtitleId = 'fld-sub-subtitle';
  const fieldAbstractId = 'fld-abstract';
  const fieldResourcesId = 'fld-resources';
  const fieldDescId = 'fld-description';
  const fieldReadingTimeId = 'fld-reading-time';
  const fieldIssueDateId = 'fld-issue-date';
  const fieldEditionNumberId = 'fld-edition-number';

  insertField.run(fieldSubtitleId, 'subtitle', 'زیرعنوان', 'STRING', 1, 1, null, now);
  insertField.run(
    fieldTypeId,
    'type',
    'قالب اثر',
    'KEYWORD',
    1,
    1,
    JSON.stringify(['رساله پژوهشی', 'جستار تحلیلی', 'یادداشت میدانی', 'مطالعه آرشیوی', 'سندپژوهی', 'ترجمه و تصحیح']),
    now
  );
  insertField.run(fieldSubSubtitleId, 'subSubtitle', 'زیرعنوان فرعی (اختیاری)', 'STRING', 1, 0, null, now);
  insertField.run(fieldAbstractId, 'abstract', 'چکیده پژوهش', 'STRING', 1, 1, null, now);
  insertField.run(fieldResourcesId, 'resources', 'منابع و ارجاعات (اختیاری)', 'STRING', 1, 0, null, now);
  insertField.run(fieldDescId, 'description', 'توضیحات تکمیلی', 'STRING', 1, 0, null, now);
  insertField.run(fieldReadingTimeId, 'readingTime', 'زمان مطالعه (دقیقه)', 'NUMBER', 0, 0, null, now);
  insertField.run(fieldIssueDateId, 'issueDate', 'تاریخ انتشار', 'DATE', 0, 0, null, now);
  insertField.run(fieldEditionNumberId, 'issueNumber', 'شماره نشریه', 'NUMBER', 0, 0, null, now);

  // 2. Ensure primary Admin User exists (only 1 admin, no mock editors in fresh mode)
  const adminRow = db.prepare("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1").get();
  if (!adminRow) {
    const adminId = 'usr-admin-01';
    const insertUser = db.prepare(`
      INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at)
      VALUES (?, ?, ?, ?, 'ADMIN', 1, ?)
    `);
    insertUser.run(
      adminId,
      'admin',
      'آرشام میرزایی (سردبیر ارشد)',
      hashPassword(process.env.FOLIO_ADMIN_PASSWORD || 'admin123'),
      now
    );
    logAudit(adminId, 'admin', 'SYSTEM_BOOTSTRAP', 'راه‌اندازی اولیه سامانه فولیو و ایجاد حساب مدیر ارشد');
  }

  ensureCanonicalPostMetadata();
}

export function seedMockData(force = false) {
  ensureSystemDefaults();

  const releasedCount = (
    db.prepare("SELECT COUNT(*) as c FROM posts WHERE status = 'RELEASED'").get() as { c: number }
  ).c;
  if (!force && releasedCount > 0) return;

  const now = new Date().toISOString();

  const adminRow = db.prepare("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1").get() as
    | { id: string }
    | undefined;
  const adminId = adminRow?.id || 'usr-admin-01';

  // 1. Seed Mock Editor Users (elena & darius)
  const editorElenaId = 'usr-editor-02';
  const editorDariusId = 'usr-editor-03';

  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (id, username, display_name, password_hash, role, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `);
  insertUser.run(editorElenaId, 'elena', 'سهراب اخوان (پژوهشگر هنر و معماری)', hashPassword('editor123'), 'EDITOR', now);
  insertUser.run(editorDariusId, 'darius', 'پروانه رضوانی (متخصص نسخ خطی)', hashPassword('editor123'), 'EDITOR', now);

  logAudit(editorElenaId, 'elena', 'SYSTEM_SEED', 'ایجاد حساب‌های اولیه اعضای هیئت تحریریه در پایگاه داده');

  // 2. Seed Tags
  const insertTag = db.prepare(`
    INSERT OR IGNORE INTO tags (id, name, slug, color, created_at) VALUES (?, ?, ?, ?, ?)
  `);
  insertTag.run('tag-1', 'رساله پژوهشی', 'رساله-پژوهشی', '#1E40AF', now);
  insertTag.run('tag-2', 'سفال و سرامیک', 'سفال-و-سرامیک', '#1E40AF', now);
  insertTag.run('tag-3', 'مخزن اسناد ابسیدین', 'مخزن-اسناد-ابسیدین', '#1E40AF', now);
  insertTag.run('tag-4', 'معماری و هندسه', 'معماری-و-هندسه', '#1E40AF', now);
  insertTag.run('tag-5', 'کتاب‌آرایی و تذهیب', 'کتاب‌آرایی-و-تذهیب', '#1E40AF', now);
  insertTag.run('tag-6', 'یادداشت میدانی', 'یادداشت-میدانی', '#1E40AF', now);
  insertTag.run('tag-7', 'مطالعه آرشیوی', 'مطالعه-آرشیوی', '#1E40AF', now);

  // 4. Register Generated Editorial Assets in MinIO Storage Table with Real SHA-256 Deduplication
  const seedAssets = [
    {
      id: 'ast-arch-01',
      file: '/src/assets/images/persian_blue_archival_dome_1794840012968.jpg',
      name: 'گنبد-کاشی-لاجوردی-و-نور.jpg',
      caption: 'تصویر ۱ — هندسه کاشی‌کاری لاجوردی و توازن نور در معماری کلاسیک ایرانی.',
    },
    {
      id: 'ast-cer-02',
      file: '/src/assets/images/persian_cobalt_ceramics_studio_1794840013944.jpg',
      name: 'سفالینه‌های-لعاب-لاجوردی.jpg',
      caption: 'تصویر ۲ — ظروف سفالین لعاب‌دار لاجوردی و خمره‌های دست‌ساز سنتی بر روی میز کارگاه.',
    },
    {
      id: 'ast-bot-03',
      file: '/src/assets/images/lapis_lazuli_manuscript_folio_1794840017369.jpg',
      name: 'نسخه-خطی-لاجورد-و-طلا.jpg',
      caption: 'تصویر ۳ — صفحه‌آرایی نسخه خطی با مرکب لاجورد بدخشان و تذهیب طلایی بر کاغذ دست‌ساز سمرقندی.',
    },
    {
      id: 'ast-lib-04',
      file: '/src/assets/images/cool_editorial_library_archive_1794840018426.jpg',
      name: 'تالار-مطالعه-و-آرشیو.jpg',
      caption: 'تصویر ۴ — فضای آرام تالار مطالعه و آرشیو نسخه‌های پژوهشی با نورپردازی متوازن.',
    },
    {
      id: 'ast-int-05',
      file: '/src/assets/images/editorial_minimalist_interior_1794299351804.jpg',
      name: 'خلوت-پژوهش-تحریریه.jpg',
      caption: 'تصویر ۵ — میز پژوهش و مطالعه عمیق در فضای تحریریه با ترکیب نور سرد و روشنایی کهربایی.',
    },
  ];

  const insertAsset = db.prepare(`
    INSERT OR IGNORE INTO media_assets (id, sha256_hash, original_name, mime_type, size_bytes, storage_key, public_url, uploaded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const item of seedAssets) {
    const absPath = path.join(process.cwd(), item.file.replace(/^\//, ''));
    let buf: Buffer;
    if (fs.existsSync(absPath)) {
      buf = fs.readFileSync(absPath);
    } else {
      buf = Buffer.from(item.file);
    }
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const storageKey = `folio-media-vault/${sha256.slice(0, 16)}-${item.name}`;
    insertAsset.run(
      item.id,
      sha256,
      item.name,
      'image/jpeg',
      buf.byteLength,
      storageKey,
      item.file,
      'admin',
      now
    );
  }

  // 5. Seed Posts with Rich Persian Art & History Blocks, Media Groups, WikiLinks, Callouts, Math & Mermaid
  const post1Blocks = [
    {
      id: 'blk-101',
      type: 'paragraph',
      content:
        'در سنت معماری اصیل کویر مرکزی ایران، نور و سایه هرگز اموری تصادفی نبوده‌اند. معماران کهن با تراش حجم‌ها، چرخش ایوان‌ها و هندسه مقرنس، سایه را به ماده‌ای بنیادین بدل می‌ساختند—ماده‌ای که گذر تدریجی زمان خورشیدی را بر سطح آجرهای ختایی و سنگ‌های تیشه‌ای روایت می‌کند.',
      direction: 'RTL',
      justify: true,
    },
    {
      id: 'blk-102',
      type: 'callout',
      calloutVariant: 'note',
      calloutTitle: 'اصالت مخزن اسناد',
      content:
        'این جستار از پوشه مخزن ابسیدین `۰۱-معماری-سکوت/` استخراج شده و ۵ عکس میدانی پیوسته در شبکه نگارخانه زیر به نمایش درآمده‌اند. ارجاعات پیوندی مانند [[کیمیای سفال و سرامیک زرین‌فام نیشابور و کاشان]] و [[شاهنامه‌نگاری مکتب هرات و بایسنقری: رنگدانه‌ها و کتاب‌آرایی]] را دنبال کنید.',
      direction: 'RTL',
    },
    {
      id: 'blk-103',
      type: 'h2',
      content: '۰۱. گزارش تصویری و لوح‌های پیوسته میدانی (نگارخانه پنج‌گانه)',
      direction: 'RTL',
    },
    {
      id: 'blk-104',
      type: 'media-group',
      content: '۵ پیوست چندرسانه‌ای',
      mediaItems: seedAssets.map((a) => ({
        id: `mitem-${a.id}`,
        mediaAssetId: a.id,
        url: a.file,
        caption: a.caption,
        alt: a.name,
        originalName: a.name,
        mimeType: 'image/jpeg',
      })),
    },
    {
      id: 'blk-105',
      type: 'h2',
      content: '۰۲. آکوستیک، بازتاب صدا و تخلخل مصالح بومی',
      direction: 'RTL',
    },
    {
      id: 'blk-106',
      type: 'paragraph',
      content:
        'هنگامی که آجر قزاقی سنتی با ملات گچ نیم‌کوب و اندود کاه‌گل همراه می‌شود، زمان طنین آکوستیک در فضاهای گنبددار به آرامشی شگرف می‌رسد. با بهره‌گیری از رابطه سابین (Sabine)، آستانه جذب صوت در ایوان‌ها و حیاط‌های مرکزی قابل محاسبه است:',
      direction: 'RTL',
      justify: true,
    },
    {
      id: 'blk-107',
      type: 'math',
      content: 'RT_{60} = \\frac{0.161 \\cdot V}{\\sum_{i=1}^{n} S_i \\alpha_i} \\approx 0.48\\text{ ثانیه}',
    },
    {
      id: 'blk-108',
      type: 'table',
      content: '',
      tableRows: [
        ['پوشش سطح و مصالح', 'خاستگاه / کارگاه بومی', 'ضریب جذب صوت (۵۰۰ هرتز)', 'میزان بازتاب نور (Luminance)'],
        ['آجر ختایی سنتی دست‌ساز', 'کوره‌های دوشان‌تپه و یزد', '۰.۰۴', '۶۲٪ (اخرایی ملایم)'],
        ['اندود کاه‌گل نرم صاف‌شده', 'کارگاه‌های نایین و میبد', '۰.۳۸', '۵۴٪ (کاهی طبیعی)'],
        ['چوب چنار کهنسال اشباع', 'درودگری‌های سنتی اصفهان', '۰.۱۹', '۴۶٪ (عسلی گرم)'],
        ['گچبری دندان‌موشی و مقرنس', 'هنرمندان نطنز و ری', '۰.۱۱', '۷۸٪ (سفید شیری)'],
      ],
    },
    {
      id: 'blk-109',
      type: 'blockquote',
      content:
        '«معماری در جایی آغاز می‌شود که دو عنصر ساختمانی بدون هیچ تظاهر اضافی به هم می‌پیوندند و نور خورشید صداقت بافتار آنها را آشکار می‌سازد.»',
      direction: 'RTL',
    },
    {
      id: 'blk-110',
      type: 'mermaid',
      content:
        'graph LR\n  A[پوشه مخزن ابسیدین] -->|هش SHA-256| B(حذف داده‌های تکراری MinIO)\n  B --> C{آیا رسانه‌ها متوالی‌اند؟}\n  C -->|بله: ۲ یا بیشتر| D[نگارخانه مشبک ۴بخشی + لایت‌باکس]\n  C -->|تک‌تصویر| E[بخش تصویر تراز شده]',
    },
  ];

  const post2Blocks = [
    {
      id: 'blk-201',
      type: 'paragraph',
      content:
        'پیش از آنکه کیمیای لعاب زرین‌فام در کوره احیا بازتاب رنگین‌کمانی به خود بگیرد، گِل ورزداده رسوب رودخانه‌ای حافظه کانی‌های کهن را در خود نگه می‌دارد. در کارگاه‌های سنتی کاشان و سفالینه‌های سده چهارم نیشابور، چرخ سفالگری و کتیبه‌نگاری‌های پیرامون لبه ظروف با نظم کوفی، هویتی قدسی و متین خلق می‌کردند.',
      direction: 'RTL',
      justify: true,
    },
    {
      id: 'blk-202',
      type: 'media',
      content: seedAssets[1].caption,
      mediaUrl: seedAssets[1].file,
      mediaCaption: seedAssets[1].caption,
      mediaAlt: seedAssets[1].name,
      mediaAssetId: seedAssets[1].id,
      mediaWidth: 85,
      mediaAlign: 'center',
    },
    {
      id: 'blk-203',
      type: 'callout',
      calloutVariant: 'tip',
      calloutTitle: 'ارجاع درون‌متنی آرشیو',
      content:
        'دمای پخت کوره و ترکیب اکسید مس و نقره در این لعاب‌ها را با تخلخل سنگ در [[معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی]] و ساخت کاغذ در [[شاهنامه‌نگاری مکتب هرات و بایسنقری: رنگدانه‌ها و کتاب‌آرایی]] مقایسه کنید.',
      direction: 'RTL',
    },
    {
      id: 'blk-204',
      type: 'h2',
      content: 'اتمسفر کوره و یادداشت‌های فرایند کاهش اکسیژن (Reduction Firing)',
      direction: 'RTL',
    },
    {
      id: 'blk-205',
      type: 'ul',
      content: '',
      listItems: [
        { text: 'الک کردن گِل رس سرخ رودخانه‌ای از توری ۶۰ مِش فسفر برنز', checked: true },
        { text: 'پخت بیسکویت اولیه در دمای ۹۶۰ درجه سانتیگراد طی ۱۴ ساعت با کشش طبیعی هوا', checked: true },
        { text: 'پوشش لعاب قلع و اکسید نقره و اعمال شوک دودزا در کوره احیا', checked: false },
      ],
    },
  ];

  const post3Blocks = [
    {
      id: 'blk-301',
      type: 'paragraph',
      content:
        'برای سده‌های متمادی، کارگاه‌های کتاب‌آرایی هرات و تبریز با تکیه بر کاغذهای دست‌ساز سمرقندی و رنگدانه‌های طبیعی کانی‌ها نظیر لاجورد بدخشان، شنگرف و زر ناب، آثاری بی‌بدیل خلق نمودند. شیوه‌های آهارمهره کردن با نشاسته و سفیده تخم‌مرغ سبب می‌شد تا قلم موی موی گربه مویان بدون کوچک‌ترین لرزش بر صفحه جاری شود.',
      direction: 'RTL',
      justify: true,
    },
    {
      id: 'blk-302',
      type: 'media-group',
      content: '۳ پیوست تصویری',
      mediaItems: [seedAssets[2], seedAssets[3], seedAssets[4]].map((a) => ({
        id: `mitem-p3-${a.id}`,
        mediaAssetId: a.id,
        url: a.file,
        caption: a.caption,
        alt: a.name,
        originalName: a.name,
        mimeType: 'image/jpeg',
      })),
    },
    {
      id: 'blk-303',
      type: 'h2',
      content: 'شناسنامه نسخه‌شناسی و نگهداری اسناد آرشیوی',
      direction: 'RTL',
    },
    {
      id: 'blk-304',
      type: 'paragraph',
      content:
        'در مکتب هرات به هدایت کمال‌الدین بهزاد، ترکیب‌بندی فضایی از سطوح هندسی دقیق پیروی می‌کند که چشم بیننده را در مداری حلزونی میان پیکره‌ها و کتیبه‌های نستعلیق به حرکت درمی‌آورد. تناسب حاشیه‌ها و تعادل میان فضای منفی و زرنگاری، آرامش بصری کم‌نظیری ایجاد می‌کند.',
      direction: 'RTL',
      justify: true,
    },
    {
      id: 'blk-305',
      type: 'paragraph',
      content:
        'خوانندگان می‌توانند جهت نوشتار را از نوار بالایی متن بین راست‌به‌چپ و چپ‌به‌راست تغییر داده یا تراز متن پاراگراف‌ها را تنظیم کنند.',
      direction: 'RTL',
    },
  ];

  const post4Blocks = [
    {
      id: 'blk-401',
      type: 'paragraph',
      content:
        'این پیش‌نویس به واکاوی نحوه تولید الگوهای شبه‌بلوری (Quasicrystal) در گره‌چینی‌های سده پانزدهم مقبره درب امام اصفهان می‌پردازد؛ الگوهایی که پانصد سال پیش از کشف ریاضی پنروز (Penrose tiling) در غرب، توسط معماران و هندسه‌دانان ایرانی ترسیم شده بودند. برای مقایسه صوتی و نوری ر.ک به [[معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی]].',
      direction: 'RTL',
      justify: false,
    },
    {
      id: 'blk-402',
      type: 'media',
      content: seedAssets[4].caption,
      mediaUrl: seedAssets[4].file,
      mediaCaption: seedAssets[4].caption,
      mediaAlt: seedAssets[4].name,
      mediaAssetId: seedAssets[4].id,
      mediaWidth: 100,
      mediaAlign: 'center',
    },
  ];

  const insertPost = db.prepare(`
    INSERT OR IGNORE INTO posts (
      id, slug, title, cover_image, status, direction, justify_paragraphs,
      content_blocks, raw_markdown, obsidian_folder, author_id, created_at, updated_at, published_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertPost.run(
    'post-architecture-silence',
    'معماری-سکوت-هندسه-نور-سایه-مقرنس',
    'معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی',
    seedAssets[0].file,
    'RELEASED',
    'RTL',
    1,
    JSON.stringify(post1Blocks),
    '# معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی\n\nوارد شده از پوشه ابسیدین `۰۱-معماری-سکوت`.',
    '۰۱-معماری-سکوت',
    adminId,
    '2026-10-18T10:00:00.000Z',
    '2026-11-08T14:30:00.000Z',
    '2026-10-20T09:00:00.000Z'
  );

  insertPost.run(
    'post-tactile-clay',
    'کیمیای-سفال-و-سرامیک-زرین‌فام-نیشابور-کاشان',
    'کیمیای سفال و سرامیک زرین‌فام نیشابور و کاشان',
    seedAssets[1].file,
    'RELEASED',
    'RTL',
    1,
    JSON.stringify(post2Blocks),
    '# کیمیای سفال و سرامیک زرین‌فام نیشابور و کاشان\n\nوارد شده از پوشه ابسیدین `۰۲-سفال-و-لعاب`.',
    '۰۲-سفال-و-لعاب',
    editorElenaId,
    '2026-10-25T11:20:00.000Z',
    '2026-11-09T08:15:00.000Z',
    '2026-10-28T09:00:00.000Z'
  );

  insertPost.run(
    'post-botanical-herbarium',
    'شاهنامه‌نگاری-مکتب-هرات-بایسنقری-رنگدانه‌ها',
    'شاهنامه‌نگاری مکتب هرات و بایسنقری: رنگدانه‌ها و کتاب‌آرایی',
    seedAssets[2].file,
    'RELEASED',
    'RTL',
    1,
    JSON.stringify(post3Blocks),
    '# شاهنامه‌نگاری مکتب هرات و بایسنقری: رنگدانه‌ها و کتاب‌آرایی\n\nوارد شده از پوشه ابسیدین `۰۳-نگارگری-و-نسخ-خطی`.',
    '۰۳-نگارگری-و-نسخ-خطی',
    editorDariusId,
    '2026-11-01T15:00:00.000Z',
    '2026-11-09T18:45:00.000Z',
    '2026-11-03T12:00:00.000Z'
  );

  insertPost.run(
    'post-kyoto-alcove-draft',
    'هندسه-نقوش-اسلیمی-گره‌چینی-ریاضیات-عرفان',
    'هندسه نقوش اسلیمی و گره‌چینی: پیوند ریاضیات و عرفان در هنر ایرانی',
    seedAssets[4].file,
    'DRAFT',
    'RTL',
    0,
    JSON.stringify(post4Blocks),
    '# هندسه نقوش اسلیمی و گره‌چینی: پیوند ریاضیات و عرفان در هنر ایرانی\n\nپیش‌نویس در دست تحریریه.',
    '۰۴-پیش‌نویس-هندسه-مقدس',
    editorElenaId,
    '2026-11-09T20:00:00.000Z',
    now,
    null
  );

  // 7. Seed Post Media Links
  const insertLink = db.prepare(`
    INSERT OR IGNORE INTO post_media_links (id, post_id, media_asset_id, usage_context, caption)
    VALUES (?, ?, ?, ?, ?)
  `);
  seedAssets.forEach((a, idx) => {
    insertLink.run(`lnk-p1-${idx}`, 'post-architecture-silence', a.id, idx === 0 ? 'cover & media-group' : 'media-group', a.caption);
  });
  insertLink.run('lnk-p2-1', 'post-tactile-clay', seedAssets[1].id, 'cover & inline-figure', seedAssets[1].caption);
  insertLink.run('lnk-p3-1', 'post-botanical-herbarium', seedAssets[2].id, 'cover & media-group', seedAssets[2].caption);
  insertLink.run('lnk-p3-2', 'post-botanical-herbarium', seedAssets[3].id, 'media-group', seedAssets[3].caption);
  insertLink.run('lnk-p3-3', 'post-botanical-herbarium', seedAssets[4].id, 'media-group', seedAssets[4].caption);
  insertLink.run('lnk-p4-1', 'post-kyoto-alcove-draft', seedAssets[4].id, 'cover & inline-figure', seedAssets[4].caption);

  // 8. Seed Post Tags
  const insertPostTag = db.prepare(`INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)`);
  insertPostTag.run('post-architecture-silence', 'tag-1');
  insertPostTag.run('post-architecture-silence', 'tag-3');
  insertPostTag.run('post-architecture-silence', 'tag-4');
  insertPostTag.run('post-tactile-clay', 'tag-2');
  insertPostTag.run('post-botanical-herbarium', 'tag-1');
  insertPostTag.run('post-botanical-herbarium', 'tag-5');
  insertPostTag.run('post-kyoto-alcove-draft', 'tag-3');
  insertPostTag.run('post-kyoto-alcove-draft', 'tag-4');

  // 9. Seed active editor lock on the draft post
  const lockExpires = new Date(Date.now() + 1000 * 60 * 15).toISOString();
  db.prepare(`
    INSERT OR REPLACE INTO document_locks (post_id, user_id, username, display_name, acquired_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    'post-kyoto-alcove-draft',
    editorElenaId,
    'elena',
    'سهراب اخوان',
    now,
    lockExpires
  );

  ensureCanonicalPostMetadata();
  seedVisitorAnalyticsIfNeeded();
  seedPendingModerationPostIfNeeded();
  initOrRebuildPostFts();
  logAudit('usr-admin-01', 'admin', 'SYSTEM_MOCK_SEEDED', 'بارگذاری موفق داده‌های آزمایشی و نمونه برای محیط توسعه');
}

/**
 * Idempotent schema & metadata migration that ensures existing SQLite databases have
 * the canonical post metadata fields (subtitle, type, subSubtitle, abstract, resources)
 * and populates them on seeded posts.
 */
function ensureCanonicalPostMetadata() {
  const now = new Date().toISOString();
  const canonicalFields: {
    id: string;
    name: string;
    label: string;
    type: 'STRING' | 'NUMBER' | 'DATE' | 'KEYWORD';
    isDefault: number;
    isRequired: number;
    options: string[] | null;
  }[] = [
    {
      id: 'fld-subtitle',
      name: 'subtitle',
      label: 'زیرعنوان',
      type: 'STRING',
      isDefault: 1,
      isRequired: 1,
      options: null,
    },
    {
      id: 'fld-type',
      name: 'type',
      label: 'قالب اثر',
      type: 'KEYWORD',
      isDefault: 1,
      isRequired: 1,
      options: ['رساله پژوهشی', 'جستار تحلیلی', 'یادداشت میدانی', 'مطالعه آرشیوی', 'سندپژوهی', 'ترجمه و تصحیح'],
    },
    {
      id: 'fld-sub-subtitle',
      name: 'subSubtitle',
      label: 'زیرعنوان فرعی (اختیاری)',
      type: 'STRING',
      isDefault: 1,
      isRequired: 0,
      options: null,
    },
    {
      id: 'fld-abstract',
      name: 'abstract',
      label: 'چکیده پژوهش',
      type: 'STRING',
      isDefault: 1,
      isRequired: 1,
      options: null,
    },
    {
      id: 'fld-resources',
      name: 'resources',
      label: 'منابع و ارجاعات (اختیاری)',
      type: 'STRING',
      isDefault: 1,
      isRequired: 0,
      options: null,
    },
    {
      id: 'fld-description',
      name: 'description',
      label: 'توضیحات تکمیلی',
      type: 'STRING',
      isDefault: 1,
      isRequired: 0,
      options: null,
    },
  ];

  const fieldIdMap: Record<string, string> = {};
  for (const cf of canonicalFields) {
    const existing = db
      .prepare('SELECT id FROM field_definitions WHERE LOWER(name) = LOWER(?)')
      .get(cf.name) as { id: string } | undefined;
    if (existing) {
      fieldIdMap[cf.name] = existing.id;
      db.prepare(
        `UPDATE field_definitions SET label = ?, type = ?, is_default = ?, is_required = ?, options = COALESCE(?, options) WHERE id = ?`
      ).run(
        cf.label,
        cf.type,
        cf.isDefault,
        cf.isRequired,
        cf.options ? JSON.stringify(cf.options) : null,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO field_definitions (id, name, label, type, is_default, is_required, options, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        cf.id,
        cf.name,
        cf.label,
        cf.type,
        cf.isDefault,
        cf.isRequired,
        cf.options ? JSON.stringify(cf.options) : null,
        now
      );
      fieldIdMap[cf.name] = cf.id;
    }
  }

  // Remove deprecated "discipline" field definition if present in existing SQLite DB
  db.prepare(`DELETE FROM field_definitions WHERE LOWER(name) = 'discipline'`).run();

  // Migrate existing posts cover_image, inline media blocks, media_assets, and tag colors to Cool Persian Blue theme
  const imageMigrationMap: Record<string, string> = {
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

  const existingPostsForImg = db.prepare('SELECT id, cover_image, content_blocks FROM posts').all() as {
    id: string;
    cover_image: string | null;
    content_blocks: string;
  }[];
  const updatePostImg = db.prepare('UPDATE posts SET cover_image = ?, content_blocks = ? WHERE id = ?');
  for (const row of existingPostsForImg) {
    let nextCover = row.cover_image;
    let nextBlocks = row.content_blocks || '[]';
    let modified = false;
    for (const [oldImg, newImg] of Object.entries(imageMigrationMap)) {
      if (nextCover === oldImg) {
        nextCover = newImg;
        modified = true;
      }
      if (nextBlocks.includes(oldImg)) {
        nextBlocks = nextBlocks.split(oldImg).join(newImg);
        modified = true;
      }
    }
    if (modified) {
      updatePostImg.run(nextCover, nextBlocks, row.id);
    }
  }

  const updateAssetFile = db.prepare('UPDATE media_assets SET public_url = ? WHERE public_url = ?');
  for (const [oldImg, newImg] of Object.entries(imageMigrationMap)) {
    updateAssetFile.run(newImg, oldImg);
  }

  db.prepare(`UPDATE tags SET color = '#1E40AF'`).run();

  // Also ensure extra field definitions exist
  for (const fName of ['readingTime', 'issueDate', 'issueNumber']) {
    const row = db
      .prepare('SELECT id FROM field_definitions WHERE LOWER(name) = LOWER(?)')
      .get(fName) as { id: string } | undefined;
    if (row) fieldIdMap[fName] = row.id;
  }

  const upsertVal = (
    postId: string,
    fieldName: string,
    val: string | number,
    isKeyword = false,
    isNumber = false,
    isDate = false
  ) => {
    const fid = fieldIdMap[fieldName];
    if (!fid) return;
    const postExists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
    if (!postExists) return;
    db.prepare(
      `INSERT INTO post_field_values (id, post_id, field_definition_id, string_value, number_value, date_value, keyword_value)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(post_id, field_definition_id) DO UPDATE SET
         string_value = excluded.string_value,
         number_value = excluded.number_value,
         date_value = excluded.date_value,
         keyword_value = excluded.keyword_value`
    ).run(
      `pfv-${crypto.randomUUID().slice(0, 8)}`,
      postId,
      fid,
      !isKeyword && !isNumber && !isDate ? String(val) : null,
      isNumber ? Number(val) : null,
      isDate ? String(val) : null,
      isKeyword ? String(val) : null
    );
  };

  // Seed canonical metadata for the 4 initial posts
  upsertVal(
    'post-architecture-silence',
    'subtitle',
    'چگونگی دگرگونی نور خورشید به عنصری ساختاری توسط ایوان‌ها و روزن‌های کویری'
  );
  upsertVal('post-architecture-silence', 'type', 'رساله پژوهشی', true);
  upsertVal(
    'post-architecture-silence',
    'subSubtitle',
    'مجموعه پژوهش‌های معماری ایرانی و اقلیم کویر • سالنامه فولیو شماره ۱۴'
  );
  upsertVal(
    'post-architecture-silence',
    'abstract',
    'رساله‌ای جامع در باب بازشناسی نقش نور خورشید، آجرکاری ختایی و مقرنس در ساختار فضایی مساجد و کاروانسراهای کویری، همراه با سنجش تخلخل آکوستیک مصالح بر مبنای فرمول سابین.'
  );
  upsertVal(
    'post-architecture-silence',
    'resources',
    'پیرنیا، محمدکریم (۱۳۸۲). سبک‌شناسی معماری ایرانی — نشر سروش دانش\nسابین، والاس کلمنت (۱۹۲۲). مقالات برگزیده آکوستیک — انتشارات دانشگاه هاروارد\n[[کیمیای سفال و سرامیک زرین‌فام نیشابور و کاشان]] — داده‌های مقایسه‌ای تخلخل کانی‌ها\n[[شاهنامه‌نگاری مکتب هرات و بایسنقری: رنگدانه‌ها و کتاب‌آرایی]] — پایداری رنگدانه‌ها در برابر پرتو فرابنفش'
  );
  upsertVal(
    'post-architecture-silence',
    'description',
    'جستاری در باب بازشناسی نقش نور خورشید و مقرنس در ساختار فضایی مساجد و کاروانسراهای کویر مرکزی ایران.'
  );
  upsertVal('post-architecture-silence', 'readingTime', 7, false, true);
  upsertVal('post-architecture-silence', 'issueDate', '2026-10-20', false, false, true);
  upsertVal('post-architecture-silence', 'issueNumber', 14, false, true);

  upsertVal(
    'post-tactile-clay',
    'subtitle',
    'گِل سرخ رسوبی، لعاب‌های خاکستر و آهنگ آرام چرخ سفالگری در کارگاه‌های سنتی'
  );
  upsertVal('post-tactile-clay', 'type', 'جستار تحلیلی', true);
  upsertVal(
    'post-tactile-clay',
    'subSubtitle',
    'فرهنگ مادی و مردم‌نگاری کوره • یادداشت‌های پخت پاییزه'
  );
  upsertVal(
    'post-tactile-clay',
    'abstract',
    'کاوشی در کارگاه‌های کهن سفالگری کاشان و نیشابور که در آن گِل رسوبی، الک‌های فسفر برنز ۶۰ مِش، لعاب‌های زرین‌فام و اتمسفر کوره احیا، آثاری جاودان با کتیبه‌نگاری‌های کوفی پدید می‌آورند.'
  );
  upsertVal(
    'post-tactile-clay',
    'resources',
    'لیچ، برنارد (۱۹۴۰). کتاب سفالگر — ویرایش آرشیوی\nیاناگی، سوئه‌تسو (۱۹۷۲). صنعتگر ناشناخته: نگرشی به زیبایی‌شناسی شرق\n[[معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی]] — ترکیب معدنی سنگ‌ها'
  );
  upsertVal(
    'post-tactile-clay',
    'description',
    'کاوشی در کارگاه‌های سفالگری کاشان و نیشابور و ثبت هنر زرین‌فام در کوره احیا.'
  );
  upsertVal('post-tactile-clay', 'readingTime', 5, false, true);
  upsertVal('post-tactile-clay', 'issueDate', '2026-10-28', false, false, true);
  upsertVal('post-tactile-clay', 'issueNumber', 14, false, true);

  upsertVal(
    'post-botanical-herbarium',
    'subtitle',
    'کتاب‌آرایی با لاجورد و شنگرف بر بستر کاغذهای دست‌ساز ۳۰۰ گرمی سمرقندی'
  );
  upsertVal('post-botanical-herbarium', 'type', 'مطالعه آرشیوی', true);
  upsertVal(
    'post-botanical-herbarium',
    'subSubtitle',
    'لوح نسخه‌شناسی و نگارگری تیموری • شاهکار بایسنقری'
  );
  upsertVal(
    'post-botanical-herbarium',
    'abstract',
    'بررسی موشکافانه شیوه‌های تولید رنگدانه‌های کانی، آهارمهره کردن کاغذ کتان سمرقندی و ترکیب‌بندی هندسی در نگاره‌های شاهنامه بایسنقری مکتب هرات تحت نظارت کمال‌الدین بهزاد.'
  );
  upsertVal(
    'post-botanical-herbarium',
    'resources',
    'پژوهشکده حفاظت و مرمت آثار تاریخی — دستورالعمل نگهداری نسخ خطی کهن\nبررسی ماندگاری الیاف کتان در کاغذ سمرقندی (پژوهش آرشیوی هرات)\n[[معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی]] — آستانه نور محیطی مخازن'
  );
  upsertVal(
    'post-botanical-herbarium',
    'description',
    'بررسی شیوه‌های تولید رنگدانه‌های کانی و آهارمهره کردن کاغذ سمرقندی در شاهنامه بایسنقری مکتب هرات.'
  );
  upsertVal('post-botanical-herbarium', 'readingTime', 6, false, true);
  upsertVal('post-botanical-herbarium', 'issueDate', '2026-11-03', false, false, true);
  upsertVal('post-botanical-herbarium', 'issueNumber', 15, false, true);

  upsertVal(
    'post-kyoto-alcove-draft',
    'subtitle',
    'تحلیل ساختار شبه‌بلوری در گره پنج و ده درب امام اصفهان و پیوند آن با ریاضیات مدرن'
  );
  upsertVal('post-kyoto-alcove-draft', 'type', 'یادداشت میدانی', true);
  upsertVal(
    'post-kyoto-alcove-draft',
    'subSubtitle',
    'پیش‌نویس کارگاهی • بررسی میدانی کتیبه‌ها و تزیینات هندسی اصفهان'
  );
  upsertVal(
    'post-kyoto-alcove-draft',
    'abstract',
    'یادداشت‌های میدانی پیرامون ترسیم گره‌چینی‌های پیشرفته در بناهای تاریخی اصفهان و انطباق حیرت‌انگیز آنها با هندسه فرکتال و الگوهای کاشی‌کاری شبه‌بلوری روجر پنروز.'
  );
  upsertVal(
    'post-kyoto-alcove-draft',
    'resources',
    'لو، پیتر و استینهارت، پل (۲۰۰۷). هندسه شبه‌بلوری در معماری دوران اسلامی — مجله ساینس\n[[معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی]] — پیوندهای هندسی و نوری'
  );
  upsertVal(
    'post-kyoto-alcove-draft',
    'description',
    'یادداشت‌های میدانی در باب هندسه گره‌چینی در معماری ایران و انطباق آن با الگوهای شبه‌بلوری.'
  );
  upsertVal('post-kyoto-alcove-draft', 'readingTime', 4, false, true);
  upsertVal('post-kyoto-alcove-draft', 'issueDate', '2026-11-10', false, false, true);
  upsertVal('post-kyoto-alcove-draft', 'issueNumber', 15, false, true);

  // 10. Ensure `description` column exists on `tags` table and seed scholarly descriptions
  const tagCols = db.prepare(`PRAGMA table_info(tags)`).all() as { name: string }[];
  if (!tagCols.some((c) => c.name === 'description')) {
    db.prepare(`ALTER TABLE tags ADD COLUMN description TEXT NOT NULL DEFAULT ''`).run();
  }

  const canonicalTagDescriptions: Record<string, string> = {
    'رساله پژوهشی':
      'مجموعه تک‌نگاری‌ها و جستارهای بنیادین فولیو که با رویکرد تحلیلی، مستندات آزمایشگاهی و ارجاعات متقابل به بررسی عمیق یک پدیده در تاریخ هنر، معماری و تمدن ایرانی می‌پردازند.',
    'سفال و سرامیک':
      'پژوهش در دانش کانی‌شناسی گِل‌های رسوبی، شیمی لعاب‌های قلیایی و زرین‌فام، و فن‌آوری پخت در کوره‌های احیا از کارگاه‌های نیشابور و ری تا کاشان و میبد.',
    'مخزن اسناد ابسیدین':
      'یادداشت‌های شبکه‌ای و پرونده‌های واردشده از مخزن دانش ابسیدین (Obsidian Vault) که با پیوندهای دوطرفه [[WikiLinks]]، هش ضدتکرار SHA-256 و فراداده‌های استاندارد YAML سازماندهی شده‌اند.',
    'معماری و هندسه':
      'مطالعه تناسبات طلایی، هندسه مقرنس و گره‌چینی، رفتار آکوستیکی گنبدها و کارکرد سازه‌ای نور و سایه در بناهای تاریخی و اقلیم کویری ایران.',
    'کتاب‌آرایی و تذهیب':
      'واکاوی فنون سنتی صفحه‌آرایی نسخ خطی، ساخت کاغذهای دست‌ساز آهارمهره‌شده سمرقندی، استخراج رنگدانه‌های معدنی لاجورد و شنگرف، و هندسه نگارگری در مکاتب هرات، تبریز و شیراز.',
    'یادداشت میدانی':
      'مشاهدات مستقیم، برداشت‌های معمارانه، ثبت لایه‌های آسیب‌نگاری و مستندنگاری‌های حضوری پژوهشگران در کارگاه‌های سنتی و محوطه‌های تاریخی.',
    'مطالعه آرشیوی':
      'بررسی تطبیقی اسناد تاریخی، نسخ خطی کهن، وقف‌نامه‌ها و گزارش‌های آزمایشگاهی حفاظت و مرمت در مخازن موزه‌ای و کتابخانه‌های تخصصی.',
  };

  const updateTagDescStmt = db.prepare(
    `UPDATE tags SET description = ? WHERE name = ? AND (description IS NULL OR TRIM(description) = '')`
  );
  for (const [tagName, desc] of Object.entries(canonicalTagDescriptions)) {
    updateTagDescStmt.run(desc, tagName);
  }

  // Ensure seeded posts contain rich paragraphs explicitly mentioning the seeded tag phrases
  // so every Tag Page (/tags/:tag) synthesizes a multi-paragraph article across posts.
  const ensureParagraphOnPost = (
    postId: string,
    blockId: string,
    paragraphText: string,
    tagIdsToAttach: string[]
  ) => {
    const row = db
      .prepare('SELECT content_blocks FROM posts WHERE id = ?')
      .get(postId) as { content_blocks: string } | undefined;
    if (!row) return;
    try {
      const blocks = JSON.parse(row.content_blocks) as any[];
      if (!blocks.some((b) => b.id === blockId)) {
        blocks.push({
          id: blockId,
          type: 'paragraph',
          content: paragraphText,
          direction: 'RTL',
          justify: true,
        });
        db.prepare('UPDATE posts SET content_blocks = ? WHERE id = ?').run(
          JSON.stringify(blocks),
          postId
        );
      }
      const attachStmt = db.prepare(
        'INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)'
      );
      for (const tid of tagIdsToAttach) {
        attachStmt.run(postId, tid);
      }
    } catch {
      // ignore malformed JSON
    }
  };

  ensureParagraphOnPost(
    'post-architecture-silence',
    'blk-111-tag-synth',
    'در چارچوب این رساله پژوهشی، پیوند میان معماری و هندسه تنها به جنبه‌های بصری محدود نمی‌شود؛ بلکه هر یادداشت میدانی ثبت‌شده از ایوان‌های کویری نشان می‌دهد که تناسبات طاق‌ها با ویژگی‌های فیزیکی سفال و سرامیک و آجرهای لعاب‌دار هم‌افزایی دارد و تمامی این یافته‌ها در مخزن اسناد ابسیدین به صورت یک مطالعه آرشیوی یکپارچه مستند شده‌اند.',
    ['tag-1', 'tag-3', 'tag-4', 'tag-6', 'tag-7']
  );

  ensureParagraphOnPost(
    'post-tactile-clay',
    'blk-206-tag-synth',
    'بررسی‌های آزمایشگاهی در این رساله پژوهشی ثابت می‌کند که هنر سفال و سرامیک زرین‌فام کاشان، ریشه در درک عمیق استادکاران از معماری و هندسه نقوش کوفی و اسلیمی دارد. هر یادداشت میدانی از کوره‌های سنتی که در مخزن اسناد ابسیدین بایگانی شده، مکمل یک مطالعه آرشیوی درباره اشتراک رنگدانه‌های لعاب با هنر کتاب‌آرایی و تذهیب است.',
    ['tag-1', 'tag-2', 'tag-3', 'tag-4', 'tag-5', 'tag-6', 'tag-7']
  );

  ensureParagraphOnPost(
    'post-botanical-herbarium',
    'blk-306-tag-synth',
    'در این مطالعه آرشیوی و رساله پژوهشی پیرامون شاهنامه بایسنقری، سنت کتاب‌آرایی و تذهیب مکتب هرات به عنوان بازتابی مینیاتوری از معماری و هندسه بناهای تیموری تحلیل شده است. همچنین مقایسه طیف‌سنجی لاجورد و شنگرف با لعاب‌های سفال و سرامیک و ثبت مشاهدات در قالب یادداشت میدانی در مخزن اسناد ابسیدین، پیوستگی دانش مواد در تمدن ایرانی را آشکار می‌سازد.',
    ['tag-1', 'tag-2', 'tag-3', 'tag-4', 'tag-5', 'tag-6', 'tag-7']
  );
}

ensureSystemDefaults();

const releasedPostCount = (
  db.prepare("SELECT COUNT(*) as c FROM posts WHERE status = 'RELEASED'").get() as { c: number }
).c;

const SHOULD_SEED_MOCK_DATA =
  process.env.FOLIO_DISABLE_AUTO_SEED !== 'true' &&
  (releasedPostCount === 0 ||
    process.env.FOLIO_MOCK_DATA === 'true' ||
    process.env.FOLIO_LOAD_MOCK_DATA === 'true' ||
    process.env.SEED_MOCK_DATA === 'true' ||
    process.env.SEED_TEST_DATA === 'true' ||
    process.argv.includes('--mock') ||
    process.argv.includes('--seed'));

if (SHOULD_SEED_MOCK_DATA) {
  console.log('🌱 Seeding development test and mock data into SQLite...');
  seedMockData();
  console.log('✓ Development test and mock data loaded successfully.');
}

if (process.argv.includes('--seed-only')) {
  console.log('✨ Seed-only operation completed. Exiting.');
  process.exit(0);
}

function seedVisitorAnalyticsIfNeeded() {
  const visitorCount = (
    db.prepare('SELECT COUNT(*) as c FROM visitor_profiles').get() as { c: number }
  ).c;
  if (visitorCount > 0) return;

  const releasedPostRows = db
    .prepare("SELECT id, title FROM posts WHERE status = 'RELEASED'")
    .all() as { id: string; title: string }[];
  if (releasedPostRows.length === 0) return;

  const p0 = releasedPostRows[0]?.id;
  const p1 = releasedPostRows[1]?.id || p0;
  const p2 = releasedPostRows[2]?.id || p0;
  const p3 = releasedPostRows[3]?.id || p1;

  const nowMs = Date.now();
  const isoAgo = (minsAgo: number) => new Date(nowMs - minsAgo * 60000).toISOString();

  const sampleVisitors = [
    {
      hash: 'fl_8a4e91c2b703d5f1',
      consent: 1,
      consentAt: isoAgo(420),
      prefs: { darkMode: false, readerDirection: 'RTL', readerJustify: true },
      affinity: { 'معماری و هندسه': 12.5, 'رساله پژوهشی': 9.0, 'هندسه نقوش': 7.5 },
      firstSeen: isoAgo(430),
      lastSeen: isoAgo(18),
    },
    {
      hash: 'fl_3c9b04e8a16d72f9',
      consent: 1,
      consentAt: isoAgo(310),
      prefs: { darkMode: true, readerDirection: 'RTL', readerJustify: true },
      affinity: { 'کتاب‌آرایی و تذهیب': 14.0, 'سفال و سرامیک': 8.5, 'مطالعه آرشیوی': 6.0 },
      firstSeen: isoAgo(315),
      lastSeen: isoAgo(45),
    },
    {
      hash: 'fl_f17d62a940c8e3b5',
      consent: 1,
      consentAt: isoAgo(190),
      prefs: { darkMode: false, readerDirection: 'RTL', readerJustify: false },
      affinity: { 'سفال و سرامیک': 11.0, 'معماری و هندسه': 6.5, 'یادداشت میدانی': 5.5 },
      firstSeen: isoAgo(195),
      lastSeen: isoAgo(62),
    },
    {
      hash: 'fl_5e2a89d4c17b30a6',
      consent: 1,
      consentAt: isoAgo(95),
      prefs: { darkMode: true, readerDirection: 'RTL', readerJustify: true },
      affinity: { 'معماری و هندسه': 9.5, 'کتاب‌آرایی و تذهیب': 7.0 },
      firstSeen: isoAgo(98),
      lastSeen: isoAgo(12),
    },
  ];

  const insertProfile = db.prepare(`
    INSERT OR IGNORE INTO visitor_profiles (
      cookie_hash, consent_accepted, consent_accepted_at, preferences_json, tag_affinity_json, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const v of sampleVisitors) {
    insertProfile.run(
      v.hash,
      v.consent,
      v.consentAt,
      JSON.stringify(v.prefs),
      JSON.stringify(v.affinity),
      v.firstSeen,
      v.lastSeen
    );
  }

  const insertHistory = db.prepare(`
    INSERT OR IGNORE INTO visitor_reading_history (
      cookie_hash, post_id, view_count, total_dwell_seconds, max_scroll_pct, is_liked, first_read_at, last_read_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  if (p0) {
    insertHistory.run('fl_8a4e91c2b703d5f1', p0, 3, 215, 96, 1, isoAgo(400), isoAgo(25));
    insertHistory.run('fl_3c9b04e8a16d72f9', p0, 1, 95, 72, 1, isoAgo(280), isoAgo(280));
    insertHistory.run('fl_5e2a89d4c17b30a6', p0, 2, 140, 88, 1, isoAgo(90), isoAgo(15));
  }
  if (p1) {
    insertHistory.run('fl_8a4e91c2b703d5f1', p1, 2, 165, 84, 1, isoAgo(350), isoAgo(40));
    insertHistory.run('fl_3c9b04e8a16d72f9', p1, 3, 260, 100, 1, isoAgo(300), isoAgo(50));
    insertHistory.run('fl_f17d62a940c8e3b5', p1, 1, 78, 65, 0, isoAgo(180), isoAgo(180));
  }
  if (p2) {
    insertHistory.run('fl_3c9b04e8a16d72f9', p2, 2, 185, 92, 1, isoAgo(260), isoAgo(60));
    insertHistory.run('fl_f17d62a940c8e3b5', p2, 2, 150, 90, 1, isoAgo(170), isoAgo(65));
  }
  if (p3) {
    insertHistory.run('fl_5e2a89d4c17b30a6', p3, 1, 112, 78, 0, isoAgo(80), isoAgo(20));
    insertHistory.run('fl_f17d62a940c8e3b5', p3, 1, 94, 70, 1, isoAgo(150), isoAgo(70));
  }

  const insertEvent = db.prepare(`
    INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const seededEvents: Array<[string, string, string, string | null, Record<string, any>, number]> = [
    ['fl_8a4e91c2b703d5f1', 'FEATURE_USE', 'hero_search_query', null, { query: '«هندسه نور» و معماری', results: 4 }, 380],
    ['fl_8a4e91c2b703d5f1', 'FEATURE_USE', 'hero_operator_chip', 'EXACT', { operator: 'EXACT' }, 379],
    ['fl_8a4e91c2b703d5f1', 'FEATURE_USE', 'filter_menu_open', null, { screen: 'desktop' }, 340],
    ['fl_8a4e91c2b703d5f1', 'FEATURE_USE', 'filter_applied', 'type', { value: 'رساله پژوهشی' }, 338],
    ['fl_8a4e91c2b703d5f1', 'GRAPH_INTERACTION', 'graph_node_drag', p0 || 'post', { physicsAlpha: 0.75 }, 310],
    ['fl_8a4e91c2b703d5f1', 'GRAPH_INTERACTION', 'graph_hover_card_inspect', p1 || 'post', { nodeType: 'post' }, 308],
    ['fl_8a4e91c2b703d5f1', 'GRAPH_INTERACTION', 'graph_node_click', p1 || 'post', { navigated: true }, 307],
    ['fl_8a4e91c2b703d5f1', 'POST_ENGAGEMENT', 'post_recommendation_click', p1 || 'post', { source: 'posts_index_rail' }, 120],
    ['fl_3c9b04e8a16d72f9', 'FEATURE_USE', 'tag_article_view', 'کتاب‌آرایی و تذهیب', { tag: 'کتاب‌آرایی و تذهیب' }, 290],
    ['fl_3c9b04e8a16d72f9', 'GRAPH_INTERACTION', 'graph_hop_depth_change', '2', { hopDepth: 2 }, 275],
    ['fl_3c9b04e8a16d72f9', 'GRAPH_INTERACTION', 'graph_tag_nodes_toggle', 'true', { includeTagNodes: true }, 274],
    ['fl_3c9b04e8a16d72f9', 'GRAPH_INTERACTION', 'graph_hover_card_inspect', 'tag::معماری و هندسه', { nodeType: 'tag' }, 270],
    ['fl_3c9b04e8a16d72f9', 'FEATURE_USE', 'reader_preference_change', 'darkMode', { darkMode: true }, 260],
    ['fl_f17d62a940c8e3b5', 'FEATURE_USE', 'hero_search_query', null, { query: 'سفال یا تذهیب -میدانی', results: 3 }, 175],
    ['fl_f17d62a940c8e3b5', 'FEATURE_USE', 'hero_operator_chip', 'NOT', { operator: 'NOT' }, 174],
    ['fl_f17d62a940c8e3b5', 'GRAPH_INTERACTION', 'graph_reheat_physics', null, { action: 'reenergize' }, 160],
    ['fl_f17d62a940c8e3b5', 'GRAPH_INTERACTION', 'graph_filter_mode_change', 'wikilinks', { mode: 'wikilinks' }, 158],
    ['fl_5e2a89d4c17b30a6', 'FEATURE_USE', 'filter_menu_open', null, { screen: 'desktop' }, 85],
    ['fl_5e2a89d4c17b30a6', 'FEATURE_USE', 'tag_article_view', 'معماری و هندسه', { tag: 'معماری و هندسه' }, 75],
    ['fl_5e2a89d4c17b30a6', 'GRAPH_INTERACTION', 'graph_node_drag', p0 || 'post', { physicsAlpha: 0.75 }, 55],
    ['fl_5e2a89d4c17b30a6', 'POST_ENGAGEMENT', 'post_recommendation_click', p0 || 'post', { source: 'article_footer' }, 30],
  ];

  for (const [hash, category, action, targetId, meta, minsAgo] of seededEvents) {
    insertEvent.run(
      `evt-${crypto.randomUUID().slice(0, 8)}`,
      hash,
      category,
      action,
      targetId,
      JSON.stringify(meta),
      isoAgo(minsAgo)
    );
  }
}

// ============================================================================
// 4. HELPER QUERIES TO HYDRATE POSTS & MEDIA ASSETS
// ============================================================================
function cleanupExpiredLocks() {
  db.prepare(`DELETE FROM document_locks WHERE expires_at < ?`).run(new Date().toISOString());
}

type PostSortMode = 'NEWEST' | 'OLDEST' | 'TITLE' | 'READING_TIME';

function POST_FIELD_VALUE_EXPR(alias: string): string {
  return `COALESCE(${alias}.keyword_value, ${alias}.string_value, CAST(${alias}.number_value AS TEXT), ${alias}.date_value)`;
}

function parsePostSortMode(value: unknown): PostSortMode {
  const raw = String(value || '').trim().toUpperCase();
  if (raw === 'OLDEST' || raw === 'TITLE' || raw === 'READING_TIME') return raw;
  return 'NEWEST';
}

function buildPostSortSql(sort: PostSortMode): string {
  const issueDate = `COALESCE(
    (SELECT pfv.date_value FROM post_field_values pfv
     JOIN field_definitions fd ON pfv.field_definition_id = fd.id
     WHERE pfv.post_id = p.id AND fd.name = 'issueDate'),
    p.published_at, p.updated_at, p.created_at
  )`;
  switch (sort) {
    case 'OLDEST':
      return `${issueDate} ASC, p.id ASC`;
    case 'TITLE':
      return `p.title COLLATE NOCASE ASC, p.id ASC`;
    case 'READING_TIME':
      return `COALESCE(
        (SELECT pfv.number_value FROM post_field_values pfv
         JOIN field_definitions fd ON pfv.field_definition_id = fd.id
         WHERE pfv.post_id = p.id AND fd.name = 'readingTime'),
        0
      ) DESC, p.id DESC`;
    case 'NEWEST':
    default:
      return `${issueDate} DESC, p.id DESC`;
  }
}

// Summary projections never select raw_markdown. content_blocks is needed
// briefly on the server for card/graph metadata, but is stripped before send.
const POST_SUMMARY_COLUMNS = `p.id, p.slug, p.title, p.cover_image, p.status, p.direction,
  p.justify_paragraphs, p.content_blocks, p.obsidian_folder, p.author_id,
  p.review_note, p.reviewed_by, p.reviewed_at, p.submitted_at,
  p.created_at, p.updated_at, p.published_at`;

/**
 * Hydrates only the rows it is given. Child rows (fields, tags, locks) are
 * scoped to those post IDs instead of scanning the whole archive.
 */
function hydratePostRows(
  rows: any[],
  options: { includeContent?: boolean; includeMeta?: boolean } = {}
) {
  cleanupExpiredLocks();
  if (rows.length === 0) return [];
  const includeContent = options.includeContent !== false;
  const includeMeta = options.includeMeta !== false;
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(', ');

  const fieldRows = db
    .prepare(
      `SELECT pfv.*, fd.name as field_name, fd.type as field_type
       FROM post_field_values pfv
       JOIN field_definitions fd ON pfv.field_definition_id = fd.id
       WHERE pfv.post_id IN (${placeholders})`
    )
    .all(...ids) as any[];

  const tagRows = db
    .prepare(
      `SELECT pt.post_id, t.name
       FROM post_tags pt
       JOIN tags t ON pt.tag_id = t.id
       WHERE pt.post_id IN (${placeholders})`
    )
    .all(...ids) as any[];

  const lockRows = db
    .prepare(`SELECT * FROM document_locks WHERE post_id IN (${placeholders})`)
    .all(...ids) as any[];

  const fieldsByPost = new Map<string, any[]>();
  for (const fr of fieldRows) {
    const list = fieldsByPost.get(fr.post_id);
    if (list) list.push(fr);
    else fieldsByPost.set(fr.post_id, [fr]);
  }

  const tagsByPost = new Map<string, string[]>();
  for (const tr of tagRows) {
    const list = tagsByPost.get(tr.post_id);
    if (list) list.push(tr.name);
    else tagsByPost.set(tr.post_id, [tr.name]);
  }

  const locksByPost = new Map<string, any>(lockRows.map((l) => [l.post_id, l]));

  return rows.map((r) => {
    const fields: Record<string, string | number | null> = {};
    for (const fr of fieldsByPost.get(r.id) || []) {
      if (fr.field_type === 'NUMBER') fields[fr.field_name] = fr.number_value;
      else if (fr.field_type === 'DATE') fields[fr.field_name] = fr.date_value;
      else if (fr.field_type === 'KEYWORD') fields[fr.field_name] = fr.keyword_value;
      else fields[fr.field_name] = fr.string_value;
    }

    const tags = tagsByPost.get(r.id) || [];

    // Ensure canonical post metadata fields are always normalized
    if (!fields.abstract && fields.description) {
      fields.abstract = fields.description;
    }
    if (!fields.description && fields.abstract) {
      fields.description = fields.abstract;
    }
    if (fields.subtitle === undefined) fields.subtitle = '';
    if (fields.subSubtitle === undefined) fields.subSubtitle = '';
    if (fields.abstract === undefined) fields.abstract = '';
    if (fields.description === undefined) fields.description = '';
    if (fields.resources === undefined) fields.resources = '';
    if (!fields.type) {
      fields.type = tags[0] || 'Monograph';
    }

    const lockRow = locksByPost.get(r.id);

    let parsedBlocks: any[] = [];
    if (includeContent || includeMeta) {
      try {
        parsedBlocks = JSON.parse(r.content_blocks || '[]');
      } catch {
        parsedBlocks = [];
      }
    }

    const mediaPlateCount = includeMeta
      ? parsedBlocks.reduce((count, block) => {
          if (block?.type !== 'media-group' || !Array.isArray(block.mediaItems)) return count;
          return count + block.mediaItems.length;
        }, 0)
      : 0;

    const inlineTagCounts: Record<string, number> = {};
    if (includeMeta) {
      for (const block of parsedBlocks) {
        const content = typeof block?.content === 'string' ? block.content : '';
        if (!content) continue;
        for (const match of content.matchAll(/(?:^|\s)#([a-zA-Z0-9_\u0600-\u06FF-]+)/g)) {
          const tagName = match[1];
          if (tagName) inlineTagCounts[tagName] = (inlineTagCounts[tagName] || 0) + 1;
        }
      }
    }

    return {
      id: r.id,
      slug: r.slug,
      title: r.title,
      coverImage: r.cover_image,
      status: r.status,
      direction: r.direction,
      justifyParagraphs: Boolean(r.justify_paragraphs),
      contentBlocks: includeContent ? parsedBlocks : [],
      rawMarkdown: includeContent ? r.raw_markdown : '',
      mediaPlateCount,
      blockCount: includeMeta ? parsedBlocks.length : 0,
      inlineTags: includeMeta ? Object.keys(inlineTagCounts) : [],
      inlineTagCounts,
      obsidianFolder: r.obsidian_folder,
      authorId: r.author_id,
      authorName: r.author_name,
      authorUsername: r.author_username,
      fields,
      tags,
      lock: lockRow
        ? {
            postId: lockRow.post_id,
            userId: lockRow.user_id,
            username: lockRow.username,
            displayName: lockRow.display_name,
            acquiredAt: lockRow.acquired_at,
            expiresAt: lockRow.expires_at,
          }
        : null,
      reviewNote: r.review_note || null,
      reviewedBy: r.reviewed_by || null,
      reviewedAt: r.reviewed_at || null,
      submittedAt: r.submitted_at || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      publishedAt: r.published_at,
    };
  });
}

function getHydratedPosts(includeDrafts: boolean) {
  const rows = db
    .prepare(
      `SELECT p.*, u.display_name as author_name, u.username as author_username
       FROM posts p
       JOIN users u ON p.author_id = u.id
       ${includeDrafts ? '' : "WHERE p.status = 'RELEASED'"}
       ORDER BY COALESCE(p.published_at, p.updated_at) DESC`
    )
    .all() as any[];
  return hydratePostRows(rows, { includeContent: true });
}

function getReleasedFacets() {
  const tags = db
    .prepare(
      `SELECT t.name as name, COUNT(DISTINCT pt.post_id) as count
       FROM tags t
       JOIN post_tags pt ON pt.tag_id = t.id
       JOIN posts p ON pt.post_id = p.id
       WHERE p.status = 'RELEASED'
       GROUP BY t.id
       ORDER BY count DESC, t.name ASC`
    )
    .all() as { name: string; count: number }[];

  const types = db
    .prepare(
      `SELECT ${POST_FIELD_VALUE_EXPR('pfv')} as name, COUNT(DISTINCT pfv.post_id) as count
       FROM post_field_values pfv
       JOIN field_definitions fd ON pfv.field_definition_id = fd.id
       JOIN posts p ON pfv.post_id = p.id
       WHERE fd.name = 'type' AND p.status = 'RELEASED'
         AND ${POST_FIELD_VALUE_EXPR('pfv')} IS NOT NULL
         AND TRIM(${POST_FIELD_VALUE_EXPR('pfv')}) <> ''
       GROUP BY 1
       ORDER BY count DESC, name ASC`
    )
    .all() as { name: string; count: number }[];

  const fieldRows = db
    .prepare(
      `SELECT fd.name as field_name, ${POST_FIELD_VALUE_EXPR('pfv')} as value
       FROM post_field_values pfv
       JOIN field_definitions fd ON pfv.field_definition_id = fd.id
       JOIN posts p ON pfv.post_id = p.id
       WHERE p.status = 'RELEASED'
         AND fd.name NOT IN ('description', 'abstract', 'subtitle', 'subSubtitle', 'type', 'resources')
         AND ${POST_FIELD_VALUE_EXPR('pfv')} IS NOT NULL
         AND TRIM(${POST_FIELD_VALUE_EXPR('pfv')}) <> ''
       GROUP BY fd.name, value
       ORDER BY fd.name ASC, value ASC`
    )
    .all() as { field_name: string; value: string | number }[];

  const fieldValues: Record<string, string[]> = {};
  for (const row of fieldRows) {
    const value = String(row.value);
    if (!fieldValues[row.field_name]) fieldValues[row.field_name] = [];
    fieldValues[row.field_name].push(value);
  }

  const total = (
    db.prepare(`SELECT COUNT(*) as c FROM posts WHERE status = 'RELEASED'`).get() as { c: number }
  ).c;

  return { total, tags, types, fieldValues };
}

interface PagedPostsParams {
  page: number;
  pageSize: number;
  includeDrafts: boolean;
  statuses: string[];
  sort: PostSortMode;
  type?: string;
  tag?: string;
  locked?: boolean;
  dynamicFilters: Record<string, string>;
  search?: string;
  includeFacets: boolean;
  includeCounts: boolean;
}

function getPagedPosts(params: PagedPostsParams) {
  const where: string[] = [];
  const values: any[] = [];

  if (!params.includeDrafts) {
    where.push(`p.status = 'RELEASED'`);
  } else if (params.statuses.length > 0) {
    where.push(`p.status IN (${params.statuses.map(() => '?').join(', ')})`);
    values.push(...params.statuses);
  }

  if (params.type) {
    where.push(
      `EXISTS (
         SELECT 1 FROM post_field_values tpfv
         JOIN field_definitions tfd ON tpfv.field_definition_id = tfd.id
         WHERE tpfv.post_id = p.id AND tfd.name = 'type'
           AND ${POST_FIELD_VALUE_EXPR('tpfv')} = ?
       )`
    );
    values.push(params.type);
  }

  if (params.tag) {
    where.push(
      `EXISTS (
         SELECT 1 FROM post_tags tpt
         JOIN tags tt ON tpt.tag_id = tt.id
         WHERE tpt.post_id = p.id AND tt.name = ?
       )`
    );
    values.push(params.tag);
  }

  if (params.locked) {
    where.push(
      `EXISTS (
         SELECT 1 FROM document_locks dl
         WHERE dl.post_id = p.id
       )`
    );
  }

  for (const [fieldName, rawValue] of Object.entries(params.dynamicFilters || {})) {
    const filterValue = String(rawValue ?? '').trim();
    if (!filterValue || filterValue === 'ALL') continue;
    where.push(
      `EXISTS (
         SELECT 1 FROM post_field_values fpfv
         JOIN field_definitions ffd ON fpfv.field_definition_id = ffd.id
         WHERE fpfv.post_id = p.id AND ffd.name = ?
           AND LOWER(${POST_FIELD_VALUE_EXPR('fpfv')}) LIKE ?
       )`
    );
    values.push(fieldName, `%${filterValue.toLowerCase()}%`);
  }

  if (params.search) {
    const needle = `%${params.search.toLowerCase()}%`;
    where.push(
      `(LOWER(p.title) LIKE ?
        OR LOWER(COALESCE(p.raw_markdown, '')) LIKE ?
        OR EXISTS (
          SELECT 1 FROM post_field_values spfv
          JOIN field_definitions sfd ON spfv.field_definition_id = sfd.id
          WHERE spfv.post_id = p.id
            AND sfd.name IN ('description', 'abstract', 'subtitle', 'subSubtitle', 'resources')
            AND LOWER(COALESCE(${POST_FIELD_VALUE_EXPR('spfv')}, '')) LIKE ?
        ))`
    );
    values.push(needle, needle, needle);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const page = Math.max(1, params.page);
  const pageSize = Math.max(1, params.pageSize);
  const offset = (page - 1) * pageSize;

  let total = 0;
  let rows: any[] = [];

  if (params.sort === 'TITLE') {
    // SQLite has no Persian collation. Sort lightweight id/title rows with the
    // same Intl collator the client used, then fetch only the page's full rows.
    const idRows = db
      .prepare(`SELECT p.id, p.title FROM posts p ${whereSql}`)
      .all(...values) as { id: string; title: string }[];
    total = idRows.length;
    const collator = new Intl.Collator('fa');
    idRows.sort(
      (a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id)
    );
    const pageIds = idRows.slice(offset, offset + pageSize).map((row) => row.id);
    if (pageIds.length > 0) {
      const placeholders = pageIds.map(() => '?').join(', ');
      const fetched = db
        .prepare(
          `SELECT ${POST_SUMMARY_COLUMNS}, u.display_name as author_name, u.username as author_username
           FROM posts p
           JOIN users u ON p.author_id = u.id
           WHERE p.id IN (${placeholders})`
        )
        .all(...pageIds) as any[];
      const byId = new Map(fetched.map((row) => [row.id, row]));
      rows = pageIds.map((id) => byId.get(id)).filter(Boolean) as any[];
    }
  } else {
    total = (
      db.prepare(`SELECT COUNT(*) as c FROM posts p ${whereSql}`).get(...values) as { c: number }
    ).c;
    rows = db
      .prepare(
        `SELECT ${POST_SUMMARY_COLUMNS}, u.display_name as author_name, u.username as author_username
         FROM posts p
         JOIN users u ON p.author_id = u.id
         ${whereSql}
         ORDER BY ${buildPostSortSql(params.sort)}
         LIMIT ? OFFSET ?`
      )
      .all(...values, pageSize, offset) as any[];
  }

  const posts = hydratePostRows(rows, { includeContent: false });
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const response: Record<string, any> = {
    posts,
    pagination: { page, pageSize, total, totalPages },
  };

  if (params.includeFacets) {
    response.facets = getReleasedFacets();
  }

  if (params.includeCounts && params.includeDrafts) {
    const counts: Record<string, number> = {
      DRAFT: 0,
      PENDING_REVIEW: 0,
      REJECTED: 0,
      RELEASED: 0,
      LOCKED: 0,
    };
    const countRows = db
      .prepare(`SELECT status, COUNT(*) as c FROM posts GROUP BY status`)
      .all() as { status: string; c: number }[];
    for (const row of countRows) counts[row.status] = row.c;
    const locked = (
      db.prepare(`SELECT COUNT(DISTINCT post_id) as c FROM document_locks`).get() as { c: number }
    ).c;
    counts.LOCKED = locked;
    response.counts = counts;
  }

  return response;
}

function getPostSummariesByIds(ids: string[], includeDrafts: boolean) {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean))).slice(0, 100);
  if (uniqueIds.length === 0) return [];
  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT ${POST_SUMMARY_COLUMNS}, u.display_name as author_name, u.username as author_username
       FROM posts p
       JOIN users u ON p.author_id = u.id
       WHERE p.id IN (${placeholders})
       ${includeDrafts ? '' : "AND p.status = 'RELEASED'"}`
    )
    .all(...uniqueIds) as any[];
  const hydrated = hydratePostRows(rows, { includeContent: false });
  const byId = new Map(hydrated.map((post) => [post.id, post]));
  return uniqueIds.map((id) => byId.get(id)).filter(Boolean);
}

function getPostByIdOrSlug(idOrSlug: string, includeDrafts: boolean) {
  const row = db
    .prepare(
      `SELECT p.*, u.display_name as author_name, u.username as author_username
       FROM posts p
       JOIN users u ON p.author_id = u.id
       WHERE (p.id = ? OR p.slug = ?)
       ${includeDrafts ? '' : "AND p.status = 'RELEASED'"}
       LIMIT 1`
    )
    .get(idOrSlug, idOrSlug) as any;
  if (!row) return null;
  return hydratePostRows([row], { includeContent: true })[0];
}

function getGraphPosts(includeDrafts: boolean) {
  const rows = db
    .prepare(
      `SELECT ${POST_SUMMARY_COLUMNS}, u.display_name as author_name, u.username as author_username
       FROM posts p
       JOIN users u ON p.author_id = u.id
       ${includeDrafts ? '' : "WHERE p.status = 'RELEASED'"}
       ORDER BY COALESCE(p.published_at, p.updated_at) DESC`
    )
    .all() as any[];
  return hydratePostRows(rows, { includeContent: false });
}

function savePostFieldsAndTags(
  postId: string,
  fields?: Record<string, any>,
  tags?: string[],
  mediaAssetLinks?: { mediaAssetId?: string; url?: string; usageContext?: string; caption?: string }[]
) {
  if (fields && typeof fields === 'object') {
    for (const [key, val] of Object.entries(fields)) {
      if (val === undefined) continue;
      let fieldDef = db
        .prepare('SELECT * FROM field_definitions WHERE LOWER(name) = LOWER(?)')
        .get(key) as any;

      if (!fieldDef) {
        // Auto-register dynamic field if imported from Obsidian frontmatter
        const inferredType =
          typeof val === 'number'
            ? 'NUMBER'
            : /^\d{4}-\d{2}-\d{2}/.test(String(val))
            ? 'DATE'
            : String(val).length < 28
            ? 'KEYWORD'
            : 'STRING';
        const newId = `fld-${crypto.randomUUID().slice(0, 8)}`;
        const label = key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase());
        db.prepare(
          `INSERT INTO field_definitions (id, name, label, type, is_default, is_required, options, created_at)
           VALUES (?, ?, ?, ?, 0, 0, NULL, ?)`
        ).run(newId, key, label, inferredType, new Date().toISOString());
        fieldDef = db.prepare('SELECT * FROM field_definitions WHERE id = ?').get(newId);
      }

      const strVal = fieldDef.type === 'STRING' && val !== null ? String(val) : null;
      const numVal =
        fieldDef.type === 'NUMBER' && val !== null && val !== '' && !Number.isNaN(Number(val))
          ? Number(val)
          : null;
      const dateVal = fieldDef.type === 'DATE' && val !== null ? String(val) : null;
      const kwVal = fieldDef.type === 'KEYWORD' && val !== null ? String(val) : null;

      db.prepare(
        `INSERT INTO post_field_values (id, post_id, field_definition_id, string_value, number_value, date_value, keyword_value)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(post_id, field_definition_id) DO UPDATE SET
           string_value = excluded.string_value,
           number_value = excluded.number_value,
           date_value = excluded.date_value,
           keyword_value = excluded.keyword_value`
      ).run(`pfv-${crypto.randomUUID().slice(0, 8)}`, postId, fieldDef.id, strVal, numVal, dateVal, kwVal);
    }
  }

  if (Array.isArray(tags)) {
    db.prepare('DELETE FROM post_tags WHERE post_id = ?').run(postId);
    for (const rawTag of tags) {
      const clean = String(rawTag).trim();
      if (!clean) continue;
      const slug = clean.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || `tag-${crypto.randomUUID().slice(0, 4)}`;
      let tagRow = db.prepare('SELECT * FROM tags WHERE slug = ?').get(slug) as any;
      if (!tagRow) {
        const tid = `tag-${crypto.randomUUID().slice(0, 8)}`;
        db.prepare('INSERT INTO tags (id, name, slug, color, created_at) VALUES (?, ?, ?, ?, ?)').run(
          tid,
          clean,
          slug,
          '#9A3412',
          new Date().toISOString()
        );
        tagRow = { id: tid };
      }
      db.prepare('INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)').run(postId, tagRow.id);
    }
  }

  if (Array.isArray(mediaAssetLinks)) {
    db.prepare('DELETE FROM post_media_links WHERE post_id = ?').run(postId);
    for (const link of mediaAssetLinks) {
      let assetId = link.mediaAssetId;
      if (!assetId && link.url) {
        const matched = db
          .prepare('SELECT id FROM media_assets WHERE public_url = ?')
          .get(link.url) as any;
        if (matched) assetId = matched.id;
      }
      if (assetId) {
        db.prepare(
          `INSERT OR IGNORE INTO post_media_links (id, post_id, media_asset_id, usage_context, caption)
           VALUES (?, ?, ?, ?, ?)`
        ).run(
          `lnk-${crypto.randomUUID().slice(0, 8)}`,
          postId,
          assetId,
          link.usageContext || 'attachment',
          link.caption || null
        );
      }
    }
  }

  syncPostFts(postId);
}

function syncPostFts(postId: string) {
  try {
    const row = db
      .prepare(`SELECT p.id, p.status, p.title, p.raw_markdown, p.content_blocks FROM posts p WHERE p.id = ?`)
      .get(postId) as any;

    db.prepare(`DELETE FROM posts_fts WHERE post_id = ?`).run(postId);
    if (!row) return;

    const fieldRows = db
      .prepare(
        `SELECT fd.name, ${POST_FIELD_VALUE_EXPR('pfv')} as val
         FROM post_field_values pfv
         JOIN field_definitions fd ON pfv.field_definition_id = fd.id
         WHERE pfv.post_id = ?`
      )
      .all(postId) as { name: string; val: any }[];

    const fields: Record<string, string> = {};
    for (const f of fieldRows) {
      if (f.val != null) fields[f.name] = String(f.val);
    }

    const tagRows = db
      .prepare(
        `SELECT t.name
         FROM post_tags pt
         JOIN tags t ON pt.tag_id = t.id
         WHERE pt.post_id = ?`
      )
      .all(postId) as { name: string }[];
    const tagsStr = tagRows.map((t) => t.name).join(' ');

    let bodyText = row.raw_markdown || '';
    if (row.content_blocks) {
      try {
        const blocks = JSON.parse(row.content_blocks);
        if (Array.isArray(blocks)) {
          const parts: string[] = [];
          for (const b of blocks) {
            if (b.content) parts.push(b.content);
            if (b.calloutTitle) parts.push(b.calloutTitle);
            if (Array.isArray(b.listItems)) {
              for (const li of b.listItems) if (li?.text) parts.push(li.text);
            }
            if (Array.isArray(b.tableRows)) {
              for (const r of b.tableRows) {
                if (Array.isArray(r)) parts.push(r.filter(Boolean).join(' '));
              }
            }
          }
          if (parts.length > 0) {
            bodyText = parts.join(' ') + ' ' + bodyText;
          }
        }
      } catch {
        // Fall back to raw_markdown
      }
    }

    const excerpt = [fields.abstract, fields.description, fields.resources].filter(Boolean).join(' ');

    db.prepare(
      `INSERT INTO posts_fts (post_id, status, title, subtitle, subsubtitle, excerpt, body, tags, type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      postId,
      row.status,
      row.title || '',
      fields.subtitle || '',
      fields.subSubtitle || '',
      excerpt,
      bodyText,
      tagsStr,
      fields.type || ''
    );
  } catch (err) {
    console.error(`[FTS] Failed to sync post ${postId}:`, err);
  }
}

function initOrRebuildPostFts() {
  try {
    const postCount = (db.prepare(`SELECT COUNT(*) as c FROM posts`).get() as any).c;
    const ftsCount = (db.prepare(`SELECT COUNT(*) as c FROM posts_fts`).get() as any).c;
    if (postCount !== ftsCount) {
      db.prepare(`DELETE FROM posts_fts`).run();
      const allPosts = db.prepare(`SELECT id FROM posts`).all() as { id: string }[];
      for (const p of allPosts) {
        syncPostFts(p.id);
      }
    }
  } catch (err) {
    console.error('[FTS] Failed to init or rebuild FTS index:', err);
  }
}

function searchPostsCorpus(rawQuery: string, includeDrafts: boolean): SearchResults {
  const parsed = parseLogicalSearchQuery(rawQuery);
  if (!parsed.clauses.length) {
    return {
      matchedTags: [],
      matchedTypes: [],
      matchedTitlePosts: [],
      matchedContentPosts: [],
      totalCount: 0,
    };
  }

  const ftsMatch = buildFts5MatchExpression(parsed);
  let candidateIds: string[] | null = null;

  if (ftsMatch) {
    try {
      const ftsRows = db
        .prepare(
          `SELECT post_id
           FROM posts_fts
           WHERE posts_fts MATCH ?
           ${includeDrafts ? '' : "AND status = 'RELEASED'"}`
        )
        .all(ftsMatch) as { post_id: string }[];
      candidateIds = ftsRows.map((r) => r.post_id);
    } catch {
      candidateIds = null;
    }
  }

  let candidatePosts: any[];
  if (candidateIds && candidateIds.length > 0) {
    const placeholders = candidateIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT p.*, u.display_name as author_name, u.username as author_username
         FROM posts p
         JOIN users u ON p.author_id = u.id
         WHERE p.id IN (${placeholders})
         ${includeDrafts ? '' : "AND p.status = 'RELEASED'"}`
      )
      .all(...candidateIds) as any[];
    candidatePosts = hydratePostRows(rows, { includeContent: true });
  } else if (candidateIds && candidateIds.length === 0) {
    candidatePosts = [];
  } else {
    const rows = db
      .prepare(
        `SELECT p.*, u.display_name as author_name, u.username as author_username
         FROM posts p
         JOIN users u ON p.author_id = u.id
         ${includeDrafts ? '' : "WHERE p.status = 'RELEASED'"}`
      )
      .all() as any[];
    candidatePosts = hydratePostRows(rows, { includeContent: true });
  }

  // Category 1: matchedTags
  const allTagRows = db
    .prepare(
      `SELECT t.name, p.id as post_id, p.title as post_title,
              fsub.string_value as subtitle, fsubsub.string_value as subsubtitle
       FROM tags t
       JOIN post_tags pt ON t.id = pt.tag_id
       JOIN posts p ON pt.post_id = p.id
       LEFT JOIN post_field_values fsub ON p.id = fsub.post_id AND fsub.field_definition_id = (SELECT id FROM field_definitions WHERE name = 'subtitle')
       LEFT JOIN post_field_values fsubsub ON p.id = fsubsub.post_id AND fsubsub.field_definition_id = (SELECT id FROM field_definitions WHERE name = 'subSubtitle')
       ${includeDrafts ? '' : "WHERE p.status = 'RELEASED'"}
       ORDER BY p.published_at DESC`
    )
    .all() as { name: string; post_id: string; post_title: string; subtitle?: string; subsubtitle?: string }[];

  const tagMap = new Map<string, { count: number; posts: { id: string; title: string; subtitle?: string; subsubtitle?: string }[] }>();
  for (const row of allTagRows) {
    if (!tagMap.has(row.name)) {
      tagMap.set(row.name, { count: 0, posts: [] });
    }
    const item = tagMap.get(row.name)!;
    item.count++;
    item.posts.push({ id: row.post_id, title: row.post_title, subtitle: row.subtitle, subsubtitle: row.subsubtitle });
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

  // Category 2: matchedTypes
  const typeFieldDef = db.prepare(`SELECT id FROM field_definitions WHERE name = 'type'`).get() as { id: string } | undefined;
  const matchedTypes: { name: string; count: number; posts: { id: string; title: string }[] }[] = [];

  if (typeFieldDef) {
    const typeRows = db
      .prepare(
        `SELECT ${POST_FIELD_VALUE_EXPR('pfv')} as type_name, p.id as post_id, p.title as post_title,
                fsub.string_value as subtitle
         FROM post_field_values pfv
         JOIN posts p ON pfv.post_id = p.id
         LEFT JOIN post_field_values fsub ON p.id = fsub.post_id AND fsub.field_definition_id = (SELECT id FROM field_definitions WHERE name = 'subtitle')
         WHERE pfv.field_definition_id = ?
           AND ${POST_FIELD_VALUE_EXPR('pfv')} IS NOT NULL
           AND TRIM(${POST_FIELD_VALUE_EXPR('pfv')}) <> ''
           ${includeDrafts ? '' : "AND p.status = 'RELEASED'"}
         ORDER BY p.published_at DESC`
      )
      .all(typeFieldDef.id) as { type_name: string; post_id: string; post_title: string; subtitle?: string }[];

    const typeMap = new Map<string, { count: number; posts: { id: string; title: string; subtitle?: string }[] }>();
    for (const row of typeRows) {
      if (!typeMap.has(row.type_name)) {
        typeMap.set(row.type_name, { count: 0, posts: [] });
      }
      const item = typeMap.get(row.type_name)!;
      item.count++;
      item.posts.push({ id: row.post_id, title: row.post_title, subtitle: row.subtitle });
    }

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
  }

  // Category 3 & 4: matchedTitlePosts and matchedContentPosts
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

      const { contentBlocks, rawMarkdown, ...summaryPost } = post;
      matchedTitlePosts.push({
        post: summaryPost as any,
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
      ...(post.contentBlocks || []).map((b: any) =>
        [
          b.content,
          b.calloutTitle,
          ...(b.listItems?.map((li: any) => li.text) || []),
          ...(b.tableRows?.flatMap((r: any) => r) || []),
        ]
          .filter(Boolean)
          .join(' ')
      ),
    ].join(' ');

    if (evaluateParsedQueryOnCorpus(parsed, bodyText)) {
      const snippets = buildContentSnippets(post, parsed.positiveTerms, rawQuery);
      const { contentBlocks, rawMarkdown, ...summaryPost } = post;
      matchedContentPosts.push({
        post: summaryPost as any,
        snippets,
      });
    }
  }

  const totalCount =
    matchedTags.length +
    matchedTypes.length +
    matchedTitlePosts.length +
    matchedContentPosts.length;

  return {
    matchedTags,
    matchedTypes,
    matchedTitlePosts,
    matchedContentPosts,
    totalCount,
  };
}

function seedPendingModerationPostIfNeeded() {
  try {
    const existingPending = db
      .prepare(`SELECT id FROM posts WHERE id = 'post-pending-moderation-01'`)
      .get();
    if (existingPending) return;
    const editorUser = db
      .prepare(`SELECT id FROM users WHERE username = 'elena' LIMIT 1`)
      .get() as { id: string } | undefined;
    if (!editorUser) return;
    const now = new Date().toISOString();
    const blocks = [
      {
        id: 'blk-pend-1',
        type: 'h2',
        content: 'واکاوی هندسه بادگیرهای دوطبقه و کانال‌های تبخیر زیرزمینی',
        direction: 'RTL',
        justify: true,
      },
      {
        id: 'blk-pend-2',
        type: 'paragraph',
        content:
          'این رساله در نسخه آفلاین محلی توسط نگارنده تحریریه تدوین شده و پس از اتصال به سرور تیمی با کلید دعوت نویسندگان، جهت بررسی و تأیید نهایی سردبیر ارشد به صف انتشار ارسال گردیده است. پیوندهای متقابل با [[معماری سکوت: هندسه نور، سایه و مقرنس در کویر مرکزی]] در متن لحاظ شده‌اند.',
        direction: 'RTL',
        justify: true,
      },
    ];
    db.prepare(
      `INSERT INTO posts (
        id, slug, title, cover_image, status, direction, justify_paragraphs,
        content_blocks, raw_markdown, obsidian_folder, author_id,
        review_note, reviewed_by, reviewed_at, submitted_at,
        created_at, updated_at, published_at
      ) VALUES (?, ?, ?, ?, 'PENDING_REVIEW', 'RTL', 1, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, NULL)`
    ).run(
      'post-pending-moderation-01',
      'هندسه-بادگیرها-و-قنات‌های-کویری-یزد',
      'هندسه بادگیرها و قنات‌های کویری: ترمودینامیک جریان هوا در معماری یزد',
      '/src/assets/images/editorial_archival_architecture_1794299346633.jpg',
      JSON.stringify(blocks),
      '# هندسه بادگیرها و قنات‌های کویری: ترمودینامیک جریان هوا در معماری یزد\n\nاین رساله در نسخه آفلاین محلی تدوین و برای تأیید سردبیر ارسال شده است.',
      '۰۴-اقلیم-و-بادگیرها',
      editorUser.id,
      now,
      now,
      now
    );
    savePostFieldsAndTags(
      'post-pending-moderation-01',
      {
        subtitle: 'سنجش اختلاف فشار باد و برودت تبخیری در تالارهای تابستان‌نشین',
        type: 'رساله پژوهشی',
        subSubtitle: 'ارسال‌شده از نسخه محلی Tauri • در انتظار تأیید سردبیر',
        abstract:
          'بررسی میدانی عملکرد بادگیرهای چهارطرفه در ترکیب با حوضخانه‌ها و پایاب‌های قنات در بافت تاریخی یزد و نائین.',
        description:
          'بررسی میدانی عملکرد بادگیرهای چهارطرفه در ترکیب با حوضخانه‌ها و پایاب‌های قنات در بافت تاریخی یزد و نائین.',
        readingTime: 6,
        issueDate: now.slice(0, 10),
      },
      ['معماری و هندسه', 'رساله پژوهشی', 'مخزن اسناد ابسیدین'],
      []
    );
  } catch {
    // ignore seed errors
  }
}

initOrRebuildPostFts();

// ============================================================================
// 5. EXPRESS SERVER & REST API ROUTES
// ============================================================================
async function startServer() {
  const app = express();

  // Lightweight gzip for JSON API responses. The full archive is the largest
  // payload in the app, so compressing JSON covers the important case without
  // adding a dependency.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!acceptEncoding.includes('gzip')) {
      next();
      return;
    }
    const originalJson = res.json.bind(res);
    (res as any).json = (body: any) => {
      try {
        const raw = Buffer.from(JSON.stringify(body));
        if (raw.length < 1024) return originalJson(body);
        const compressed = zlib.gzipSync(raw);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', String(compressed.length));
        return res.end(compressed);
      } catch {
        return originalJson(body);
      }
    };
    next();
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/files/upload-binary') {
      next();
      return;
    }
    express.json({ limit: '250mb' })(req, res, next);
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/files/upload-binary') {
      next();
      return;
    }
    express.urlencoded({ limit: '250mb', extended: true })(req, res, next);
  });
  app.use(cookieParser());

  // Health check endpoint for Docker and monitoring
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'folio', timestamp: new Date().toISOString() });
  });

  // Serve MinIO local object storage files directly under /api/minio/folio-media-vault/:filename
  app.use('/api/minio/folio-media-vault', express.static(MINIO_BUCKET_DIR));

  // Serve bundled editorial assets directly in both dev and production
  app.use('/src/assets', express.static(path.join(process.cwd(), 'src', 'assets')));

  // Extract current user session on every request
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const cookieToken = req.cookies?.folio_session;
    const bearerHeader = req.headers.authorization;
    const bearerToken = bearerHeader?.startsWith('Bearer ') ? bearerHeader.slice(7) : undefined;
    (req as any).user = verifyToken(cookieToken || bearerToken);
    next();
  });

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user as SessionPayload | null;
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in at /auth.' });
      return;
    }
    next();
  };

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user as SessionPayload | null;
    if (!user || user.role !== 'ADMIN') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  };

  // --- AUTHENTICATION & READER ACCOUNT MERGE API ---
  app.get('/api/auth/presets', (_req: Request, res: Response) => {
    const adminExists = Boolean(
      db.prepare("SELECT id FROM users WHERE username = 'admin' AND is_active = 1").get()
    );
    const elenaExists = Boolean(
      db.prepare("SELECT id FROM users WHERE username = 'elena' AND is_active = 1").get()
    );
    const presets = [];
    if (adminExists) {
      presets.push({
        role: 'ADMIN',
        username: 'admin',
        displayName: 'مدیر مسئول (@admin)',
        passwordHint: 'admin123',
      });
    }
    if (elenaExists) {
      presets.push({
        role: 'EDITOR',
        username: 'elena',
        displayName: 'نویسنده تحریریه (@elena)',
        passwordHint: 'editor123',
      });
    }
    res.json({ presets });
  });

  const loginSchema = z.object({
    username: z.string().min(1),
    password: z.string().min(1),
    pendingLikePostId: z.string().optional(),
    pendingReadLaterPostId: z.string().optional(),
  });

  const registerReaderSchema = z.object({
    username: z
      .string()
      .min(2, 'نام کاربری باید حداقل ۲ نویسه باشد.')
      .max(40)
      .regex(/^[a-zA-Z0-9_.-]+$/, 'نام کاربری فقط می‌تواند شامل حروف انگلیسی، اعداد و نقطه/خط تیره باشد.'),
    displayName: z.string().min(2, 'نام نمایشی باید حداقل ۲ نویسه باشد.').max(80),
    password: z.string().min(4, 'گذرواژه باید حداقل ۴ نویسه باشد.').max(128),
    pendingLikePostId: z.string().optional(),
    pendingReadLaterPostId: z.string().optional(),
  });

  app.post('/api/auth/register-reader', (req: Request, res: Response) => {
    const parsed = registerReaderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'اطلاعات فرم نامعتبر است.' });
      return;
    }
    const { username, displayName, password, pendingLikePostId, pendingReadLaterPostId } = parsed.data;
    const cleanUsername = username.trim();
    const existing = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
      .get(cleanUsername);
    if (existing) {
      res.status(409).json({ error: `نام کاربری «${cleanUsername}» پیش‌تر ثبت شده است.` });
      return;
    }

    const sourceHash = resolveAndEnsureVisitorCookieHash(req, res);
    const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at, linked_cookie_hash)
       VALUES (?, ?, ?, ?, 'READER', 1, ?, ?)`
    ).run(id, cleanUsername, displayName.trim(), hashPassword(password), now, sourceHash);

    const canonicalHash = mergeCookieIntoUserProfile(sourceHash, id, req, res);

    if (pendingLikePostId) {
      applyLikeForCookieHash(canonicalHash, pendingLikePostId, true);
    }
    if (pendingReadLaterPostId) {
      applyReadLaterForCookieHash(canonicalHash, pendingReadLaterPostId, true);
    }

    const payload: SessionPayload = {
      userId: id,
      username: cleanUsername,
      displayName: displayName.trim(),
      role: 'READER',
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    };
    const token = signToken(payload);

    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('folio_session', token, {
      httpOnly: true,
      sameSite: isSecure ? 'none' : 'lax',
      secure: isSecure,
      path: '/',
      maxAge: 1000 * 60 * 60 * 24 * 7,
    });

    logAudit(
      id,
      cleanUsername,
      'READER_REGISTERED_MERGED',
      `ایجاد حساب خواننده و ادغام داده‌های کوکی (${canonicalHash}) در نمایه کاربری`
    );

    res.status(201).json({
      token,
      mergedCookieHash: canonicalHash,
      user: {
        id,
        username: cleanUsername,
        displayName: displayName.trim(),
        role: 'READER',
        isActive: true,
        createdAt: now,
        linkedCookieHash: canonicalHash,
      },
      profile: buildVisitorProfileResponse(canonicalHash),
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid username or password format.' });
      return;
    }
    const { username, password, pendingLikePostId, pendingReadLaterPostId } = parsed.data;
    const row = db
      .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)')
      .get(username.trim()) as any;

    if (!row || !row.is_active || !verifyPassword(password, row.password_hash)) {
      logAudit(null, username, 'LOGIN_FAILED', 'Invalid credentials or inactive account');
      res.status(401).json({ error: 'نام کاربری یا گذرواژه نادرست است.' });
      return;
    }

    const sourceHash = resolveAndEnsureVisitorCookieHash(req, res);
    const canonicalHash = mergeCookieIntoUserProfile(sourceHash, row.id, req, res);

    if (pendingLikePostId) {
      applyLikeForCookieHash(canonicalHash, pendingLikePostId, true);
    }
    if (pendingReadLaterPostId) {
      applyReadLaterForCookieHash(canonicalHash, pendingReadLaterPostId, true);
    }

    const payload: SessionPayload = {
      userId: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
    };
    const token = signToken(payload);

    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('folio_session', token, {
      httpOnly: true,
      sameSite: isSecure ? 'none' : 'lax',
      secure: isSecure,
      path: '/',
      maxAge: 1000 * 60 * 60 * 24 * 7,
    });

    logAudit(
      row.id,
      row.username,
      'LOGIN_SUCCESS',
      `ورود با نقش ${row.role} و همگام‌سازی کوکی (${canonicalHash})`
    );

    res.json({
      token,
      mergedCookieHash: canonicalHash,
      user: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        isActive: Boolean(row.is_active),
        createdAt: row.created_at,
        linkedCookieHash: canonicalHash,
      },
      profile: buildVisitorProfileResponse(canonicalHash),
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload | null;
    if (user) {
      logAudit(user.userId, user.username, 'LOGOUT', 'User signed out');
    }
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.clearCookie('folio_session', {
      path: '/',
      sameSite: isSecure ? 'none' : 'lax',
      secure: isSecure,
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req: Request, res: Response) => {
    const session = (req as any).user as SessionPayload | null;
    if (!session) {
      res.json({ user: null });
      return;
    }
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(session.userId) as any;
    if (!row || !row.is_active) {
      res.json({ user: null });
      return;
    }
    res.json({
      user: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        isActive: Boolean(row.is_active),
        createdAt: row.created_at,
        linkedCookieHash: row.linked_cookie_hash || null,
      },
    });
  });

  // --- ADMIN USERS MANAGEMENT API (/admin/users) ---
  app.get('/api/admin/users', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const page = req.query.page ? Math.max(1, parseInt(String(req.query.page), 10) || 1) : null;
    const pageSize = req.query.pageSize ? Math.min(100, Math.max(1, parseInt(String(req.query.pageSize), 10) || 20)) : null;

    let rows: any[];
    let total = 0;
    if (page !== null && pageSize !== null) {
      total = (db.prepare('SELECT COUNT(*) as count FROM users').get() as any).count;
      rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC LIMIT ? OFFSET ?').all(pageSize, (page - 1) * pageSize) as any[];
    } else {
      rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as any[];
      total = rows.length;
    }

    const auditRows = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 30').all() as any[];
    const responsePayload: any = {
      users: rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        role: r.role,
        isActive: Boolean(r.is_active),
        createdAt: r.created_at,
        linkedCookieHash: r.linked_cookie_hash || null,
      })),
      auditLogs: auditRows.map((a) => ({
        id: a.id,
        username: a.username,
        action: a.action,
        details: a.details,
        createdAt: a.created_at,
      })),
    };

    if (page !== null && pageSize !== null) {
      responsePayload.pagination = {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize) || 1,
      };
    }

    res.json(responsePayload);
  });

  const createUserSchema = z.object({
    username: z.string().min(2).max(40).regex(/^[a-zA-Z0-9_.-]+$/),
    displayName: z.string().min(2).max(80),
    password: z.string().min(6).max(128),
    role: z.enum(['ADMIN', 'EDITOR', 'READER']),
  });

  app.post('/api/admin/users', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Validation error' });
      return;
    }
    const { username, displayName, password, role } = parsed.data;
    const existing = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(username);
    if (existing) {
      res.status(409).json({ error: `Username "${username}" is already taken.` });
      return;
    }
    const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`
    ).run(id, username, displayName, hashPassword(password), role, now);

    const adminUser = (req as any).user as SessionPayload;
    logAudit(adminUser.userId, adminUser.username, 'USER_CREATED', `Created ${role} user @${username}`);

    res.status(201).json({
      user: {
        id,
        username,
        displayName,
        role,
        isActive: true,
        createdAt: now,
        linkedCookieHash: null,
      },
    });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const { id } = req.params;
    const { role, isActive, password, displayName } = req.body;
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (target.username === 'admin' && isActive === false) {
      res.status(400).json({ error: 'Cannot deactivate the primary seeded admin account.' });
      return;
    }
    const newRole = role || target.role;
    const newActive = typeof isActive === 'boolean' ? (isActive ? 1 : 0) : target.is_active;
    const newDisplayName = displayName || target.display_name;
    const newHash = password && String(password).length >= 6 ? hashPassword(String(password)) : target.password_hash;

    db.prepare(
      `UPDATE users SET role = ?, is_active = ?, display_name = ?, password_hash = ? WHERE id = ?`
    ).run(newRole, newActive, newDisplayName, newHash, id);

    const adminUser = (req as any).user as SessionPayload;
    logAudit(adminUser.userId, adminUser.username, 'USER_UPDATED', `Updated @${target.username} (role=${newRole}, active=${Boolean(newActive)})`);

    res.json({
      user: {
        id,
        username: target.username,
        displayName: newDisplayName,
        role: newRole,
        isActive: Boolean(newActive),
        createdAt: target.created_at,
        linkedCookieHash: target.linked_cookie_hash || null,
      },
    });
  });

  // --- DYNAMIC FIELDS & TAGS API ---
  app.get('/api/fields', (req: Request, res: Response) => {
    const page = req.query.page ? Math.max(1, parseInt(String(req.query.page), 10) || 1) : null;
    const pageSize = req.query.pageSize ? Math.min(100, Math.max(1, parseInt(String(req.query.pageSize), 10) || 20)) : null;

    let fields: any[];
    let totalFields = 0;
    if (page !== null && pageSize !== null) {
      totalFields = (db.prepare('SELECT COUNT(*) as count FROM field_definitions').get() as any).count;
      fields = db.prepare('SELECT * FROM field_definitions ORDER BY is_default DESC, created_at ASC LIMIT ? OFFSET ?').all(pageSize, (page - 1) * pageSize) as any[];
    } else {
      fields = db.prepare('SELECT * FROM field_definitions ORDER BY is_default DESC, created_at ASC').all() as any[];
      totalFields = fields.length;
    }

    const tags = db
      .prepare(
        `SELECT t.*, COUNT(pt.post_id) as post_count
         FROM tags t
         LEFT JOIN post_tags pt ON t.id = pt.tag_id
         GROUP BY t.id
         ORDER BY t.name ASC`
      )
      .all() as any[];

    const responsePayload: any = {
      fields: fields.map((f) => ({
        id: f.id,
        name: f.name,
        label: f.label,
        type: f.type,
        isDefault: Boolean(f.is_default),
        isRequired: Boolean(f.is_required),
        options: f.options ? JSON.parse(f.options) : [],
        createdAt: f.created_at,
      })),
      tags: tags.map((t) => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
        color: t.color,
        description: t.description || '',
        postCount: Number(t.post_count || 0),
      })),
    };

    if (page !== null && pageSize !== null) {
      responsePayload.pagination = {
        page,
        pageSize,
        total: totalFields,
        totalPages: Math.ceil(totalFields / pageSize) || 1,
      };
    }

    res.json(responsePayload);
  });

  const createFieldSchema = z.object({
    name: z.string().min(2).max(40).regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
    label: z.string().min(2).max(60),
    type: z.enum(['STRING', 'NUMBER', 'DATE', 'KEYWORD']),
    options: z.array(z.string()).optional(),
  });

  app.post('/api/admin/fields', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const parsed = createFieldSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid field schema' });
      return;
    }
    const { name, label, type, options } = parsed.data;
    const existing = db.prepare('SELECT id FROM field_definitions WHERE LOWER(name) = LOWER(?)').get(name);
    if (existing) {
      res.status(409).json({ error: `Field "${name}" already exists.` });
      return;
    }
    const id = `fld-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO field_definitions (id, name, label, type, is_default, is_required, options, created_at)
       VALUES (?, ?, ?, ?, 0, 0, ?, ?)`
    ).run(id, name, label, type, options && options.length > 0 ? JSON.stringify(options) : null, now);

    const adminUser = (req as any).user as SessionPayload;
    logAudit(adminUser.userId, adminUser.username, 'FIELD_CREATED', `Defined dynamic field "${label}" (${type})`);

    res.status(201).json({
      field: {
        id,
        name,
        label,
        type,
        isDefault: false,
        isRequired: false,
        options: options || [],
        createdAt: now,
      },
    });
  });

  app.delete('/api/admin/fields/:id', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const row = db.prepare('SELECT * FROM field_definitions WHERE id = ?').get(req.params.id) as any;
    if (!row) {
      res.status(404).json({ error: 'Field not found' });
      return;
    }
    if (row.is_default || row.name === 'description') {
      res.status(400).json({ error: 'The default "description" field cannot be deleted.' });
      return;
    }
    db.prepare('DELETE FROM field_definitions WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/admin/tags', requireAuth, (req: Request, res: Response) => {
    const { name, color, description } = req.body;
    if (!name || String(name).trim().length < 2) {
      res.status(400).json({ error: 'Tag name must be at least 2 characters.' });
      return;
    }
    const cleanName = String(name).trim();
    const cleanDescription = description ? String(description).trim() : '';
    const slug =
      cleanName
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '') || `tag-${crypto.randomUUID().slice(0, 4)}`;
    const existing = db.prepare('SELECT * FROM tags WHERE slug = ?').get(slug) as any;
    if (existing) {
      if (cleanDescription) {
        db.prepare('UPDATE tags SET description = ? WHERE id = ?').run(
          cleanDescription,
          existing.id
        );
      }
      const updated = db.prepare('SELECT * FROM tags WHERE id = ?').get(existing.id) as any;
      res.json({
        tag: {
          id: updated.id,
          name: updated.name,
          slug: updated.slug,
          color: updated.color,
          description: updated.description || '',
          postCount: 0,
        },
      });
      return;
    }
    const id = `tag-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO tags (id, name, slug, color, description, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, cleanName, slug, color || '#9A3412', cleanDescription, now);
    res.status(201).json({
      tag: {
        id,
        name: cleanName,
        slug,
        color: color || '#9A3412',
        description: cleanDescription,
        postCount: 0,
      },
    });
  });

  app.patch('/api/admin/tags/:id', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM tags WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Tag not found.' });
      return;
    }
    const nextName =
      req.body.name !== undefined && String(req.body.name).trim()
        ? String(req.body.name).trim()
        : existing.name;
    const nextDescription =
      req.body.description !== undefined
        ? String(req.body.description).trim()
        : existing.description || '';
    const nextColor =
      req.body.color !== undefined && String(req.body.color).trim()
        ? String(req.body.color).trim()
        : existing.color;

    db.prepare('UPDATE tags SET name = ?, description = ?, color = ? WHERE id = ?').run(
      nextName,
      nextDescription,
      nextColor,
      id
    );

    const adminUser = (req as any).user as SessionPayload;
    logAudit(
      adminUser.userId,
      adminUser.username,
      'TAG_UPDATED',
      `Updated tag #${nextName} description/metadata`
    );

    res.json({
      tag: {
        id,
        name: nextName,
        slug: existing.slug,
        color: nextColor,
        description: nextDescription,
      },
    });
  });

  app.delete('/api/admin/tags/:id', requireAuth, requireAdmin, (req: Request, res: Response) => {
    db.prepare('DELETE FROM tags WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  // --- POSTS API (Guest view sees RELEASED posts; Editor/Admin sees DRAFT + PENDING_REVIEW + REJECTED + RELEASED) ---
  app.get('/api/posts', (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload | null;
    const includeDrafts = Boolean(user && (user.role === 'ADMIN' || user.role === 'EDITOR'));

    const hasPagingIntent =
      req.query.page !== undefined ||
      req.query.pageSize !== undefined ||
      req.query.sort !== undefined ||
      req.query.type !== undefined ||
      req.query.tag !== undefined ||
      req.query.locked !== undefined ||
      req.query.status !== undefined ||
      req.query.q !== undefined ||
      req.query.facets !== undefined ||
      req.query.counts !== undefined ||
      Object.keys(req.query).some((key) => key.startsWith('field.'));

    // Back-compat: no paging intent returns the legacy full archive used by
    // exports, tag pages, offline vault sync, and older desktop clients.
    if (!hasPagingIntent) {
      const posts = getHydratedPosts(includeDrafts);
      res.json({ posts });
      return;
    }

    const rawPage = Number.parseInt(String(req.query.page || '1'), 10);
    const rawPageSize = Number.parseInt(String(req.query.pageSize || '24'), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const pageSize = Number.isFinite(rawPageSize)
      ? Math.min(100, Math.max(1, rawPageSize))
      : 24;
    const sort = parsePostSortMode(req.query.sort);

    const readFilterValue = (value: unknown): string | undefined => {
      if (typeof value !== 'string') return undefined;
      const trimmed = value.trim();
      if (!trimmed || trimmed === 'ALL') return undefined;
      return trimmed;
    };

    const dynamicFilters: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.query)) {
      if (!key.startsWith('field.')) continue;
      const fieldName = key.slice('field.'.length);
      const filterValue = readFilterValue(value);
      if (fieldName && filterValue) dynamicFilters[fieldName] = filterValue;
    }

    const statuses = includeDrafts
      ? String(req.query.status || '')
          .split(',')
          .map((status) => status.trim().toUpperCase())
          .filter((status) =>
            ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'RELEASED'].includes(status)
          )
      : [];

    const search = readFilterValue(req.query.q);

    res.json(
      getPagedPosts({
        page,
        pageSize,
        includeDrafts,
        statuses,
        sort,
        type: readFilterValue(req.query.type),
        tag: readFilterValue(req.query.tag),
        locked: req.query.locked === '1' || req.query.locked === 'true',
        dynamicFilters,
        search,
        includeFacets: req.query.facets === '1' || req.query.facets === 'true',
        includeCounts: req.query.counts === '1' || req.query.counts === 'true',
      })
    );
  });

  // Summary projection for shelves, related cards, and lightweight lookups.
  app.get('/api/posts/summaries', (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload | null;
    const includeDrafts = Boolean(user && (user.role === 'ADMIN' || user.role === 'EDITOR'));
    const ids = String(req.query.ids || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    res.json({ posts: getPostSummariesByIds(ids, includeDrafts) });
  });

  // Whole-corpus recommendation scoring. Only the selected summaries are sent
  // to the client, so the corpus never has to be downloaded for this feature.
  app.get('/api/posts/recommended', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const profile = buildVisitorProfileResponse(hash);
    const rawLimit = Number.parseInt(String(req.query.limit || '3'), 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(10, Math.max(1, rawLimit)) : 3;
    const excludeId =
      typeof req.query.excludeId === 'string' && req.query.excludeId.trim()
        ? req.query.excludeId.trim()
        : undefined;

    const rows = db
      .prepare(
        `SELECT p.id, p.slug, p.title, p.cover_image, p.status, p.direction,
                p.justify_paragraphs, p.obsidian_folder, p.author_id,
                p.review_note, p.reviewed_by, p.reviewed_at, p.submitted_at,
                p.created_at, p.updated_at, p.published_at,
                u.display_name as author_name, u.username as author_username
         FROM posts p
         JOIN users u ON p.author_id = u.id
         WHERE p.status = 'RELEASED'
         ${excludeId ? 'AND p.id != ?' : ''}
         ORDER BY COALESCE(p.published_at, p.updated_at) DESC`
      )
      .all(...(excludeId ? [excludeId] : [])) as any[];

    const summaries = hydratePostRows(rows, {
      includeContent: false,
      includeMeta: false,
    });
    const historyMap = new Map<string, any>(
      (profile.readingHistory || []).map((entry: any) => [entry.postId, entry])
    );
    const likedSet = new Set<string>(profile.likedPostIds || []);
    const affinity = profile.tagAffinity || {};

    const scored = summaries.map((post: any) => {
      let score = 0;
      let matchedTagCount = 0;
      for (const tagName of post.tags) {
        const weight = Number(affinity[tagName] || 0);
        if (weight > 0) {
          score += weight * 3;
          matchedTagCount += 1;
        }
      }

      const history = historyMap.get(post.id);
      const isLiked = Boolean(history?.isLiked || likedSet.has(post.id));
      if (isLiked) score += 6;
      if (history && (history.maxScrollPct || 0) > 0 && (history.maxScrollPct || 0) < 80) {
        score += 8;
      }
      if (matchedTagCount > 0) {
        score += !history || history.viewCount === 0 ? 10 : 4;
      }
      if (score === 0) score += 1;

      return { post, score };
    });

    const timeOf = (post: any) => {
      const parsed = Date.parse(String(post.publishedAt || post.updatedAt || post.createdAt || ''));
      return Number.isFinite(parsed) ? parsed : 0;
    };

    scored.sort((a, b) => b.score - a.score || timeOf(b.post) - timeOf(a.post));

    res.json({ posts: scored.slice(0, limit).map((item) => item.post) });
  });

  // Categorized search endpoint powered by SQLite FTS5 + logical boolean query parsing.
  // Replaces the lazy full-corpus download on the guest publication view (Phase 4).
  app.get('/api/search', (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload | null;
    const includeDrafts = Boolean(user && (user.role === 'ADMIN' || user.role === 'EDITOR'));
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json(searchPostsCorpus(q, includeDrafts));
  });

  // Lightweight corpus index for the knowledge graph, wiki links, and media
  // reference resolution. No article bodies are included.
  app.get('/api/graph', (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload | null;
    const releasedOnly = String(req.query.scope || '') === 'released';
    const includeDrafts =
      !releasedOnly && Boolean(user && (user.role === 'ADMIN' || user.role === 'EDITOR'));
    res.json({ posts: getGraphPosts(includeDrafts) });
  });

  // Full single-post payload for deep links that are not part of the current page.
  app.get('/api/posts/:idOrSlug', (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload | null;
    const includeDrafts = Boolean(user && (user.role === 'ADMIN' || user.role === 'EDITOR'));
    const post = getPostByIdOrSlug(String(req.params.idOrSlug || ''), includeDrafts);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    res.json({ post });
  });

  app.post('/api/posts', requireAuth, (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload;
    const {
      title = 'پیش‌نویس بدون عنوان',
      coverImage = null,
      status: rawRequestedStatus = 'DRAFT',
      direction = 'RTL',
      justifyParagraphs = true,
      contentBlocks = [],
      rawMarkdown = '',
      obsidianFolder = null,
      fields = {},
      tags = [],
      mediaAssetLinks = [],
    } = req.body;

    const teamConfig = getTeamSettings();
    let effectiveStatus: 'DRAFT' | 'PENDING_REVIEW' | 'REJECTED' | 'RELEASED' =
      rawRequestedStatus === 'RELEASED' ||
      rawRequestedStatus === 'PENDING_REVIEW' ||
      rawRequestedStatus === 'REJECTED'
        ? rawRequestedStatus
        : 'DRAFT';

    // Server-side moderation enforcement: Writers (EDITOR) cannot directly publish to RELEASED
    if (
      user.role !== 'ADMIN' &&
      teamConfig.requireReviewForWriters &&
      effectiveStatus === 'RELEASED'
    ) {
      effectiveStatus = 'PENDING_REVIEW';
    }

    const id = `post-${crypto.randomUUID().slice(0, 8)}`;
    const baseSlug =
      String(title)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '') || 'post';
    const slug = `${baseSlug}-${id.slice(-4)}`;
    const now = new Date().toISOString();
    const publishedAt = effectiveStatus === 'RELEASED' ? now : null;
    const submittedAt = effectiveStatus === 'PENDING_REVIEW' ? now : null;

    db.prepare(
      `INSERT INTO posts (
        id, slug, title, cover_image, status, direction, justify_paragraphs,
        content_blocks, raw_markdown, obsidian_folder, author_id,
        submitted_at, created_at, updated_at, published_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      title,
      coverImage,
      effectiveStatus,
      direction,
      justifyParagraphs ? 1 : 0,
      JSON.stringify(contentBlocks),
      rawMarkdown,
      obsidianFolder,
      user.userId,
      submittedAt,
      now,
      now,
      publishedAt
    );

    // Save dynamic field values (auto-create FieldDefinition if Obsidian import introduced a new frontmatter field)
    savePostFieldsAndTags(id, fields, tags, mediaAssetLinks);

    logAudit(
      user.userId,
      user.username,
      effectiveStatus === 'PENDING_REVIEW' ? 'POST_SUBMITTED_FOR_REVIEW' : 'POST_CREATED',
      `Created post "${title}" (${effectiveStatus})`
    );

    const created = getHydratedPosts(true).find((p) => p.id === id);
    res.status(201).json({ post: created });
  });

  app.put('/api/posts/:id', requireAuth, (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload;
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    // Check if locked by another user
    cleanupExpiredLocks();
    const activeLock = db.prepare('SELECT * FROM document_locks WHERE post_id = ?').get(id) as any;
    if (activeLock && activeLock.user_id !== user.userId && !req.body.forceTakeover) {
      res.status(423).json({
        error: `Document is currently being edited by ${activeLock.display_name}. Take over the lock to save changes.`,
        lock: activeLock,
      });
      return;
    }

    const {
      title = existing.title,
      coverImage = existing.cover_image,
      status: rawRequestedStatus = existing.status,
      direction = existing.direction,
      justifyParagraphs = Boolean(existing.justify_paragraphs),
      contentBlocks,
      rawMarkdown = existing.raw_markdown,
      fields,
      tags,
      mediaAssetLinks,
    } = req.body;

    const teamConfig = getTeamSettings();
    let effectiveStatus: string = rawRequestedStatus;

    // Writers cannot self-approve a post to RELEASED on the live server
    if (
      user.role !== 'ADMIN' &&
      teamConfig.requireReviewForWriters &&
      effectiveStatus === 'RELEASED' &&
      existing.status !== 'RELEASED'
    ) {
      effectiveStatus = 'PENDING_REVIEW';
    }

    const now = new Date().toISOString();
    const publishedAt =
      effectiveStatus === 'RELEASED' && !existing.published_at ? now : existing.published_at;
    const submittedAt =
      effectiveStatus === 'PENDING_REVIEW' && existing.status !== 'PENDING_REVIEW'
        ? now
        : existing.submitted_at || null;
    const nextReviewNote =
      effectiveStatus === 'PENDING_REVIEW' && existing.status === 'REJECTED'
        ? null
        : existing.review_note || null;

    db.prepare(
      `UPDATE posts SET
        title = ?, cover_image = ?, status = ?, direction = ?, justify_paragraphs = ?,
        content_blocks = ?, raw_markdown = ?, submitted_at = ?, review_note = ?,
        updated_at = ?, published_at = ?
       WHERE id = ?`
    ).run(
      title,
      coverImage,
      effectiveStatus,
      direction,
      justifyParagraphs ? 1 : 0,
      contentBlocks ? JSON.stringify(contentBlocks) : existing.content_blocks,
      rawMarkdown,
      submittedAt,
      nextReviewNote,
      now,
      publishedAt,
      id
    );

    if (fields || tags || mediaAssetLinks) {
      savePostFieldsAndTags(id, fields, tags, mediaAssetLinks);
    }

    if (effectiveStatus === 'PENDING_REVIEW' && existing.status !== 'PENDING_REVIEW') {
      logAudit(
        user.userId,
        user.username,
        'POST_SUBMITTED_FOR_REVIEW',
        `ارسال رساله «${title}» به صف بررسی و تأیید سردبیر`
      );
    }

    syncPostFts(id);
    const updated = getHydratedPosts(true).find((p) => p.id === id);
    res.json({ post: updated });
  });

  app.delete('/api/posts/:id', requireAuth, (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload;
    const { id } = req.params;
    db.prepare('DELETE FROM posts WHERE id = ?').run(id);
    logAudit(user.userId, user.username, 'POST_DELETED', `Deleted post ${id}`);
    res.json({ ok: true });
  });

  // --- ADMIN MODERATION QUEUE & TEAM SERVER SECRET KEYS API ---
  app.get('/api/admin/team-keys', requireAuth, requireAdmin, (_req: Request, res: Response) => {
    res.json({ config: getTeamSettings() });
  });

  app.put('/api/admin/team-keys', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const adminUser = (req as any).user as SessionPayload;
    const current = getTeamSettings();
    const nextAdminKey =
      typeof req.body.adminMasterKey === 'string' && req.body.adminMasterKey.trim().length >= 6
        ? req.body.adminMasterKey.trim()
        : current.adminMasterKey;
    const nextWriterKey =
      typeof req.body.writerInviteKey === 'string' && req.body.writerInviteKey.trim().length >= 6
        ? req.body.writerInviteKey.trim()
        : current.writerInviteKey;
    const nextRequireReview =
      typeof req.body.requireReviewForWriters === 'boolean'
        ? req.body.requireReviewForWriters
        : current.requireReviewForWriters;

    if (nextAdminKey === nextWriterKey) {
      res.status(400).json({
        error: 'کلید مادر مدیر ارشد و کلید دعوت نویسندگان نباید یکسان باشند.',
      });
      return;
    }

    const now = new Date().toISOString();
    const upsert = db.prepare(
      `INSERT INTO team_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    upsert.run('admin_master_key', nextAdminKey, now);
    upsert.run('writer_invite_key', nextWriterKey, now);
    upsert.run('require_review_for_writers', nextRequireReview ? '1' : '0', now);

    logAudit(
      adminUser.userId,
      adminUser.username,
      'TEAM_KEYS_UPDATED',
      `به‌روزرسانی کلیدهای اتصال تیمی و تنظیمات صف بررسی (نیاز به تأیید سردبیر: ${nextRequireReview ? 'فعال' : 'غیرفعال'})`
    );

    res.json({ config: getTeamSettings() });
  });

  app.post('/api/admin/posts/:id/review', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const adminUser = (req as any).user as SessionPayload;
    const { id } = req.params;
    const { decision, reviewNote = '' } = req.body;
    const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'رساله مورد نظر یافت نشد.' });
      return;
    }

    const now = new Date().toISOString();
    const cleanNote = String(reviewNote || '').trim();

    if (decision === 'APPROVE') {
      const publishedAt = existing.published_at || now;
      db.prepare(
        `UPDATE posts SET
          status = 'RELEASED',
          review_note = ?,
          reviewed_by = ?,
          reviewed_at = ?,
          published_at = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        cleanNote || null,
        adminUser.displayName || adminUser.username,
        now,
        publishedAt,
        now,
        id
      );

      logAudit(
        adminUser.userId,
        adminUser.username,
        'POST_APPROVED',
        `تأیید و انتشار عمومی رساله «${existing.title}»`
      );
    } else if (decision === 'REJECT') {
      db.prepare(
        `UPDATE posts SET
          status = 'REJECTED',
          review_note = ?,
          reviewed_by = ?,
          reviewed_at = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        cleanNote || 'نیازمند بازبینی و تکمیل مستندات پیش از انتشار در سرور.',
        adminUser.displayName || adminUser.username,
        now,
        now,
        id
      );

      logAudit(
        adminUser.userId,
        adminUser.username,
        'POST_REJECTED',
        `رد رساله «${existing.title}» با یادداشت اصلاحی: ${cleanNote || 'بدون توضیح'}`
      );
    } else {
      res.status(400).json({ error: 'تصمیم نامعتبر است (APPROVE یا REJECT).' });
      return;
    }

    syncPostFts(id);
    const updated = getHydratedPosts(true).find((p) => p.id === id);
    res.json({ post: updated });
  });

  // --- OFFLINE-TO-SERVER TEAM CONNECTION, DUAL-KEY ROLE GATEKEEPER & SELECTIVE SYNC API ---
  function resolveRoleFromTeamSecretKey(secretKey: string): 'ADMIN' | 'EDITOR' | null {
    const clean = String(secretKey || '').trim();
    if (!clean) return null;
    const settings = getTeamSettings();
    if (clean === settings.adminMasterKey) return 'ADMIN';
    if (clean === settings.writerInviteKey) return 'EDITOR';
    return null;
  }

  app.post('/api/team/verify-key', (req: Request, res: Response) => {
    const { secretKey = '' } = req.body || {};
    const assignedRole = resolveRoleFromTeamSecretKey(secretKey);
    if (!assignedRole) {
      res.status(403).json({
        valid: false,
        error:
          'کلید امنیتی سرور تیمی معتبر نیست. برای پیوستن به تیم، «کلید دعوت نویسندگان» یا «کلید مادر ادمین» را وارد فرمایید.',
      });
      return;
    }
    res.json({
      valid: true,
      assignedRole,
      roleLabel:
        assignedRole === 'ADMIN'
          ? 'مدیر ارشد سرور (Admin — دسترسی کامل و تأیید رساله‌ها)'
          : 'دبیر تحریریه و نویسنده تیم (Writer — نگارش و ارسال به صف تأیید)',
      requireReviewForWriters: getTeamSettings().requireReviewForWriters,
    });
  });

  app.post('/api/team/connect-account', (req: Request, res: Response) => {
    const {
      mode = 'register',
      secretKey = '',
      username = '',
      displayName = '',
      password = '',
    } = req.body || {};

    const assignedRole = resolveRoleFromTeamSecretKey(secretKey);
    if (!assignedRole) {
      res.status(403).json({
        error:
          'کلید امنیتی سرور نامعتبر است. بدون کلید دعوت تیم امکان اتصال یا ثبت‌نام در این سرور وجود ندارد.',
      });
      return;
    }

    const cleanUsername = String(username || '').trim();
    if (cleanUsername.length < 2 || !/^[a-zA-Z0-9_.-]+$/.test(cleanUsername)) {
      res.status(400).json({
        error: 'نام کاربری باید حداقل ۲ نویسه و شامل حروف انگلیسی، اعداد یا خط تیره باشد.',
      });
      return;
    }
    if (String(password || '').length < 4) {
      res.status(400).json({ error: 'گذرواژه باید حداقل ۴ نویسه باشد.' });
      return;
    }

    const sourceHash = resolveAndEnsureVisitorCookieHash(req, res);
    const now = new Date().toISOString();

    if (mode === 'login') {
      const existing = db
        .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)')
        .get(cleanUsername) as any;
      if (!existing || !existing.is_active || !verifyPassword(password, existing.password_hash)) {
        res.status(401).json({ error: 'نام کاربری یا گذرواژه حساب سرور نادرست است.' });
        return;
      }

      // Server-authoritative role enforcement: upgrade role if connecting with Admin Master Key, or upgrade READER to EDITOR
      const finalRole: 'ADMIN' | 'EDITOR' =
        assignedRole === 'ADMIN' || existing.role === 'ADMIN' ? 'ADMIN' : 'EDITOR';

      if (existing.role !== finalRole) {
        db.prepare('UPDATE users SET role = ? WHERE id = ?').run(finalRole, existing.id);
      }

      const canonicalHash = mergeCookieIntoUserProfile(sourceHash, existing.id, req, res);
      const payload: SessionPayload = {
        userId: existing.id,
        username: existing.username,
        displayName: existing.display_name,
        role: finalRole,
        exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
      };
      const token = signToken(payload);
      const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
      res.cookie('folio_session', token, {
        httpOnly: true,
        sameSite: isSecure ? 'none' : 'lax',
        secure: isSecure,
        path: '/',
        maxAge: 1000 * 60 * 60 * 24 * 7,
      });

      logAudit(
        existing.id,
        existing.username,
        'TEAM_INSTANCE_CONNECTED',
        `اتصال نسخه محلی به سرور تیمی با نقش ${finalRole} و ادغام کوکی (${canonicalHash})`
      );

      res.json({
        token,
        assignedRole: finalRole,
        mergedCookieHash: canonicalHash,
        user: {
          id: existing.id,
          username: existing.username,
          displayName: existing.display_name,
          role: finalRole,
          isActive: true,
          createdAt: existing.created_at,
          linkedCookieHash: canonicalHash,
        },
        profile: buildVisitorProfileResponse(canonicalHash),
      });
      return;
    }

    // mode === 'register'
    const existing = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
      .get(cleanUsername);
    if (existing) {
      res.status(409).json({
        error: `نام کاربری «${cleanUsername}» قبلاً در سرور ثبت شده است. لطفاً گزینه «ورود به حساب موجود» را انتخاب کنید.`,
      });
      return;
    }

    const cleanDisplayName = String(displayName || '').trim() || cleanUsername;
    const id = `usr-${crypto.randomUUID().slice(0, 8)}`;

    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at, linked_cookie_hash)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(id, cleanUsername, cleanDisplayName, hashPassword(password), assignedRole, now, sourceHash);

    const canonicalHash = mergeCookieIntoUserProfile(sourceHash, id, req, res);
    const payload: SessionPayload = {
      userId: id,
      username: cleanUsername,
      displayName: cleanDisplayName,
      role: assignedRole,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    };
    const token = signToken(payload);
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('folio_session', token, {
      httpOnly: true,
      sameSite: isSecure ? 'none' : 'lax',
      secure: isSecure,
      path: '/',
      maxAge: 1000 * 60 * 60 * 24 * 7,
    });

    logAudit(
      id,
      cleanUsername,
      'TEAM_MEMBER_REGISTERED',
      `ثبت‌نام از نسخه محلی در سرور تیمی با کلید امنیتی و دریافت نقش ${assignedRole}`
    );

    res.status(201).json({
      token,
      assignedRole,
      mergedCookieHash: canonicalHash,
      user: {
        id,
        username: cleanUsername,
        displayName: cleanDisplayName,
        role: assignedRole,
        isActive: true,
        createdAt: now,
        linkedCookieHash: canonicalHash,
      },
      profile: buildVisitorProfileResponse(canonicalHash),
    });
  });

  app.post('/api/team/sync-posts', requireAuth, (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload;
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const teamConfig = getTeamSettings();
    const now = new Date().toISOString();
    const syncedMap: Record<string, string> = {};
    let syncedCount = 0;

    for (const item of items) {
      const localPost = item?.localPost;
      if (!localPost || !localPost.title) continue;

      const requestedAction = item?.targetAction || 'DRAFT';
      let targetStatus: 'DRAFT' | 'PENDING_REVIEW' | 'RELEASED' = 'DRAFT';

      if (requestedAction === 'RELEASED') {
        targetStatus =
          user.role === 'ADMIN' || !teamConfig.requireReviewForWriters
            ? 'RELEASED'
            : 'PENDING_REVIEW';
      } else if (requestedAction === 'PENDING_REVIEW') {
        targetStatus = 'PENDING_REVIEW';
      } else {
        targetStatus = 'DRAFT';
      }

      const localId = String(localPost.id || `local-${crypto.randomUUID().slice(0, 6)}`);
      // Check if a post with same slug or title by this author already exists on server
      const existingById = db
        .prepare('SELECT id, published_at FROM posts WHERE id = ?')
        .get(localId) as { id: string; published_at: string | null } | undefined;

      const publishedAt =
        targetStatus === 'RELEASED' ? existingById?.published_at || now : null;
      const submittedAt = targetStatus === 'PENDING_REVIEW' ? now : null;

      if (existingById) {
        db.prepare(
          `UPDATE posts SET
            title = ?, cover_image = ?, status = ?, direction = ?, justify_paragraphs = ?,
            content_blocks = ?, raw_markdown = ?, obsidian_folder = ?,
            submitted_at = COALESCE(?, submitted_at),
            updated_at = ?, published_at = COALESCE(?, published_at)
           WHERE id = ?`
        ).run(
          localPost.title,
          localPost.coverImage || null,
          targetStatus,
          localPost.direction || 'RTL',
          localPost.justifyParagraphs ? 1 : 0,
          JSON.stringify(localPost.contentBlocks || []),
          localPost.rawMarkdown || '',
          localPost.obsidianFolder || null,
          submittedAt,
          now,
          publishedAt,
          existingById.id
        );
        savePostFieldsAndTags(
          existingById.id,
          localPost.fields || {},
          localPost.tags || [],
          []
        );
        syncedMap[localId] = existingById.id;
        syncedCount++;
      } else {
        const newServerId = localId.startsWith('post-local-')
          ? `post-sync-${crypto.randomUUID().slice(0, 8)}`
          : `post-sync-${crypto.randomUUID().slice(0, 8)}`;
        const baseSlug =
          String(localPost.title)
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, '-')
            .replace(/^-+|-+$/g, '') || 'post';
        const slug = `${baseSlug}-${newServerId.slice(-4)}`;

        db.prepare(
          `INSERT INTO posts (
            id, slug, title, cover_image, status, direction, justify_paragraphs,
            content_blocks, raw_markdown, obsidian_folder, author_id,
            submitted_at, created_at, updated_at, published_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          newServerId,
          slug,
          localPost.title,
          localPost.coverImage || null,
          targetStatus,
          localPost.direction || 'RTL',
          localPost.justifyParagraphs ? 1 : 0,
          JSON.stringify(localPost.contentBlocks || []),
          localPost.rawMarkdown || '',
          localPost.obsidianFolder || null,
          user.userId,
          submittedAt,
          localPost.createdAt || now,
          now,
          publishedAt
        );
        savePostFieldsAndTags(
          newServerId,
          localPost.fields || {},
          localPost.tags || [],
          []
        );
        syncedMap[localId] = newServerId;
        syncedCount++;
      }
    }

    if (syncedCount > 0) {
      logAudit(
        user.userId,
        user.username,
        'LOCAL_POSTS_SYNCED',
        `همگام‌سازی و انتقال ${syncedCount} رساله از نسخه آفلاین محلی به سرور تیمی`
      );
    }

    res.json({
      ok: true,
      syncedCount,
      syncedMap,
      posts: getHydratedPosts(true),
    });
  });

  // --- CONCURRENCY DOCUMENT LOCKING API (Soft Lease Lock + Heartbeat + Force Takeover) ---
  app.post('/api/posts/:id/lock', requireAuth, (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload;
    const { id } = req.params;
    const { force = false } = req.body;

    cleanupExpiredLocks();
    const existingLock = db.prepare('SELECT * FROM document_locks WHERE post_id = ?').get(id) as any;

    if (existingLock && existingLock.user_id !== user.userId && !force) {
      res.status(423).json({
        acquired: false,
        lock: {
          postId: existingLock.post_id,
          userId: existingLock.user_id,
          username: existingLock.username,
          displayName: existingLock.display_name,
          acquiredAt: existingLock.acquired_at,
          expiresAt: existingLock.expires_at,
        },
      });
      return;
    }

    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 2).toISOString(); // 2 minute rolling lease

    db.prepare(
      `INSERT INTO document_locks (post_id, user_id, username, display_name, acquired_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(post_id) DO UPDATE SET
         user_id = excluded.user_id,
         username = excluded.username,
         display_name = excluded.display_name,
         acquired_at = CASE WHEN document_locks.user_id = excluded.user_id THEN document_locks.acquired_at ELSE excluded.acquired_at END,
         expires_at = excluded.expires_at`
    ).run(id, user.userId, user.username, user.displayName, now, expiresAt);

    if (force && existingLock && existingLock.user_id !== user.userId) {
      logAudit(user.userId, user.username, 'LOCK_TAKEOVER', `Took over editing lock on ${id} from ${existingLock.username}`);
    }

    res.json({
      acquired: true,
      lock: {
        postId: id,
        userId: user.userId,
        username: user.username,
        displayName: user.displayName,
        acquiredAt: now,
        expiresAt,
      },
    });
  });

  app.delete('/api/posts/:id/lock', requireAuth, (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload;
    const { id } = req.params;
    db.prepare('DELETE FROM document_locks WHERE post_id = ? AND user_id = ?').run(id, user.userId);
    res.json({ released: true });
  });

  // Simulate another editor locking a post (so single-user testers can test race-condition protection anytime!)
  app.post('/api/posts/:id/simulate-peer-lock', requireAuth, (req: Request, res: Response) => {
    const { id } = req.params;
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 10).toISOString();
    db.prepare(
      `INSERT OR REPLACE INTO document_locks (post_id, user_id, username, display_name, acquired_at, expires_at)
       VALUES (?, 'usr-editor-02', 'elena', 'Elena Rostova', ?, ?)`
    ).run(id, now, expiresAt);
    res.json({
      lock: {
        postId: id,
        userId: 'usr-editor-02',
        username: 'elena',
        displayName: 'Elena Rostova',
        acquiredAt: now,
        expiresAt,
      },
    });
  });

  // --- MINIO OBJECT UPLOAD & SMART SHA-256 DEDUPLICATION API (/editor/files) ---
  app.get('/api/files', (req: Request, res: Response) => {
    const page = req.query.page ? Math.max(1, parseInt(String(req.query.page), 10) || 1) : null;
    const pageSize = req.query.pageSize ? Math.min(100, Math.max(1, parseInt(String(req.query.pageSize), 10) || 20)) : null;

    let assets: any[];
    let totalFiles = 0;
    if (page !== null && pageSize !== null) {
      totalFiles = (db.prepare('SELECT COUNT(*) as count FROM media_assets').get() as any).count;
      assets = db.prepare('SELECT * FROM media_assets ORDER BY created_at DESC LIMIT ? OFFSET ?').all(pageSize, (page - 1) * pageSize) as any[];
    } else {
      assets = db.prepare('SELECT * FROM media_assets ORDER BY created_at DESC').all() as any[];
      totalFiles = assets.length;
    }

    const assetIds = assets.map((a) => a.id);
    let links: any[] = [];
    if (assetIds.length > 0) {
      const placeholders = assetIds.map(() => '?').join(',');
      links = db
        .prepare(
          `SELECT pml.*, p.title as post_title, p.slug as post_slug
           FROM post_media_links pml
           JOIN posts p ON pml.post_id = p.id
           WHERE pml.media_asset_id IN (${placeholders})`
        )
        .all(...assetIds) as any[];
    }

    const responsePayload: any = {
      files: assets.map((a) => ({
        id: a.id,
        sha256Hash: a.sha256_hash,
        originalName: a.original_name,
        mimeType: a.mime_type,
        sizeBytes: a.size_bytes,
        storageKey: a.storage_key,
        publicUrl: a.public_url,
        uploadedBy: a.uploaded_by,
        createdAt: a.created_at,
        linkedPosts: links
          .filter((l) => l.media_asset_id === a.id)
          .map((l) => ({
            postId: l.post_id,
            postTitle: l.post_title,
            postSlug: l.post_slug,
            usageContext: l.usage_context,
          })),
      })),
    };

    if (page !== null && pageSize !== null) {
      responsePayload.pagination = {
        page,
        pageSize,
        total: totalFiles,
        totalPages: Math.ceil(totalFiles / pageSize) || 1,
      };
    }

    res.json(responsePayload);
  });

  // Binary streaming upload endpoint for large videos, images, audio, and Obsidian folder attachments
  app.post(
    '/api/files/upload-binary',
    requireAuth,
    express.raw({ type: '*/*', limit: '500mb' }),
    (req: Request, res: Response) => {
      const user = (req as any).user as SessionPayload;
      const rawName = req.headers['x-file-name']
        ? decodeURIComponent(String(req.headers['x-file-name']))
        : `upload-${Date.now()}`;
      const mimeType = req.headers['x-mime-type']
        ? String(req.headers['x-mime-type'])
        : 'application/octet-stream';
      const postId = req.headers['x-post-id'] ? String(req.headers['x-post-id']) : undefined;
      const usageContext = req.headers['x-usage-context']
        ? String(req.headers['x-usage-context'])
        : 'attachment';

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      if (buffer.byteLength === 0) {
        res.status(400).json({ error: 'Uploaded binary file is empty.' });
        return;
      }

      const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');

      let asset = db.prepare('SELECT * FROM media_assets WHERE sha256_hash = ?').get(sha256Hash) as any;
      let deduplicated = false;

      if (asset) {
        deduplicated = true;
      } else {
        const ext = path.extname(rawName) || '';
        const base = path.basename(rawName, ext).replace(/[^a-zA-Z0-9._-]/g, '_') || 'media';
        const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '');
        const filename = `${sha256Hash.slice(0, 16)}-${base}${safeExt}`;
        const filePath = path.join(MINIO_BUCKET_DIR, filename);
        fs.writeFileSync(filePath, buffer);

        const id = `ast-${crypto.randomUUID().slice(0, 8)}`;
        const storageKey = `folio-media-vault/${filename}`;
        const publicUrl = `/api/minio/folio-media-vault/${filename}`;
        const now = new Date().toISOString();

        db.prepare(
          `INSERT INTO media_assets (id, sha256_hash, original_name, mime_type, size_bytes, storage_key, public_url, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(id, sha256Hash, rawName, mimeType, buffer.byteLength, storageKey, publicUrl, user.username, now);

        asset = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id);
      }

      if (postId && asset) {
        db.prepare(
          `INSERT OR IGNORE INTO post_media_links (id, post_id, media_asset_id, usage_context)
           VALUES (?, ?, ?, ?)`
        ).run(`lnk-${crypto.randomUUID().slice(0, 8)}`, postId, asset.id, usageContext);
      }

      res.json({
        deduplicated,
        asset: {
          id: asset.id,
          sha256Hash: asset.sha256_hash,
          originalName: asset.original_name,
          mimeType: asset.mime_type,
          sizeBytes: asset.size_bytes,
          storageKey: asset.storage_key,
          publicUrl: asset.public_url,
          uploadedBy: asset.uploaded_by,
          createdAt: asset.created_at,
        },
      });
    }
  );

  app.post('/api/files/upload', requireAuth, (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload;
    const { originalName, mimeType = 'image/jpeg', base64Data, postId, usageContext = 'attachment' } = req.body;

    if (!originalName || !base64Data) {
      res.status(400).json({ error: 'originalName and base64Data are required.' });
      return;
    }

    const cleanBase64 = String(base64Data).replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');

    // Smart Deduplication Check by SHA-256 Content Digest
    let asset = db.prepare('SELECT * FROM media_assets WHERE sha256_hash = ?').get(sha256Hash) as any;
    let deduplicated = false;

    if (asset) {
      deduplicated = true;
    } else {
      const safeName = String(originalName).replace(/[^a-zA-Z0-9._-]/g, '_');
      const filename = `${sha256Hash.slice(0, 16)}-${safeName}`;
      const filePath = path.join(MINIO_BUCKET_DIR, filename);
      fs.writeFileSync(filePath, buffer);

      const id = `ast-${crypto.randomUUID().slice(0, 8)}`;
      const storageKey = `folio-media-vault/${filename}`;
      const publicUrl = `/api/minio/folio-media-vault/${filename}`;
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO media_assets (id, sha256_hash, original_name, mime_type, size_bytes, storage_key, public_url, uploaded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, sha256Hash, originalName, mimeType, buffer.byteLength, storageKey, publicUrl, user.username, now);

      asset = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id);
    }

    if (postId && asset) {
      db.prepare(
        `INSERT OR IGNORE INTO post_media_links (id, post_id, media_asset_id, usage_context)
         VALUES (?, ?, ?, ?)`
      ).run(`lnk-${crypto.randomUUID().slice(0, 8)}`, postId, asset.id, usageContext);
    }

    res.json({
      deduplicated,
      asset: {
        id: asset.id,
        sha256Hash: asset.sha256_hash,
        originalName: asset.original_name,
        mimeType: asset.mime_type,
        sizeBytes: asset.size_bytes,
        storageKey: asset.storage_key,
        publicUrl: asset.public_url,
        uploadedBy: asset.uploaded_by,
        createdAt: asset.created_at,
      },
    });
  });

  // ==========================================================================
  // VISITOR COOKIE PROFILE, PERSONALIZED AFFINITY, READER NOTES & MERGE API
  // ==========================================================================
  function ensureVisitorProfileExists(hash: string, userId?: string | null) {
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT cookie_hash, user_id FROM visitor_profiles WHERE cookie_hash = ?')
      .get(hash) as { cookie_hash: string; user_id?: string | null } | undefined;

    if (!existing) {
      db.prepare(
        `INSERT INTO visitor_profiles (cookie_hash, consent_accepted, consent_accepted_at, preferences_json, tag_affinity_json, first_seen_at, last_seen_at, user_id)
         VALUES (?, 0, NULL, '{}', '{}', ?, ?, ?)`
      ).run(hash, now, now, userId || null);
    } else {
      db.prepare(
        'UPDATE visitor_profiles SET last_seen_at = ?, user_id = COALESCE(?, user_id) WHERE cookie_hash = ?'
      ).run(now, userId || null, hash);
    }
  }

  function mergeCookieIntoUserProfile(
    sourceHash: string,
    userId: string,
    req: Request,
    res: Response
  ): string {
    ensureVisitorProfileExists(sourceHash);

    const userRow = db
      .prepare('SELECT id, username, display_name, linked_cookie_hash FROM users WHERE id = ?')
      .get(userId) as { id: string; username: string; display_name: string; linked_cookie_hash?: string | null } | undefined;

    if (!userRow) return sourceHash;

    let canonicalHash =
      userRow.linked_cookie_hash && /^fl_[a-f0-9]{12,32}$/i.test(userRow.linked_cookie_hash)
        ? userRow.linked_cookie_hash
        : sourceHash;

    ensureVisitorProfileExists(canonicalHash, userId);

    if (userRow.linked_cookie_hash !== canonicalHash) {
      db.prepare('UPDATE users SET linked_cookie_hash = ? WHERE id = ?').run(canonicalHash, userId);
    }

    const now = new Date().toISOString();

    if (sourceHash !== canonicalHash) {
      const sourceProf = db
        .prepare('SELECT * FROM visitor_profiles WHERE cookie_hash = ?')
        .get(sourceHash) as any;
      const canonProf = db
        .prepare('SELECT * FROM visitor_profiles WHERE cookie_hash = ?')
        .get(canonicalHash) as any;

      if (sourceProf && canonProf) {
        let sPrefs: Record<string, any> = {};
        let cPrefs: Record<string, any> = {};
        let sAff: Record<string, number> = {};
        let cAff: Record<string, number> = {};
        try {
          sPrefs = JSON.parse(sourceProf.preferences_json || '{}');
        } catch {
          sPrefs = {};
        }
        try {
          cPrefs = JSON.parse(canonProf.preferences_json || '{}');
        } catch {
          cPrefs = {};
        }
        try {
          sAff = JSON.parse(sourceProf.tag_affinity_json || '{}');
        } catch {
          sAff = {};
        }
        try {
          cAff = JSON.parse(canonProf.tag_affinity_json || '{}');
        } catch {
          cAff = {};
        }

        const mergedPrefs = { ...cPrefs, ...sPrefs };
        const mergedAff: Record<string, number> = { ...cAff };
        for (const [tag, val] of Object.entries(sAff)) {
          mergedAff[tag] = Number(((mergedAff[tag] || 0) + (Number(val) || 0)).toFixed(1));
        }

        const mergedConsent =
          sourceProf.consent_accepted || canonProf.consent_accepted ? 1 : 0;
        const mergedConsentAt =
          canonProf.consent_accepted_at || sourceProf.consent_accepted_at || (mergedConsent ? now : null);

        db.prepare(
          `UPDATE visitor_profiles
           SET consent_accepted = ?, consent_accepted_at = ?, preferences_json = ?, tag_affinity_json = ?, user_id = ?, last_seen_at = ?
           WHERE cookie_hash = ?`
        ).run(
          mergedConsent,
          mergedConsentAt,
          JSON.stringify(mergedPrefs),
          JSON.stringify(mergedAff),
          userId,
          now,
          canonicalHash
        );
      }

      // Merge visitor_reading_history rows from sourceHash into canonicalHash
      const sourceHistRows = db
        .prepare('SELECT * FROM visitor_reading_history WHERE cookie_hash = ?')
        .all(sourceHash) as any[];

      for (const sh of sourceHistRows) {
        const ch = db
          .prepare('SELECT * FROM visitor_reading_history WHERE cookie_hash = ? AND post_id = ?')
          .get(canonicalHash, sh.post_id) as any;

        if (!ch) {
          db.prepare(
            `INSERT INTO visitor_reading_history (cookie_hash, post_id, view_count, total_dwell_seconds, max_scroll_pct, last_scroll_pct, is_liked, is_read_later, read_later_added_at, first_read_at, last_read_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            canonicalHash,
            sh.post_id,
            sh.view_count,
            sh.total_dwell_seconds,
            sh.max_scroll_pct,
            sh.last_scroll_pct ?? sh.max_scroll_pct ?? 0,
            sh.is_liked,
            sh.is_read_later ?? 0,
            sh.read_later_added_at || null,
            sh.first_read_at,
            sh.last_read_at
          );
        } else {
          db.prepare(
            `UPDATE visitor_reading_history
             SET view_count = ?,
                 total_dwell_seconds = ?,
                 max_scroll_pct = ?,
                 last_scroll_pct = ?,
                 is_liked = ?,
                 is_read_later = ?,
                 read_later_added_at = COALESCE(?, read_later_added_at),
                 first_read_at = ?,
                 last_read_at = ?
             WHERE cookie_hash = ? AND post_id = ?`
          ).run(
            ch.view_count + sh.view_count,
            ch.total_dwell_seconds + sh.total_dwell_seconds,
            Math.max(ch.max_scroll_pct, sh.max_scroll_pct),
            sh.last_read_at >= ch.last_read_at
              ? (sh.last_scroll_pct ?? sh.max_scroll_pct ?? 0)
              : (ch.last_scroll_pct ?? ch.max_scroll_pct ?? 0),
            Math.max(ch.is_liked, sh.is_liked),
            Math.max(ch.is_read_later ?? 0, sh.is_read_later ?? 0),
            sh.read_later_added_at || ch.read_later_added_at || null,
            ch.first_read_at < sh.first_read_at ? ch.first_read_at : sh.first_read_at,
            ch.last_read_at > sh.last_read_at ? ch.last_read_at : sh.last_read_at,
            canonicalHash,
            sh.post_id
          );
        }
      }

      db.prepare('DELETE FROM visitor_reading_history WHERE cookie_hash = ?').run(sourceHash);
      db.prepare('UPDATE reader_notes SET cookie_hash = ?, user_id = ? WHERE cookie_hash = ?').run(
        canonicalHash,
        userId,
        sourceHash
      );
      db.prepare('UPDATE visitor_events SET cookie_hash = ? WHERE cookie_hash = ?').run(
        canonicalHash,
        sourceHash
      );
    }

    // Ensure all notes belonging to this cookie or user have both canonicalHash and userId
    db.prepare(
      'UPDATE reader_notes SET cookie_hash = ?, user_id = ? WHERE cookie_hash = ? OR user_id = ?'
    ).run(canonicalHash, userId, canonicalHash, userId);

    db.prepare(
      `INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
       VALUES (?, ?, 'FEATURE_USE', 'cookie_profile_merged', ?, ?, ?)`
    ).run(
      `evt-${crypto.randomUUID().slice(0, 8)}`,
      canonicalHash,
      userId,
      JSON.stringify({ sourceHash, canonicalHash, username: userRow.username }),
      now
    );

    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('folio_visitor_id', canonicalHash, {
      httpOnly: false,
      sameSite: isSecure ? 'none' : 'lax',
      secure: isSecure,
      path: '/',
      maxAge: 1000 * 60 * 60 * 24 * 365,
    });

    return canonicalHash;
  }

  function resolveAndEnsureVisitorCookieHash(req: Request, res: Response): string {
    const rawHeader = req.headers['x-folio-visitor-id'];
    const headerHash = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const cookieHash = req.cookies?.folio_visitor_id;

    let hash =
      (headerHash && /^fl_[a-f0-9]{12,32}$/i.test(headerHash) ? headerHash : null) ||
      (cookieHash && /^fl_[a-f0-9]{12,32}$/i.test(cookieHash) ? cookieHash : null);

    if (!hash) {
      hash = `fl_${crypto.randomBytes(8).toString('hex')}`;
    }

    const sessionUser = (req as any).user as SessionPayload | null;
    if (sessionUser?.userId) {
      const userRow = db
        .prepare('SELECT id, linked_cookie_hash FROM users WHERE id = ?')
        .get(sessionUser.userId) as { id: string; linked_cookie_hash?: string | null } | undefined;

      if (userRow) {
        if (userRow.linked_cookie_hash && userRow.linked_cookie_hash !== hash) {
          hash = mergeCookieIntoUserProfile(hash, userRow.id, req, res);
          return hash;
        } else if (!userRow.linked_cookie_hash) {
          db.prepare('UPDATE users SET linked_cookie_hash = ? WHERE id = ?').run(hash, userRow.id);
        }
      }
    }

    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('folio_visitor_id', hash, {
      httpOnly: false,
      sameSite: isSecure ? 'none' : 'lax',
      secure: isSecure,
      path: '/',
      maxAge: 1000 * 60 * 60 * 24 * 365, // 1 year
    });

    ensureVisitorProfileExists(hash, sessionUser?.userId || null);

    return hash;
  }

  function applyLikeForCookieHash(hash: string, postId: string, forceLikeOn?: boolean): boolean {
    const postExists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
    if (!postExists) return false;

    const now = new Date().toISOString();
    const existingHist = db
      .prepare('SELECT * FROM visitor_reading_history WHERE cookie_hash = ? AND post_id = ?')
      .get(hash, postId) as any;

    const nextLiked =
      forceLikeOn === true ? 1 : existingHist ? (existingHist.is_liked ? 0 : 1) : 1;

    if (!existingHist) {
      db.prepare(
        `INSERT INTO visitor_reading_history (cookie_hash, post_id, view_count, total_dwell_seconds, max_scroll_pct, is_liked, first_read_at, last_read_at)
         VALUES (?, ?, 1, 0, 0, ?, ?, ?)`
      ).run(hash, postId, nextLiked, now, now);
    } else {
      db.prepare(
        `UPDATE visitor_reading_history SET is_liked = ?, last_read_at = ? WHERE cookie_hash = ? AND post_id = ?`
      ).run(nextLiked, now, hash, postId);
    }

    const postTags = db
      .prepare(
        `SELECT t.name FROM post_tags pt JOIN tags t ON pt.tag_id = t.id WHERE pt.post_id = ?`
      )
      .all(postId) as { name: string }[];

    const profRow = db
      .prepare('SELECT tag_affinity_json FROM visitor_profiles WHERE cookie_hash = ?')
      .get(hash) as any;
    let affinity: Record<string, number> = {};
    try {
      affinity = JSON.parse(profRow?.tag_affinity_json || '{}');
    } catch {
      affinity = {};
    }

    for (const pt of postTags) {
      const delta = nextLiked ? 4.5 : -3.0;
      affinity[pt.name] = Math.max(0, Number(((affinity[pt.name] || 0) + delta).toFixed(1)));
    }

    db.prepare(
      `UPDATE visitor_profiles SET tag_affinity_json = ?, last_seen_at = ? WHERE cookie_hash = ?`
    ).run(JSON.stringify(affinity), now, hash);

    db.prepare(
      `INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
       VALUES (?, ?, 'POST_ENGAGEMENT', 'post_like_toggle', ?, ?, ?)`
    ).run(
      `evt-${crypto.randomUUID().slice(0, 8)}`,
      hash,
      postId,
      JSON.stringify({ liked: Boolean(nextLiked) }),
      now
    );

    return Boolean(nextLiked);
  }

  function applyReadLaterForCookieHash(hash: string, postId: string, forceOn?: boolean): boolean {
    const postExists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
    if (!postExists) return false;

    const now = new Date().toISOString();
    const existingHist = db
      .prepare('SELECT * FROM visitor_reading_history WHERE cookie_hash = ? AND post_id = ?')
      .get(hash, postId) as any;

    const nextReadLater =
      forceOn === true ? 1 : existingHist ? (existingHist.is_read_later ? 0 : 1) : 1;

    if (!existingHist) {
      db.prepare(
        `INSERT INTO visitor_reading_history (cookie_hash, post_id, view_count, total_dwell_seconds, max_scroll_pct, last_scroll_pct, is_liked, is_read_later, read_later_added_at, first_read_at, last_read_at)
         VALUES (?, ?, 0, 0, 0, 0, 0, ?, ?, ?, ?)`
      ).run(hash, postId, nextReadLater, nextReadLater ? now : null, now, now);
    } else {
      db.prepare(
        `UPDATE visitor_reading_history
         SET is_read_later = ?,
             read_later_added_at = ?
         WHERE cookie_hash = ? AND post_id = ?`
      ).run(nextReadLater, nextReadLater ? now : null, hash, postId);
    }

    const postTags = db
      .prepare(
        `SELECT t.name FROM post_tags pt JOIN tags t ON pt.tag_id = t.id WHERE pt.post_id = ?`
      )
      .all(postId) as { name: string }[];

    const profRow = db
      .prepare('SELECT tag_affinity_json FROM visitor_profiles WHERE cookie_hash = ?')
      .get(hash) as any;
    let affinity: Record<string, number> = {};
    try {
      affinity = JSON.parse(profRow?.tag_affinity_json || '{}');
    } catch {
      affinity = {};
    }

    for (const pt of postTags) {
      const delta = nextReadLater ? 2.5 : -1.5;
      affinity[pt.name] = Math.max(0, Number(((affinity[pt.name] || 0) + delta).toFixed(1)));
    }

    db.prepare(
      `UPDATE visitor_profiles SET tag_affinity_json = ?, last_seen_at = ? WHERE cookie_hash = ?`
    ).run(JSON.stringify(affinity), now, hash);

    db.prepare(
      `INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
       VALUES (?, ?, 'POST_ENGAGEMENT', 'post_read_later_toggle', ?, ?, ?)`
    ).run(
      `evt-${crypto.randomUUID().slice(0, 8)}`,
      hash,
      postId,
      JSON.stringify({ readLater: Boolean(nextReadLater) }),
      now
    );

    return Boolean(nextReadLater);
  }

  function buildVisitorProfileResponse(cookieHash: string) {
    const row = db
      .prepare('SELECT * FROM visitor_profiles WHERE cookie_hash = ?')
      .get(cookieHash) as any;

    let linkedUser: { id: string; username: string; display_name: string } | undefined;
    if (row?.user_id) {
      linkedUser = db
        .prepare('SELECT id, username, display_name FROM users WHERE id = ?')
        .get(row.user_id) as any;
    }
    if (!linkedUser) {
      linkedUser = db
        .prepare('SELECT id, username, display_name FROM users WHERE linked_cookie_hash = ?')
        .get(cookieHash) as any;
    }

    const historyRows = db
      .prepare(
        `SELECT * FROM visitor_reading_history
         WHERE cookie_hash = ?
         ORDER BY last_read_at DESC`
      )
      .all(cookieHash) as any[];

    const likeCountsRows = db
      .prepare(
        `SELECT post_id, COUNT(*) as c
         FROM visitor_reading_history
         WHERE is_liked = 1
         GROUP BY post_id`
      )
      .all() as { post_id: string; c: number }[];

    const postLikeCounts: Record<string, number> = {};
    for (const lr of likeCountsRows) {
      postLikeCounts[lr.post_id] = lr.c;
    }

    const notesRows = db
      .prepare(
        `SELECT rn.*, p.title as post_title
         FROM reader_notes rn
         LEFT JOIN posts p ON rn.post_id = p.id
         WHERE rn.cookie_hash = ? OR (rn.user_id IS NOT NULL AND rn.user_id = ?)
         ORDER BY rn.created_at DESC`
      )
      .all(cookieHash, linkedUser?.id || '') as any[];

    const notes = notesRows.map((n) => ({
      id: n.id,
      cookieHash: n.cookie_hash,
      userId: n.user_id || null,
      postId: n.post_id,
      postTitle: n.post_title || '',
      selectedText: n.selected_text,
      noteText: n.note_text || '',
      color: (n.color || 'amber') as 'amber' | 'terracotta' | 'sage' | 'indigo',
      createdAt: n.created_at,
      updatedAt: n.updated_at,
    }));

    let preferences = {};
    let tagAffinity: Record<string, number> = {};
    try {
      preferences = JSON.parse(row?.preferences_json || '{}');
    } catch {
      preferences = {};
    }
    try {
      tagAffinity = JSON.parse(row?.tag_affinity_json || '{}');
    } catch {
      tagAffinity = {};
    }

    const readingHistory = historyRows.map((h) => ({
      postId: h.post_id,
      viewCount: h.view_count,
      totalDwellSeconds: h.total_dwell_seconds,
      maxScrollPct: h.max_scroll_pct,
      lastScrollPct: h.last_scroll_pct ?? h.max_scroll_pct ?? 0,
      isLiked: Boolean(h.is_liked),
      isReadLater: Boolean(h.is_read_later),
      readLaterAddedAt: h.read_later_added_at || null,
      firstReadAt: h.first_read_at,
      lastReadAt: h.last_read_at,
    }));

    const likedPostIds = readingHistory.filter((h) => h.isLiked).map((h) => h.postId);
    const readLaterPostIds = readingHistory
      .filter((h) => h.isReadLater)
      .sort((a, b) =>
        String(b.readLaterAddedAt || b.lastReadAt).localeCompare(
          String(a.readLaterAddedAt || a.lastReadAt)
        )
      )
      .map((h) => h.postId);

    return {
      cookieHash,
      consentAccepted: Boolean(row?.consent_accepted),
      consentAcceptedAt: row?.consent_accepted_at || null,
      preferences,
      tagAffinity,
      readingHistory,
      likedPostIds,
      readLaterPostIds,
      postLikeCounts,
      notes,
      linkedUserId: linkedUser?.id || null,
      linkedUsername: linkedUser?.username || null,
      linkedDisplayName: linkedUser?.display_name || null,
      firstSeenAt: row?.first_seen_at || new Date().toISOString(),
      lastSeenAt: row?.last_seen_at || new Date().toISOString(),
    };
  }

  app.get('/api/visitor/profile', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    res.json({ profile: buildVisitorProfileResponse(hash) });
  });

  app.post('/api/visitor/consent', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE visitor_profiles
       SET consent_accepted = 1, consent_accepted_at = COALESCE(consent_accepted_at, ?), last_seen_at = ?
       WHERE cookie_hash = ?`
    ).run(now, now, hash);

    db.prepare(
      `INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
       VALUES (?, ?, 'FEATURE_USE', 'cookie_consent_ok', NULL, ?, ?)`
    ).run(`evt-${crypto.randomUUID().slice(0, 8)}`, hash, JSON.stringify({ banner: 'bottom_persistent' }), now);

    res.json({ profile: buildVisitorProfileResponse(hash) });
  });

  app.patch('/api/visitor/preferences', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const row = db
      .prepare('SELECT preferences_json FROM visitor_profiles WHERE cookie_hash = ?')
      .get(hash) as any;

    let currentPrefs: Record<string, any> = {};
    try {
      currentPrefs = JSON.parse(row?.preferences_json || '{}');
    } catch {
      currentPrefs = {};
    }

    const incoming = req.body?.preferences || req.body || {};
    const nextPrefs = {
      ...currentPrefs,
      ...(incoming.darkMode !== undefined ? { darkMode: Boolean(incoming.darkMode) } : {}),
      ...(incoming.readerDirection !== undefined
        ? { readerDirection: incoming.readerDirection }
        : {}),
      ...(incoming.readerJustify !== undefined
        ? { readerJustify: Boolean(incoming.readerJustify) }
        : {}),
      ...(incoming.preferredSort !== undefined ? { preferredSort: incoming.preferredSort } : {}),
    };

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE visitor_profiles SET preferences_json = ?, last_seen_at = ? WHERE cookie_hash = ?`
    ).run(JSON.stringify(nextPrefs), now, hash);

    db.prepare(
      `INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
       VALUES (?, ?, 'FEATURE_USE', 'reader_preference_change', NULL, ?, ?)`
    ).run(`evt-${crypto.randomUUID().slice(0, 8)}`, hash, JSON.stringify(incoming), now);

    res.json({ profile: buildVisitorProfileResponse(hash) });
  });

  app.post('/api/visitor/like', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const { postId } = req.body || {};
    if (!postId) {
      res.status(400).json({ error: 'postId is required' });
      return;
    }

    const postExists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
    if (!postExists) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    const isLiked = applyLikeForCookieHash(hash, postId);
    res.json({ profile: buildVisitorProfileResponse(hash), isLiked });
  });

  app.post('/api/visitor/read-later', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const { postId } = req.body || {};
    if (!postId) {
      res.status(400).json({ error: 'postId is required' });
      return;
    }

    const postExists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
    if (!postExists) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    const isReadLater = applyReadLaterForCookieHash(hash, postId);
    res.json({ profile: buildVisitorProfileResponse(hash), isReadLater });
  });

  // --- READER HIGHLIGHTS & HAND-WRITTEN NOTES API ---
  app.post('/api/visitor/notes', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const sessionUser = (req as any).user as SessionPayload | null;
    const { postId, selectedText, noteText = '', color = 'amber' } = req.body || {};

    if (!postId || !selectedText || String(selectedText).trim().length < 2) {
      res.status(400).json({ error: 'متن انتخاب‌شده برای هایلایت معتبر نیست.' });
      return;
    }

    const postExists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
    if (!postExists) {
      res.status(404).json({ error: 'رساله مورد نظر یافت نشد.' });
      return;
    }

    const cleanSelected = String(selectedText).trim().slice(0, 1200);
    const cleanNote = String(noteText || '').trim().slice(0, 2000);
    const validColor = ['amber', 'terracotta', 'sage', 'indigo'].includes(color) ? color : 'amber';
    const now = new Date().toISOString();

    // Check if an identical highlight already exists on this post for this reader
    const existingNote = db
      .prepare(
        `SELECT * FROM reader_notes
         WHERE cookie_hash = ? AND post_id = ? AND selected_text = ?`
      )
      .get(hash, postId, cleanSelected) as any;

    let noteId: string;
    if (existingNote) {
      noteId = existingNote.id;
      const mergedNoteText = cleanNote || existingNote.note_text || '';
      db.prepare(
        `UPDATE reader_notes
         SET note_text = ?, color = ?, user_id = COALESCE(?, user_id), updated_at = ?
         WHERE id = ?`
      ).run(mergedNoteText, validColor, sessionUser?.userId || null, now, noteId);
    } else {
      noteId = `rnote-${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO reader_notes (id, cookie_hash, user_id, post_id, selected_text, note_text, color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        noteId,
        hash,
        sessionUser?.userId || null,
        postId,
        cleanSelected,
        cleanNote,
        validColor,
        now,
        now
      );
    }

    // Boost tag affinity slightly when a reader highlights or annotates a post
    const postTags = db
      .prepare(
        `SELECT t.name FROM post_tags pt JOIN tags t ON pt.tag_id = t.id WHERE pt.post_id = ?`
      )
      .all(postId) as { name: string }[];
    if (postTags.length > 0) {
      const profRow = db
        .prepare('SELECT tag_affinity_json FROM visitor_profiles WHERE cookie_hash = ?')
        .get(hash) as any;
      let affinity: Record<string, number> = {};
      try {
        affinity = JSON.parse(profRow?.tag_affinity_json || '{}');
      } catch {
        affinity = {};
      }
      for (const pt of postTags) {
        affinity[pt.name] = Number(((affinity[pt.name] || 0) + (cleanNote ? 2.5 : 1.5)).toFixed(1));
      }
      db.prepare(
        `UPDATE visitor_profiles SET tag_affinity_json = ?, last_seen_at = ? WHERE cookie_hash = ?`
      ).run(JSON.stringify(affinity), now, hash);
    }

    db.prepare(
      `INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
       VALUES (?, ?, 'FEATURE_USE', 'reader_note_create', ?, ?, ?)`
    ).run(
      `evt-${crypto.randomUUID().slice(0, 8)}`,
      hash,
      postId,
      JSON.stringify({ hasHandwrittenNote: Boolean(cleanNote), length: cleanSelected.length }),
      now
    );

    res.status(201).json({
      noteId,
      profile: buildVisitorProfileResponse(hash),
    });
  });

  app.patch('/api/visitor/notes/:id', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const { id } = req.params;
    const { noteText, color } = req.body || {};

    const existing = db
      .prepare('SELECT * FROM reader_notes WHERE id = ? AND cookie_hash = ?')
      .get(id, hash) as any;
    if (!existing) {
      res.status(404).json({ error: 'یادداشت یافت نشد.' });
      return;
    }

    const nextNoteText =
      noteText !== undefined ? String(noteText).trim().slice(0, 2000) : existing.note_text;
    const nextColor =
      color && ['amber', 'terracotta', 'sage', 'indigo'].includes(color) ? color : existing.color;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE reader_notes SET note_text = ?, color = ?, updated_at = ? WHERE id = ?`
    ).run(nextNoteText, nextColor, now, id);

    res.json({ profile: buildVisitorProfileResponse(hash) });
  });

  app.delete('/api/visitor/notes/:id', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const { id } = req.params;
    db.prepare('DELETE FROM reader_notes WHERE id = ? AND cookie_hash = ?').run(id, hash);
    res.json({ profile: buildVisitorProfileResponse(hash) });
  });

  app.post('/api/visitor/reading-progress', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const { postId, dwellSecondsDelta = 0, scrollPct = 0, incrementView = false } = req.body || {};
    if (!postId) {
      res.status(400).json({ error: 'postId is required' });
      return;
    }

    const postExists = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
    if (!postExists) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT * FROM visitor_reading_history WHERE cookie_hash = ? AND post_id = ?')
      .get(hash, postId) as any;

    const cleanDwell = Math.max(0, Math.min(600, Math.round(Number(dwellSecondsDelta) || 0)));
    const cleanScroll = Math.max(0, Math.min(100, Math.round(Number(scrollPct) || 0)));

    if (!existing) {
      db.prepare(
        `INSERT INTO visitor_reading_history (cookie_hash, post_id, view_count, total_dwell_seconds, max_scroll_pct, last_scroll_pct, is_liked, is_read_later, first_read_at, last_read_at)
         VALUES (?, ?, 1, ?, ?, ?, 0, 0, ?, ?)`
      ).run(hash, postId, cleanDwell, cleanScroll, cleanScroll, now, now);
    } else {
      const nextViews = existing.view_count + (incrementView ? 1 : 0);
      const nextDwell = existing.total_dwell_seconds + cleanDwell;
      const nextScroll = Math.max(existing.max_scroll_pct, cleanScroll);
      const nextLastScroll =
        cleanScroll > 0
          ? cleanScroll
          : existing.last_scroll_pct || existing.max_scroll_pct || 0;
      db.prepare(
        `UPDATE visitor_reading_history
         SET view_count = ?, total_dwell_seconds = ?, max_scroll_pct = ?, last_scroll_pct = ?, last_read_at = ?
         WHERE cookie_hash = ? AND post_id = ?`
      ).run(nextViews, nextDwell, nextScroll, nextLastScroll, now, hash, postId);
    }

    // Boost tag affinity based on reading engagement
    const postTags = db
      .prepare(
        `SELECT t.name FROM post_tags pt JOIN tags t ON pt.tag_id = t.id WHERE pt.post_id = ?`
      )
      .all(postId) as { name: string }[];

    if (postTags.length > 0 && (incrementView || cleanDwell >= 5 || cleanScroll >= 30)) {
      const profRow = db
        .prepare('SELECT tag_affinity_json FROM visitor_profiles WHERE cookie_hash = ?')
        .get(hash) as any;
      let affinity: Record<string, number> = {};
      try {
        affinity = JSON.parse(profRow?.tag_affinity_json || '{}');
      } catch {
        affinity = {};
      }
      const boost = (incrementView ? 1.5 : 0) + (cleanDwell >= 10 ? 1.0 : 0.3) + (cleanScroll >= 60 ? 1.2 : 0);
      for (const pt of postTags) {
        affinity[pt.name] = Number(((affinity[pt.name] || 0) + boost).toFixed(1));
      }
      db.prepare(
        `UPDATE visitor_profiles SET tag_affinity_json = ?, last_seen_at = ? WHERE cookie_hash = ?`
      ).run(JSON.stringify(affinity), now, hash);
    }

    if (incrementView) {
      db.prepare(
        `INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
         VALUES (?, ?, 'POST_ENGAGEMENT', 'post_open', ?, ?, ?)`
      ).run(
        `evt-${crypto.randomUUID().slice(0, 8)}`,
        hash,
        postId,
        JSON.stringify({ scrollPct: cleanScroll }),
        now
      );
    }

    res.json({ profile: buildVisitorProfileResponse(hash) });
  });

  app.post('/api/visitor/event', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const { category = 'FEATURE_USE', action, targetId = null, metadata = {} } = req.body || {};
    if (!action) {
      res.status(400).json({ error: 'action is required' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO visitor_events (id, cookie_hash, category, action, target_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `evt-${crypto.randomUUID().slice(0, 8)}`,
      hash,
      String(category),
      String(action),
      targetId ? String(targetId) : null,
      JSON.stringify(metadata || {}),
      now
    );

    // If user interacted with a tag page or tag filter, boost affinity for that tag
    if (
      (action === 'tag_article_view' || action === 'tag_filter_select') &&
      targetId &&
      typeof targetId === 'string'
    ) {
      const profRow = db
        .prepare('SELECT tag_affinity_json FROM visitor_profiles WHERE cookie_hash = ?')
        .get(hash) as any;
      let affinity: Record<string, number> = {};
      try {
        affinity = JSON.parse(profRow?.tag_affinity_json || '{}');
      } catch {
        affinity = {};
      }
      affinity[targetId] = Number(((affinity[targetId] || 0) + 2.0).toFixed(1));
      db.prepare(
        `UPDATE visitor_profiles SET tag_affinity_json = ?, last_seen_at = ? WHERE cookie_hash = ?`
      ).run(JSON.stringify(affinity), now, hash);
    }

    res.json({ ok: true });
  });

  app.post('/api/visitor/reset', (req: Request, res: Response) => {
    const hash = resolveAndEnsureVisitorCookieHash(req, res);
    const now = new Date().toISOString();
    db.prepare('DELETE FROM visitor_reading_history WHERE cookie_hash = ?').run(hash);
    db.prepare('DELETE FROM visitor_events WHERE cookie_hash = ?').run(hash);
    db.prepare('DELETE FROM reader_notes WHERE cookie_hash = ?').run(hash);
    db.prepare(
      `UPDATE visitor_profiles
       SET preferences_json = '{}', tag_affinity_json = '{}', last_seen_at = ?
       WHERE cookie_hash = ?`
    ).run(now, hash);

    res.json({ profile: buildVisitorProfileResponse(hash) });
  });

  // ==========================================================================
  // ADMIN COOKIE & BEHAVIORAL ANALYTICS API (/api/admin/analytics)
  // ==========================================================================
  app.get('/api/admin/analytics', requireAdmin, (_req: Request, res: Response) => {
    const totalVisitors = (
      db.prepare('SELECT COUNT(*) as c FROM visitor_profiles').get() as { c: number }
    ).c;
    const consentedVisitors = (
      db
        .prepare('SELECT COUNT(*) as c FROM visitor_profiles WHERE consent_accepted = 1')
        .get() as { c: number }
    ).c;

    const historyAgg = db
      .prepare(
        `SELECT
           COALESCE(SUM(view_count), 0) as totalViews,
           COALESCE(SUM(CASE WHEN is_liked = 1 THEN 1 ELSE 0 END), 0) as totalLikes,
           COALESCE(AVG(total_dwell_seconds), 0) as avgDwell
         FROM visitor_reading_history`
      )
      .get() as { totalViews: number; totalLikes: number; avgDwell: number };

    const totalGraphInteractions = (
      db
        .prepare("SELECT COUNT(*) as c FROM visitor_events WHERE category = 'GRAPH_INTERACTION'")
        .get() as { c: number }
    ).c;

    const totalFeatureEvents = (
      db
        .prepare("SELECT COUNT(*) as c FROM visitor_events WHERE category = 'FEATURE_USE'")
        .get() as { c: number }
    ).c;

    const featureActionLabels: Record<string, string> = {
      hero_search_query: 'جستجوی زنده و منطقی در سرصفحه (Hero Search)',
      hero_operator_chip: 'استفاده از تراشه‌های عملگر منطقی (AND / OR / NOT / دقیق)',
      filter_menu_open: 'باز کردن منوی فیلترهای واکنش‌گرا (ستون / کشو / شیت)',
      filter_applied: 'اعمال فیلتر بر روی فیلدهای پویا و برچسب‌ها',
      tag_article_view: 'مطالعه مقالات تلفیقی برچسب‌ها (/tags/:tag)',
      reader_preference_change: 'شخصی‌سازی تنظیمات مطالعه (تاریک/روشن، جهت، تراز)',
      reader_note_create: 'هایلایت و حاشیه‌نویسی دست‌نویس روی متن رساله‌ها (Reader Notes)',
      post_read_later_toggle: 'افزودن رساله به فهرست مطالعه بعدی (Read Later)',
      continue_reading_resume: 'ادامه مطالعه رساله از آخرین نقطه توقف (Continue Reading)',
      cookie_profile_merged: 'ادغام کوکی خواننده با حساب کاربری (Cookie-to-Profile Merge)',
      cookie_consent_ok: 'تأیید و پذیرش بنر کوکی در پایین صفحه',
    };

    const featureRows = db
      .prepare(
        `SELECT action, COUNT(*) as count, COUNT(DISTINCT cookie_hash) as uniqueVisitors
         FROM visitor_events
         WHERE category = 'FEATURE_USE'
         GROUP BY action
         ORDER BY count DESC`
      )
      .all() as { action: string; count: number; uniqueVisitors: number }[];

    const featureUsage = featureRows.map((r) => ({
      action: r.action,
      label: featureActionLabels[r.action] || r.action,
      count: r.count,
      uniqueVisitors: r.uniqueVisitors,
    }));

    const graphActionLabels: Record<string, string> = {
      graph_node_drag: 'کشیدن گره‌ها و تحریک فیزیک فنری (Obsidian Force Drag)',
      graph_hover_card_inspect: 'بازبینی کارت پیش‌نمایش شناور گره‌ها (Hover Card)',
      graph_node_click: 'کلیک و پیمایش مستقیم از روی گره‌های گراف',
      graph_hop_depth_change: 'تغییر شعاع همسایگی گراف (۱ گام / ۲ گام)',
      graph_filter_mode_change: 'فیلتر پیوندهای گراف (همه / ویکی‌لینک / برچسب)',
      graph_tag_nodes_toggle: 'نمایش یا نهفتن گره‌های برچسب در گراف',
      graph_reheat_physics: 'بازآرایی و تحریک مجدد انرژی فیزیک گراف',
    };

    const graphRows = db
      .prepare(
        `SELECT action, COUNT(*) as count, COUNT(DISTINCT cookie_hash) as uniqueVisitors
         FROM visitor_events
         WHERE category = 'GRAPH_INTERACTION'
         GROUP BY action
         ORDER BY count DESC`
      )
      .all() as { action: string; count: number; uniqueVisitors: number }[];

    const graphAnalytics = graphRows.map((r) => ({
      action: r.action,
      label: graphActionLabels[r.action] || r.action,
      count: r.count,
      uniqueVisitors: r.uniqueVisitors,
    }));

    const hydratedPosts = getHydratedPosts(true);
    const postHistoryRows = db
      .prepare(
        `SELECT
           post_id,
           COUNT(DISTINCT cookie_hash) as uniqueReaders,
           COALESCE(SUM(view_count), 0) as totalViews,
           COALESCE(SUM(CASE WHEN is_liked = 1 THEN 1 ELSE 0 END), 0) as likesCount,
           COALESCE(AVG(total_dwell_seconds), 0) as avgDwellSeconds,
           COALESCE(AVG(max_scroll_pct), 0) as avgScrollPct
         FROM visitor_reading_history
         GROUP BY post_id
         ORDER BY likesCount DESC, totalViews DESC`
      )
      .all() as any[];

    const topPosts = postHistoryRows
      .map((r) => {
        const found = hydratedPosts.find((p) => p.id === r.post_id);
        if (!found) return null;
        return {
          postId: r.post_id,
          title: found.title,
          type: String(found.fields?.type || found.tags[0] || 'رساله پژوهشی'),
          uniqueReaders: r.uniqueReaders,
          totalViews: r.totalViews,
          likesCount: r.likesCount,
          avgDwellSeconds: Math.round(r.avgDwellSeconds),
          avgScrollPct: Math.round(r.avgScrollPct),
        };
      })
      .filter(Boolean);

    const visitorRows = db
      .prepare(`SELECT * FROM visitor_profiles ORDER BY last_seen_at DESC LIMIT 20`)
      .all() as any[];

    const recentVisitors = visitorRows.map((v) => {
      let prefs = {};
      let affinity: Record<string, number> = {};
      try {
        prefs = JSON.parse(v.preferences_json || '{}');
      } catch {
        prefs = {};
      }
      try {
        affinity = JSON.parse(v.tag_affinity_json || '{}');
      } catch {
        affinity = {};
      }

      const hStats = db
        .prepare(
          `SELECT
             COUNT(*) as readCount,
             COALESCE(SUM(CASE WHEN is_liked = 1 THEN 1 ELSE 0 END), 0) as likedCount,
             COALESCE(SUM(total_dwell_seconds), 0) as totalDwellSeconds
           FROM visitor_reading_history
           WHERE cookie_hash = ?`
        )
        .get(v.cookie_hash) as {
        readCount: number;
        likedCount: number;
        totalDwellSeconds: number;
      };

      const evCount = (
        db
          .prepare('SELECT COUNT(*) as c FROM visitor_events WHERE cookie_hash = ?')
          .get(v.cookie_hash) as { c: number }
      ).c;

      const topTags = Object.entries(affinity)
        .map(([tag, score]) => ({ tag, score: Number(score) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4);

      return {
        cookieHash: v.cookie_hash,
        consentAccepted: Boolean(v.consent_accepted),
        consentAcceptedAt: v.consent_accepted_at || null,
        preferences: prefs,
        topTags,
        readCount: hStats.readCount,
        likedCount: hStats.likedCount,
        totalDwellSeconds: hStats.totalDwellSeconds,
        eventCount: evCount,
        lastSeenAt: v.last_seen_at,
      };
    });

    const recentEventsRows = db
      .prepare(`SELECT * FROM visitor_events ORDER BY created_at DESC LIMIT 30`)
      .all() as any[];

    const recentEvents = recentEventsRows.map((e) => {
      let meta = {};
      try {
        meta = JSON.parse(e.metadata_json || '{}');
      } catch {
        meta = {};
      }
      return {
        id: e.id,
        cookieHash: e.cookie_hash,
        category: e.category,
        action: e.action,
        targetId: e.target_id,
        metadata: meta,
        createdAt: e.created_at,
      };
    });

    res.json({
      summary: {
        totalVisitors,
        consentedVisitors,
        totalPostViews: historyAgg.totalViews,
        totalLikes: historyAgg.totalLikes,
        avgDwellSeconds: Math.round(historyAgg.avgDwell),
        totalGraphInteractions,
        totalFeatureEvents,
      },
      featureUsage,
      graphAnalytics,
      topPosts,
      recentVisitors,
      recentEvents,
    });
  });

  // --- TAURI & OFFLINE LOCAL EXPORT / INSTALLER STUDIO API ---
  app.get('/api/tauri/blueprint', (_req: Request, res: Response) => {
    const readSafe = (relPath: string) => {
      try {
        return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      } catch {
        return '';
      }
    };

    res.json({
      tauriVersion: '2.12.4',
      identifier: 'ir.folio.editorial.studio',
      productName: 'Folio',
      platforms: [
        {
          id: 'windows',
          name: 'Windows (10 / 11)',
          architectures: ['x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc'],
          bundles: ['.msi (Windows Installer)', '.exe (NSIS Setup)'],
          command: 'npm run tauri:build:windows',
          outputDir: 'src-tauri/target/release/bundle/msi/ & nsis/',
        },
        {
          id: 'linux',
          name: 'Linux (Ubuntu / Debian / Fedora / Arch)',
          architectures: ['x86_64-unknown-linux-gnu', 'aarch64-unknown-linux-gnu'],
          bundles: ['.deb (Debian/Ubuntu)', '.AppImage (Portable Linux)', '.rpm (Fedora/RHEL)'],
          command: 'npm run tauri:build:linux',
          outputDir: 'src-tauri/target/release/bundle/deb/ & appimage/',
        },
        {
          id: 'macos',
          name: 'macOS (Apple Silicon & Intel)',
          architectures: ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'universal-apple-darwin'],
          bundles: ['.dmg (macOS Disk Image)', '.app (Application Bundle)'],
          command: 'npm run tauri:build:macos',
          outputDir: 'src-tauri/target/release/bundle/dmg/ & macos/',
        },
        {
          id: 'android',
          name: 'Android (Mobile & Tablet — API 24+)',
          architectures: ['aarch64-linux-android', 'armv7-linux-androideabi', 'x86_64-linux-android'],
          bundles: ['.apk (Universal Android Package)', '.aab (Play Store Bundle)'],
          command: 'npm run tauri:android:init && npm run tauri:build:android',
          outputDir: 'src-tauri/gen/android/app/build/outputs/apk/universal/release/',
        },
      ],
      files: {
        'src-tauri/tauri.conf.json': readSafe('src-tauri/tauri.conf.json'),
        'src-tauri/Cargo.toml': readSafe('src-tauri/Cargo.toml'),
        'src-tauri/src/lib.rs': readSafe('src-tauri/src/lib.rs'),
        'src-tauri/src/main.rs': readSafe('src-tauri/src/main.rs'),
        'src-tauri/capabilities/default.json': readSafe('src-tauri/capabilities/default.json'),
        '.github/workflows/tauri-release.yml': readSafe('.github/workflows/tauri-release.yml'),
      },
    });
  });

  app.get('/api/tauri/export-offline-vault', (req: Request, res: Response) => {
    const cookieHash = resolveAndEnsureVisitorCookieHash(req, res);
    const posts = getHydratedPosts(true);
    const fieldsRows = db
      .prepare('SELECT * FROM field_definitions ORDER BY is_default DESC, created_at ASC')
      .all() as any[];
    const tagsRows = db
      .prepare(
        `SELECT t.*, COUNT(pt.post_id) as post_count
         FROM tags t
         LEFT JOIN post_tags pt ON t.id = pt.tag_id
         GROUP BY t.id
         ORDER BY t.name ASC`
      )
      .all() as any[];

    const snapshot = {
      version: 2,
      exportedAt: new Date().toISOString(),
      posts,
      fieldDefinitions: fieldsRows.map((f) => ({
        id: f.id,
        name: f.name,
        label: f.label,
        type: f.type,
        isDefault: Boolean(f.is_default),
        isRequired: Boolean(f.is_required),
        options: f.options ? JSON.parse(f.options) : [],
        createdAt: f.created_at,
      })),
      tags: tagsRows.map((t) => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
        color: t.color,
        description: t.description || '',
        postCount: Number(t.post_count || 0),
      })),
      visitorProfile: buildVisitorProfileResponse(cookieHash),
      lastSyncedAt: new Date().toISOString(),
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="folio-offline-vault-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.send(JSON.stringify(snapshot, null, 2));
  });

  app.get('/api/tauri/export-standalone-html', (req: Request, res: Response) => {
    const cookieHash = resolveAndEnsureVisitorCookieHash(req, res);
    const posts = getHydratedPosts(false);
    const tagsRows = db
      .prepare(
        `SELECT t.*, COUNT(pt.post_id) as post_count
         FROM tags t
         LEFT JOIN post_tags pt ON t.id = pt.tag_id
         GROUP BY t.id
         ORDER BY t.name ASC`
      )
      .all() as any[];
    const profile = buildVisitorProfileResponse(cookieHash);

    const safeJson = JSON.stringify({
      exportedAt: new Date().toISOString(),
      posts,
      tags: tagsRows,
      profile,
    }).replace(/<\/script/gi, '<\\/script');

    const html = `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>فولیو — نسخه پرتابل آفلاین محلی (Tauri & Local Archive)</title>
  <style>
    :root {
      --bg: #FBF9F5;
      --surface: #F5F2EB;
      --border: #E7E2D8;
      --ink: #1C1917;
      --muted: #57534E;
      --accent: #9A3412;
    }
    body.dark {
      --bg: #141210;
      --surface: #1C1917;
      --border: #2E2A27;
      --ink: #F5F2EB;
      --muted: #A8A29E;
      --accent: #FB923C;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Vazirmatn', 'Tahoma', system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.85;
      transition: background 0.2s, color 0.2s;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      background: var(--bg);
      border-bottom: 1px solid var(--border);
      padding: 14px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }
    .brand { display: flex; align-items: baseline; gap: 10px; cursor: pointer; }
    .brand h1 { margin: 0; font-size: 24px; font-weight: 900; }
    .brand span { font-size: 12px; color: var(--accent); font-weight: 700; }
    .toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .btn {
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 12px;
      cursor: pointer;
      font-family: inherit;
    }
    .btn.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
    .container { max-width: 960px; margin: 0 auto; padding: 32px 20px 80px; }
    .search-box {
      width: 100%;
      padding: 12px 16px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      font-family: inherit;
      font-size: 14px;
      margin-bottom: 24px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 22px;
      margin-bottom: 18px;
      cursor: pointer;
      transition: border-color 0.2s;
    }
    .card:hover { border-color: var(--accent); }
    .meta { font-size: 11px; color: var(--accent); font-weight: 700; margin-bottom: 6px; }
    .title { font-size: 20px; font-weight: 800; margin: 0 0 8px; }
    .subtitle { font-size: 14px; color: var(--muted); margin: 0 0 12px; }
    .tag {
      display: inline-block;
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 6px;
      border: 1px solid var(--border);
      margin-left: 6px;
      margin-top: 4px;
      color: var(--muted);
    }
    .article-body p { font-size: 16px; text-align: justify; margin: 0 0 18px; }
    .article-body h2, .article-body h3 { margin-top: 28px; color: var(--ink); }
    .article-body blockquote {
      border-right: 3px solid var(--accent);
      margin: 20px 0;
      padding: 10px 18px;
      background: var(--surface);
      font-style: italic;
    }
    .note-box {
      background: rgba(245, 158, 11, 0.14);
      border: 1px solid rgba(245, 158, 11, 0.45);
      border-radius: 8px;
      padding: 12px;
      margin: 12px 0;
      font-size: 13px;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand" onclick="renderIndex()">
      <h1>فولیو</h1>
      <span>نسخه آفلاین محلی (Tauri Portable Archive)</span>
    </div>
    <div class="toolbar">
      <button class="btn" onclick="renderIndex()">فهرست رساله‌ها</button>
      <button class="btn" onclick="renderNotes()">یادداشت‌ها و هایلایت‌های من (<span id="notes-count">0</span>)</button>
      <button class="btn" onclick="toggleTheme()">تغییر حالت روشن/تیره</button>
    </div>
  </header>
  <div class="container" id="app"></div>
  <script id="folio-vault" type="application/json">${safeJson}</script>
  <script>
    const vault = JSON.parse(document.getElementById('folio-vault').textContent);
    const localNotesKey = 'folio_portable_notes_v1';
    let notes = JSON.parse(localStorage.getItem(localNotesKey) || 'null') || (vault.profile && vault.profile.readerNotes) || [];
    let searchQuery = '';

    function saveNotes() {
      localStorage.setItem(localNotesKey, JSON.stringify(notes));
      document.getElementById('notes-count').textContent = notes.length;
    }

    function toggleTheme() {
      document.body.classList.toggle('dark');
    }

    function renderIndex() {
      saveNotes();
      const q = searchQuery.trim().toLowerCase();
      const filtered = vault.posts.filter(p =>
        !q ||
        p.title.toLowerCase().includes(q) ||
        String(p.fields?.abstract || '').toLowerCase().includes(q) ||
        (p.tags || []).some(t => t.toLowerCase().includes(q))
      );

      let html = '<input class="search-box" placeholder="جستجوی آفلاین در عنوان، چکیده و برچسب‌های رساله‌ها..." value="' + searchQuery.replace(/"/g, '&quot;') + '" oninput="searchQuery=this.value;renderIndex()" />';
      filtered.forEach(p => {
        html += '<div class="card" onclick="renderPost(\\'' + p.id + '\\')">' +
          '<div class="meta">' + (p.fields?.type || 'رساله پژوهشی') + ' • زمان مطالعه: ' + (p.fields?.readingTime || 5) + ' دقیقه</div>' +
          '<h2 class="title">' + p.title + '</h2>' +
          '<p class="subtitle">' + (p.fields?.subtitle || p.fields?.abstract || '') + '</p>' +
          '<div>' + (p.tags || []).map(t => '<span class="tag">#' + t + '</span>').join('') + '</div>' +
        '</div>';
      });
      document.getElementById('app').innerHTML = html;
    }

    function renderPost(postId) {
      const p = vault.posts.find(x => x.id === postId);
      if (!p) return renderIndex();
      const postNotes = notes.filter(n => n.postId === p.id);
      let blocksHtml = (p.contentBlocks || []).map(b => {
        if (b.type === 'heading1' || b.type === 'heading2') return '<h2>' + b.content + '</h2>';
        if (b.type === 'heading3') return '<h3>' + b.content + '</h3>';
        if (b.type === 'quote' || b.type === 'callout') return '<blockquote>' + b.content + '</blockquote>';
        if (b.type === 'paragraph') return '<p>' + b.content + '</p>';
        return '';
      }).join('');

      let notesHtml = postNotes.map(n =>
        '<div class="note-box"><strong>عبارت انتخابی:</strong> «' + n.selectedText + '»<br/>' +
        (n.noteText ? '<strong>یادداشت شما:</strong> ' + n.noteText : '<em>هایلایت بدون یادداشت</em>') + '</div>'
      ).join('');

      document.getElementById('app').innerHTML =
        '<button class="btn" onclick="renderIndex()" style="margin-bottom:18px">→ بازگشت به فهرست رساله‌ها</button>' +
        '<div class="meta">' + (p.fields?.type || 'رساله پژوهشی') + ' • ' + (p.authorName || 'تحریریه فولیو') + '</div>' +
        '<h1 style="font-size:28px;margin:6px 0 10px">' + p.title + '</h1>' +
        '<p class="subtitle">' + (p.fields?.subtitle || '') + '</p>' +
        '<hr style="border:0;border-top:1px solid var(--border);margin:20px 0" />' +
        '<div class="article-body" onmouseup="handleSelection(\\'' + p.id + '\\')">' + blocksHtml + '</div>' +
        '<hr style="border:0;border-top:1px solid var(--border);margin:28px 0" />' +
        '<h3>هایلایت‌ها و یادداشت‌های آفلاین این رساله (' + postNotes.length + ')</h3>' +
        '<p style="font-size:12px;color:var(--muted)">هر بخشی از متن بالا را انتخاب (Select) کنید تا مستقیماً به یادداشت‌های آفلاین شما افزوده شود.</p>' +
        (notesHtml || '<p style="font-size:12px;color:var(--muted)">هنوز یادداشتی برای این رساله ثبت نشده است.</p>');
    }

    function handleSelection(postId) {
      const sel = window.getSelection();
      const text = sel ? sel.toString().trim() : '';
      if (text.length < 3) return;
      const noteText = prompt('یادداشت شما برای عبارت انتخابی:\\n«' + text.slice(0, 120) + '»\\n(برای هایلایت ساده خالی بگذارید):', '');
      if (noteText === null) return;
      notes.unshift({
        id: 'note-' + Date.now(),
        postId,
        selectedText: text,
        noteText: noteText.trim(),
        createdAt: new Date().toISOString()
      });
      sel.removeAllRanges();
      saveNotes();
      renderPost(postId);
    }

    function renderNotes() {
      saveNotes();
      let html = '<h2>یادداشت‌ها و هایلایت‌های ذخیره‌شده آفلاین (' + notes.length + ')</h2>';
      if (notes.length === 0) {
        html += '<p style="color:var(--muted)">هنوز هیچ عبارت یا یادداشتی ثبت نشده است. وارد یکی از رساله‌ها شوید و بخشی از متن را انتخاب کنید.</p>';
      } else {
        notes.forEach(n => {
          const p = vault.posts.find(x => x.id === n.postId);
          html += '<div class="note-box" onclick="renderPost(\\'' + n.postId + '\\')" style="cursor:pointer">' +
            '<div class="meta">' + (p ? p.title : n.postId) + '</div>' +
            '<div><strong>«' + n.selectedText + '»</strong></div>' +
            (n.noteText ? '<div style="margin-top:6px">' + n.noteText + '</div>' : '') +
          '</div>';
        });
      }
      document.getElementById('app').innerHTML = html;
    }

    renderIndex();
  </script>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="folio-offline-portable-${new Date().toISOString().slice(0, 10)}.html"`
    );
    res.send(html);
  });

  // Mount Vite in development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Folio Full-Stack Server listening on http://localhost:${PORT}`);
  });
}

startServer();
