import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';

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
`);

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
  role: 'ADMIN' | 'EDITOR';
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
function seedDatabaseIfNeeded() {
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount > 0) return;

  const now = new Date().toISOString();

  // 1. Seed Users (First user with ADMIN role, plus two editors)
  const adminId = 'usr-admin-01';
  const editorElenaId = 'usr-editor-02';
  const editorDariusId = 'usr-editor-03';

  const insertUser = db.prepare(`
    INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `);
  insertUser.run(adminId, 'admin', 'آرشام میرزایی (سردبیر ارشد)', hashPassword('admin123'), 'ADMIN', now);
  insertUser.run(editorElenaId, 'elena', 'سهراب اخوان (پژوهشگر هنر و معماری)', hashPassword('editor123'), 'EDITOR', now);
  insertUser.run(editorDariusId, 'darius', 'پروانه رضوانی (متخصص نسخ خطی)', hashPassword('editor123'), 'EDITOR', now);

  logAudit(adminId, 'admin', 'SYSTEM_SEED', 'ایجاد حساب‌های اولیه سردبیری و اعضای هیئت تحریریه در پایگاه داده');

  // 2. Seed Dynamic Field Definitions (Persian canonical metadata fields)
  const insertField = db.prepare(`
    INSERT INTO field_definitions (id, name, label, type, is_default, is_required, options, created_at)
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

  // 3. Seed Tags
  const insertTag = db.prepare(`
    INSERT INTO tags (id, name, slug, color, created_at) VALUES (?, ?, ?, ?, ?)
  `);
  insertTag.run('tag-1', 'رساله پژوهشی', 'رساله-پژوهشی', '#9A3412', now);
  insertTag.run('tag-2', 'سفال و سرامیک', 'سفال-و-سرامیک', '#78350F', now);
  insertTag.run('tag-3', 'مخزن اسناد ابسیدین', 'مخزن-اسناد-ابسیدین', '#14532D', now);
  insertTag.run('tag-4', 'معماری و هندسه', 'معماری-و-هندسه', '#1E3A8A', now);
  insertTag.run('tag-5', 'کتاب‌آرایی و تذهیب', 'کتاب‌آرایی-و-تذهیب', '#57534E', now);
  insertTag.run('tag-6', 'یادداشت میدانی', 'یادداشت-میدانی', '#9A3412', now);
  insertTag.run('tag-7', 'مطالعه آرشیوی', 'مطالعه-آرشیوی', '#14532D', now);

  // 4. Register Generated Editorial Assets in MinIO Storage Table with Real SHA-256 Deduplication
  const seedAssets = [
    {
      id: 'ast-arch-01',
      file: '/src/assets/images/editorial_archival_architecture_1794299346633.jpg',
      name: 'رواق-و-ستون‌های-سنگی.jpg',
      caption: 'تصویر ۱ — هندسه سایه و روشنایی بر فراز رواق‌ها و ستون‌های سنگی در سپیده‌دم کویر نیشابور.',
    },
    {
      id: 'ast-cer-02',
      file: '/src/assets/images/editorial_ceramic_studio_1794299348172.jpg',
      name: 'سفالینه‌های-لعاب‌دار-زرین‌فام.jpg',
      caption: 'تصویر ۲ — ظروف سفالین لعاب‌دار زرین‌فام و خمره‌های دست‌ساز سنتی بر روی میز چوبی بلوط کهنسال.',
    },
    {
      id: 'ast-bot-03',
      file: '/src/assets/images/editorial_botanical_herbarium_1794299349663.jpg',
      name: 'نسخه-خطی-کاغذ-سمرقندی.jpg',
      caption: 'تصویر ۳ — نمونه‌های گیاهی و برگ زیتون کهن بر روی بستر کاغذ کتان دست‌ساز ۳۰۰ گرمی سمرقندی.',
    },
    {
      id: 'ast-lib-04',
      file: '/src/assets/images/editorial_library_monograph_1794299350507.jpg',
      name: 'رساله-صحافی-چرم-سوخت.jpg',
      caption: 'تصویر ۴ — نسخه‌های خطی صحافی‌شده با جلد چرمی سوخت و بافتار کاغذ دست‌ساز آهارمهره بر سنگ تراورتن.',
    },
    {
      id: 'ast-int-05',
      file: '/src/assets/images/editorial_minimalist_interior_1794299351804.jpg',
      name: 'پنجره-مشبک-ارسی.jpg',
      caption: 'تصویر ۵ — تابش نور خورشید از پنجره‌های چوبی مشبک اُرسی در گوشه‌نشینی کتابخانه و تالار مطالعه.',
    },
  ];

  const insertAsset = db.prepare(`
    INSERT INTO media_assets (id, sha256_hash, original_name, mime_type, size_bytes, storage_key, public_url, uploaded_by, created_at)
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
    INSERT INTO posts (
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
  const insertPostTag = db.prepare(`INSERT INTO post_tags (post_id, tag_id) VALUES (?, ?)`);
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
    INSERT INTO document_locks (post_id, user_id, username, display_name, acquired_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    'post-kyoto-alcove-draft',
    editorElenaId,
    'elena',
    'سهراب اخوان',
    now,
    lockExpires
  );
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
    'مجموعه پژوهش‌های معماری ایرانی و اقلیم کویر · سالنامه فولیو شماره ۱۴'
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
    'فرهنگ مادی و مردم‌نگاری کوره · یادداشت‌های پخت پاییزه'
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
    'لوح نسخه‌شناسی و نگارگری تیموری · شاهکار بایسنقری'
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
    'پیش‌نویس کارگاهی · بررسی میدانی کتیبه‌ها و تزیینات هندسی اصفهان'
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
}

seedDatabaseIfNeeded();
ensureCanonicalPostMetadata();

// ============================================================================
// 4. HELPER QUERIES TO HYDRATE POSTS & MEDIA ASSETS
// ============================================================================
function cleanupExpiredLocks() {
  db.prepare(`DELETE FROM document_locks WHERE expires_at < ?`).run(new Date().toISOString());
}

function getHydratedPosts(includeDrafts: boolean) {
  cleanupExpiredLocks();
  const rows = db
    .prepare(
      `SELECT p.*, u.display_name as author_name, u.username as author_username
       FROM posts p
       JOIN users u ON p.author_id = u.id
       ${includeDrafts ? '' : "WHERE p.status = 'RELEASED'"}
       ORDER BY COALESCE(p.published_at, p.updated_at) DESC`
    )
    .all() as any[];

  const fieldRows = db
    .prepare(
      `SELECT pfv.*, fd.name as field_name, fd.type as field_type
       FROM post_field_values pfv
       JOIN field_definitions fd ON pfv.field_definition_id = fd.id`
    )
    .all() as any[];

  const tagRows = db
    .prepare(
      `SELECT pt.post_id, t.name
       FROM post_tags pt
       JOIN tags t ON pt.tag_id = t.id`
    )
    .all() as any[];

  const lockRows = db.prepare(`SELECT * FROM document_locks`).all() as any[];

  return rows.map((r) => {
    const fields: Record<string, string | number | null> = {};
    for (const fr of fieldRows.filter((f) => f.post_id === r.id)) {
      if (fr.field_type === 'NUMBER') fields[fr.field_name] = fr.number_value;
      else if (fr.field_type === 'DATE') fields[fr.field_name] = fr.date_value;
      else if (fr.field_type === 'KEYWORD') fields[fr.field_name] = fr.keyword_value;
      else fields[fr.field_name] = fr.string_value;
    }

    const tags = tagRows.filter((t) => t.post_id === r.id).map((t) => t.name);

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

    const lockRow = lockRows.find((l) => l.post_id === r.id);

    let parsedBlocks = [];
    try {
      parsedBlocks = JSON.parse(r.content_blocks);
    } catch {
      parsedBlocks = [];
    }

    return {
      id: r.id,
      slug: r.slug,
      title: r.title,
      coverImage: r.cover_image,
      status: r.status,
      direction: r.direction,
      justifyParagraphs: Boolean(r.justify_paragraphs),
      contentBlocks: parsedBlocks,
      rawMarkdown: r.raw_markdown,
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
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      publishedAt: r.published_at,
    };
  });
}

// ============================================================================
// 5. EXPRESS SERVER & REST API ROUTES
// ============================================================================
async function startServer() {
  const app = express();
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

  // --- AUTHENTICATION API ---
  const loginSchema = z.object({
    username: z.string().min(1),
    password: z.string().min(1),
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid username or password format.' });
      return;
    }
    const { username, password } = parsed.data;
    const row = db
      .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)')
      .get(username.trim()) as any;

    if (!row || !row.is_active || !verifyPassword(password, row.password_hash)) {
      logAudit(null, username, 'LOGIN_FAILED', 'Invalid credentials or inactive account');
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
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

    logAudit(row.id, row.username, 'LOGIN_SUCCESS', `Signed in with role ${row.role}`);

    res.json({
      token,
      user: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        isActive: Boolean(row.is_active),
        createdAt: row.created_at,
      },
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
      },
    });
  });

  // --- ADMIN USERS MANAGEMENT API (/admin/users) ---
  app.get('/api/admin/users', requireAuth, requireAdmin, (_req: Request, res: Response) => {
    const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as any[];
    const auditRows = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 30').all() as any[];
    res.json({
      users: rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        role: r.role,
        isActive: Boolean(r.is_active),
        createdAt: r.created_at,
      })),
      auditLogs: auditRows.map((a) => ({
        id: a.id,
        username: a.username,
        action: a.action,
        details: a.details,
        createdAt: a.created_at,
      })),
    });
  });

  const createUserSchema = z.object({
    username: z.string().min(2).max(40).regex(/^[a-zA-Z0-9_.-]+$/),
    displayName: z.string().min(2).max(80),
    password: z.string().min(6).max(128),
    role: z.enum(['ADMIN', 'EDITOR']),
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
      },
    });
  });

  // --- DYNAMIC FIELDS & TAGS API ---
  app.get('/api/fields', (_req: Request, res: Response) => {
    const fields = db.prepare('SELECT * FROM field_definitions ORDER BY is_default DESC, created_at ASC').all() as any[];
    const tags = db
      .prepare(
        `SELECT t.*, COUNT(pt.post_id) as post_count
         FROM tags t
         LEFT JOIN post_tags pt ON t.id = pt.tag_id
         GROUP BY t.id
         ORDER BY t.name ASC`
      )
      .all() as any[];

    res.json({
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
        postCount: Number(t.post_count || 0),
      })),
    });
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
    const { name, color } = req.body;
    if (!name || String(name).trim().length < 2) {
      res.status(400).json({ error: 'Tag name must be at least 2 characters.' });
      return;
    }
    const cleanName = String(name).trim();
    const slug = cleanName.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || `tag-${crypto.randomUUID().slice(0, 4)}`;
    const existing = db.prepare('SELECT * FROM tags WHERE slug = ?').get(slug) as any;
    if (existing) {
      res.json({ tag: existing });
      return;
    }
    const id = `tag-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare('INSERT INTO tags (id, name, slug, color, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      cleanName,
      slug,
      color || '#9A3412',
      now
    );
    res.status(201).json({
      tag: { id, name: cleanName, slug, color: color || '#9A3412', postCount: 0 },
    });
  });

  app.delete('/api/admin/tags/:id', requireAuth, requireAdmin, (req: Request, res: Response) => {
    db.prepare('DELETE FROM tags WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  // --- POSTS API (Guest view sees RELEASED posts; Editor/Admin sees DRAFT + RELEASED) ---
  app.get('/api/posts', (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload | null;
    const includeDrafts = Boolean(user && (user.role === 'ADMIN' || user.role === 'EDITOR'));
    const posts = getHydratedPosts(includeDrafts);
    res.json({ posts });
  });

  app.post('/api/posts', requireAuth, (req: Request, res: Response) => {
    const user = (req as any).user as SessionPayload;
    const {
      title = 'پیش‌نویس بدون عنوان',
      coverImage = null,
      status = 'DRAFT',
      direction = 'RTL',
      justifyParagraphs = true,
      contentBlocks = [],
      rawMarkdown = '',
      obsidianFolder = null,
      fields = {},
      tags = [],
      mediaAssetLinks = [],
    } = req.body;

    const id = `post-${crypto.randomUUID().slice(0, 8)}`;
    const baseSlug =
      String(title)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '') || 'post';
    const slug = `${baseSlug}-${id.slice(-4)}`;
    const now = new Date().toISOString();
    const publishedAt = status === 'RELEASED' ? now : null;

    db.prepare(
      `INSERT INTO posts (
        id, slug, title, cover_image, status, direction, justify_paragraphs,
        content_blocks, raw_markdown, obsidian_folder, author_id, created_at, updated_at, published_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      title,
      coverImage,
      status,
      direction,
      justifyParagraphs ? 1 : 0,
      JSON.stringify(contentBlocks),
      rawMarkdown,
      obsidianFolder,
      user.userId,
      now,
      now,
      publishedAt
    );

    // Save dynamic field values (auto-create FieldDefinition if Obsidian import introduced a new frontmatter field)
    savePostFieldsAndTags(id, fields, tags, mediaAssetLinks);

    logAudit(user.userId, user.username, 'POST_CREATED', `Created post "${title}" (${status})`);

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
      status = existing.status,
      direction = existing.direction,
      justifyParagraphs = Boolean(existing.justify_paragraphs),
      contentBlocks,
      rawMarkdown = existing.raw_markdown,
      fields,
      tags,
      mediaAssetLinks,
    } = req.body;

    const now = new Date().toISOString();
    const publishedAt =
      status === 'RELEASED' && !existing.published_at ? now : existing.published_at;

    db.prepare(
      `UPDATE posts SET
        title = ?, cover_image = ?, status = ?, direction = ?, justify_paragraphs = ?,
        content_blocks = ?, raw_markdown = ?, updated_at = ?, published_at = ?
       WHERE id = ?`
    ).run(
      title,
      coverImage,
      status,
      direction,
      justifyParagraphs ? 1 : 0,
      contentBlocks ? JSON.stringify(contentBlocks) : existing.content_blocks,
      rawMarkdown,
      now,
      publishedAt,
      id
    );

    if (fields || tags || mediaAssetLinks) {
      savePostFieldsAndTags(id, fields, tags, mediaAssetLinks);
    }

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
  app.get('/api/files', (_req: Request, res: Response) => {
    const assets = db.prepare('SELECT * FROM media_assets ORDER BY created_at DESC').all() as any[];
    const links = db
      .prepare(
        `SELECT pml.*, p.title as post_title, p.slug as post_slug
         FROM post_media_links pml
         JOIN posts p ON pml.post_id = p.id`
      )
      .all() as any[];

    res.json({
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
    });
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
  }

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
