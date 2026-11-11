import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  FolderUp,
  Search,
  Lock,
  Edit3,
  Eye,
  Trash2,
  HardDrive,
  Upload,
  CheckCircle2,
  FileText,
  Copy,
  Check,
  Film,
  Share2,
} from 'lucide-react';
import type {
  FieldDefinition,
  MediaAssetRecord,
  PostRecord,
  UserRecord,
} from '../types/folio';
import { ImageWithFallback } from './MediaGroupAndLightbox';
import { KnowledgeGraphView } from './KnowledgeGraphView';
import {
  apiFetch,
  formatBytes,
  formatDateShort,
  isVideoMedia,
  uploadMediaFileToMinio,
} from '../lib/utils';

interface EditorDashboardProps {
  posts: PostRecord[];
  fieldDefinitions: FieldDefinition[];
  currentUser: UserRecord;
  onOpenEditor: (postId: string) => void;
  onPreviewPost: (postId: string) => void;
  onCreateNewPost: () => void;
  onOpenObsidianModal: () => void;
  onDeletePost: (postId: string) => void;
  onNavigateFiles: () => void;
}

export const EditorDashboardView: React.FC<EditorDashboardProps> = ({
  posts,
  fieldDefinitions,
  currentUser,
  onOpenEditor,
  onPreviewPost,
  onCreateNewPost,
  onOpenObsidianModal,
  onDeletePost,
  onNavigateFiles,
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'RELEASED' | 'DRAFT' | 'LOCKED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [fieldFilters, setFieldFilters] = useState<Record<string, string>>({});
  const [showVaultGraph, setShowVaultGraph] = useState<boolean>(false);

  const filteredPosts = posts.filter((post) => {
    if (statusFilter === 'RELEASED' && post.status !== 'RELEASED') return false;
    if (statusFilter === 'DRAFT' && post.status !== 'DRAFT') return false;
    if (statusFilter === 'LOCKED' && !post.lock) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchTitle = post.title.toLowerCase().includes(q);
      const matchSubtitle = String(post.fields.subtitle || '').toLowerCase().includes(q);
      const matchAbstract = String(
        post.fields.abstract || post.fields.description || ''
      )
        .toLowerCase()
        .includes(q);
      if (!matchTitle && !matchSubtitle && !matchAbstract) return false;
    }

    for (const [fName, fVal] of Object.entries(fieldFilters)) {
      if (!fVal || fVal === 'ALL') continue;
      const pv = post.fields[fName];
      if (pv === undefined || pv === null) return false;
      if (!String(pv).toLowerCase().includes(fVal.toLowerCase())) return false;
    }

    return true;
  });

  const draftCount = posts.filter((p) => p.status === 'DRAFT').length;
  const releasedCount = posts.filter((p) => p.status === 'RELEASED').length;
  const lockedCount = posts.filter((p) => Boolean(p.lock)).length;

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 font-sans-ui space-y-6" dir="rtl">
      {/* Studio Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-5">
        <div>
          <h1 className="text-2xl font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            میز کار تحریریه و اسناد بایگانی
          </h1>
          <p className="text-xs text-[#78716C] dark:text-[#A8A29E] mt-0.5">
            وارد شده با عنوان <strong>{currentUser.displayName}</strong> ({currentUser.role === 'ADMIN' ? 'مدیر ارشد' : 'دبیر تحریریه'}) · سامانه قفل همزمانی بلادرنگ فعال است
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowVaultGraph((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showVaultGraph
                ? 'border-[#9A3412] bg-[#9A3412] text-white'
                : 'border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] hover:border-[#9A3412]'
            }`}
          >
            <Share2 className="w-3.5 h-3.5 text-current" />
            <span>{showVaultGraph ? 'بستن گراف' : 'نمای گراف اسناد'}</span>
          </button>

          <button
            type="button"
            onClick={onNavigateFiles}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] text-xs font-medium hover:border-[#9A3412] transition-colors whitespace-nowrap shrink-0"
          >
            <HardDrive className="w-3.5 h-3.5 text-[#9A3412]" />
            <span>مخزن اسناد MinIO</span>
          </button>

          <button
            type="button"
            onClick={onOpenObsidianModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FB923C] text-xs font-medium hover:bg-[#9A3412]/20 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderUp className="w-3.5 h-3.5" />
            <span>ورود پوشه از Obsidian</span>
          </button>

          <button
            type="button"
            onClick={onCreateNewPost}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] transition-colors whitespace-nowrap shrink-0 shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>ایجاد رساله جدید</span>
          </button>
        </div>
      </div>

      {showVaultGraph && (
        <KnowledgeGraphView
          posts={filteredPosts}
          onNavigatePost={onOpenEditor}
          title="گراف دانش اسناد تحریریه (منتشر شده و پیش‌نویس‌ها)"
          subtitle="برای بازگشایی و ویرایش مستقیم هر سند، بر روی گره مربوطه کلیک فرمایید"
          heightClass="h-[440px]"
        />
      )}

      {/* Editor Filter Bar (Status Tabs + Dynamic Field Filters) */}
      <div className="p-4 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/70 dark:bg-[#1C1917] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-md bg-[#EBE6DF] dark:bg-[#262320]">
            {(
              [
                { id: 'ALL', label: `همه اسناد (${posts.length})` },
                { id: 'RELEASED', label: `منتشر شده (${releasedCount})` },
                { id: 'DRAFT', label: `پیش‌نویس‌ها (${draftCount})` },
                { id: 'LOCKED', label: `اسناد قفل‌شده (${lockedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs font-semibold'
                    : 'text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجو در عنوان، عنوان فرعی یا چکیده..."
              className="w-full pl-8 pr-3 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#E7E2D8] dark:border-[#2E2A27]">
          {fieldDefinitions
            .filter(
              (f) =>
                !['description', 'abstract', 'subtitle', 'subSubtitle', 'resources'].includes(
                  f.name
                )
            )
            .map((fieldDef) => (
              <div key={fieldDef.id} className="flex items-center gap-2">
                <label className="text-[11px] font-medium text-[#78716C] shrink-0 w-24 truncate">
                  {fieldDef.label}:
                </label>
                {fieldDef.type === 'KEYWORD' && fieldDef.options && fieldDef.options.length > 0 ? (
                  <select
                    value={fieldFilters[fieldDef.name] || 'ALL'}
                    onChange={(e) =>
                      setFieldFilters((prev) => ({ ...prev, [fieldDef.name]: e.target.value }))
                    }
                    className="flex-1 px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
                  >
                    <option value="ALL">همه</option>
                    {fieldDef.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={fieldFilters[fieldDef.name] || ''}
                    onChange={(e) =>
                      setFieldFilters((prev) => ({ ...prev, [fieldDef.name]: e.target.value }))
                    }
                    placeholder={`پالایش ${fieldDef.label}...`}
                    className="flex-1 px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-mono-tabular"
                  />
                )}
              </div>
            ))}
        </div>
      </div>

      {/* Editor Post Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {filteredPosts.map((post) => {
          const isLocked = Boolean(post.lock);
          const lockedByOther = Boolean(post.lock && post.lock.userId !== currentUser.id);

          return (
            <div
              key={post.id}
              className="group rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917] overflow-hidden flex flex-col justify-between transition-colors hover:border-[#9A3412]/60"
            >
              <div>
                <div
                  onClick={() => onOpenEditor(post.id)}
                  className="relative aspect-[16/9] bg-[#EBE6DF] dark:bg-[#262320] cursor-pointer overflow-hidden border-b border-[#E7E2D8] dark:border-[#2E2A27]"
                >
                  <ImageWithFallback
                    src={post.coverImage || ''}
                    alt={post.title}
                    className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  />

                  {isLocked && post.lock && (
                    <div
                      className={`absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium shadow-md ${
                        lockedByOther
                          ? 'bg-[#D97706] text-white'
                          : 'bg-[#14532D] text-white'
                      }`}
                    >
                      <Lock className="w-3 h-3 shrink-0" />
                      <span>{post.lock.displayName} در حال ویرایش است</span>
                    </div>
                  )}
                </div>

                <div className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-[#78716C] font-mono-tabular">
                    <span className="flex items-center gap-1.5">
                      {post.status === 'RELEASED' ? (
                        <strong className="text-[#14532D] dark:text-[#4ADE80] font-sans-ui">
                          منتشر شده
                        </strong>
                      ) : (
                        <strong className="text-[#D97706] font-sans-ui">پیش‌نویس</strong>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="px-1.5 py-0.5 rounded bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FB923C] font-sans-ui font-medium text-[11px]">
                        {String(post.fields.type || post.tags[0] || 'تک‌نگاری')}
                      </span>
                    </span>
                    <span>{formatDateShort(post.updatedAt)}</span>
                  </div>

                  {post.fields.subSubtitle && (
                    <div className="text-[11px] font-serif-display font-semibold text-[#57534E] dark:text-[#A8A29E] truncate">
                      {String(post.fields.subSubtitle)}
                    </div>
                  )}

                  <h2
                    onClick={() => onOpenEditor(post.id)}
                    className="text-xl font-serif-display font-bold text-[#0C0A09] dark:text-[#FAF8F5] cursor-pointer hover:text-[#9A3412] dark:hover:text-[#FB923C] leading-snug"
                  >
                    {post.title}
                  </h2>

                  {post.fields.subtitle && (
                    <p className="text-xs font-serif-display font-medium text-[#44403C] dark:text-[#D6D3D1] line-clamp-1">
                      {String(post.fields.subtitle)}
                    </p>
                  )}

                  <p className="text-xs text-[#57534E] dark:text-[#A8A29E] line-clamp-2 leading-relaxed">
                    {String(
                      post.fields.abstract ||
                        post.fields.description ||
                        'بدون چکیده ثبت‌شده.'
                    )}
                  </p>

                  {post.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      {post.tags.map((t) => (
                        <span
                          key={t}
                          className="px-1.5 py-0.5 rounded bg-[#EBE6DF] dark:bg-[#262320] text-[10px] font-mono-tabular text-[#57534E] dark:text-[#A8A29E]"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="pt-2 border-t border-[#E7E2D8] dark:border-[#2E2A27] flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#78716C]">
                    {fieldDefinitions
                      .filter(
                        (f) =>
                          ![
                            'description',
                            'abstract',
                            'subtitle',
                            'subSubtitle',
                            'type',
                            'resources',
                          ].includes(f.name) &&
                          post.fields[f.name] !== undefined &&
                          post.fields[f.name] !== null &&
                          post.fields[f.name] !== ''
                      )
                      .map((f) => (
                        <span key={f.id}>
                          <strong className="text-[#292524] dark:text-[#E7E5E4]">
                            {f.label}:
                          </strong>{' '}
                          <span className="font-mono-tabular">{String(post.fields[f.name])}</span>
                        </span>
                      ))}
                    {post.fields.resources && (
                      <span>
                        <strong className="text-[#9A3412] dark:text-[#FB923C]">
                          منابع و اسناد:
                        </strong>{' '}
                        <span className="font-mono-tabular">
                          {
                            String(post.fields.resources)
                              .split(/\n|·/)
                              .map((s) => s.trim())
                              .filter(Boolean).length
                          }
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="px-5 py-3 border-t border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5]/70 dark:bg-[#141210]/60 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => onOpenEditor(post.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9A3412] dark:text-[#FB923C] hover:underline whitespace-nowrap shrink-0"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{lockedByOther ? 'مشاهده (قفل توسط همکار)' : 'ویرایش در استودیو'}</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPreviewPost(post.id)}
                    className="inline-flex items-center gap-1 text-xs text-[#78716C] hover:text-[#1C1917] dark:hover:text-white"
                    title="پیش‌نمایش خواننده"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>پیش‌نمایش</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePost(post.id)}
                    className="p-1 text-[#78716C] hover:text-red-600"
                    title="حذف سند"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// MINIO DEDUPLICATED FILES PAGE (/editor/files)
// ============================================================================
interface EditorFilesViewProps {
  onBackToEditor: () => void;
  onOpenPost: (postId: string) => void;
}

export const EditorFilesView: React.FC<EditorFilesViewProps> = ({
  onBackToEditor,
  onOpenPost,
}) => {
  const [files, setFiles] = useState<MediaAssetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchFiles = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/files');
      if (res.ok) {
        const data = await res.json();
        setFiles(data.files || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchFiles();
  }, []);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setUploadNotice(null);
    setUploading(true);

    try {
      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        const data = await uploadMediaFileToMinio(file, {
          usageContext: 'vault-upload',
        });
        if (data && data.asset) {
          setUploadNotice(
            data.deduplicated
              ? `حذف هوشمند تکرار: پرونده "${file.name}" با چکیده SHA-256 موجود (${data.asset.sha256Hash.slice(0, 12)}…) مطابقت داشت و بدون اشغال فضای مجدد استفاده شد!`
              : `پرونده جدید "${file.name}" (${formatBytes(data.asset.sizeBytes)}) با موفقیت در مخزن ذخیره‌سازی ذخیره شد.`
          );
        }
      }
      await fetchFiles();
    } finally {
      setUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  const totalBytes = files.reduce((acc, f) => acc + f.sizeBytes, 0);
  const totalReferences = files.reduce((acc, f) => acc + f.linkedPosts.length, 0);

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 font-sans-ui space-y-6" dir="rtl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-5">
        <div>
          <h1 className="text-2xl font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            مخزن اسناد و دارایی‌های چندرسانه‌ای MinIO
          </h1>
          <p className="text-xs text-[#78716C] mt-0.5 font-mono-tabular">
            مخزن: s3://folio-media-vault · {files.length} پرونده با کد یکتای SHA-256 · {totalReferences} پیوند در اسناد · {formatBytes(totalBytes)} حجم ذخیره‌سازی
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToEditor}
            className="px-3 py-2 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] text-xs font-medium hover:border-[#9A3412]"
          >
            بازگشت به استودیو
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*,audio/*,.mp4,.webm,.mov,.m4v,.ogv,.mkv,.avi,.mp3,.wav,.ogg,.m4a,.pdf"
            multiple
            onChange={handleUploadFile}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>
              {uploading
                ? 'در حال ارسال به مخزن…'
                : 'بارگذاری تصویر / ویدیو (با بررسی حذف تکرار)'}
            </span>
          </button>
        </div>
      </div>

      {uploadNotice && (
        <div className="p-4 rounded-lg border border-[#14532D]/40 bg-[#14532D]/10 text-xs text-[#14532D] dark:text-[#4ADE80] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{uploadNotice}</span>
        </div>
      )}

      {/* High-Density MinIO Assets Table */}
      <div className="rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] text-[#78716C]">
                <th className="py-3 px-4 font-semibold">پیش‌نمایش</th>
                <th className="py-3 px-4 font-semibold">نام پرونده و کلید ذخیره</th>
                <th className="py-3 px-4 font-semibold">کد یکتای محتوایی SHA-256</th>
                <th className="py-3 px-4 font-semibold text-left">حجم</th>
                <th className="py-3 px-4 font-semibold">اسناد مرتبط (حذف تکرار)</th>
                <th className="py-3 px-4 font-semibold text-left">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E2D8] dark:divide-[#2E2A27]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#78716C]">
                    در حال بارگذاری فهرست پرونده‌های مخزن…
                  </td>
                </tr>
              ) : (
                files.map((asset) => {
                  const isVid = isVideoMedia(asset.originalName, asset.mimeType);
                  return (
                    <tr
                      key={asset.id}
                      className="hover:bg-[#F4EFE6]/50 dark:hover:bg-[#262320]/40 transition-colors"
                    >
                      <td className="py-3 px-4 w-20">
                        <div className="w-16 h-12 rounded overflow-hidden border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF]">
                          <ImageWithFallback
                            src={asset.publicUrl}
                            alt={asset.originalName}
                            mimeType={asset.mimeType}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5">
                          {isVid && <Film className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />}
                          <span>{asset.originalName}</span>
                        </div>
                        <div className="text-[11px] font-mono-tabular text-[#78716C] mt-0.5" dir="ltr">
                          {asset.storageKey}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono-tabular text-[11px] text-[#57534E] dark:text-[#A8A29E]" dir="ltr">
                        <span title={asset.sha256Hash}>{asset.sha256Hash.slice(0, 18)}…</span>
                        {asset.linkedPosts.length > 1 && (
                          <div className="text-[10px] text-[#14532D] dark:text-[#4ADE80] mt-0.5" dir="rtl">
                            حذف تکرار ({asset.linkedPosts.length} بار استفاده)
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left font-mono-tabular text-[#57534E] dark:text-[#A8A29E]">
                        {formatBytes(asset.sizeBytes)}
                      </td>

                      <td className="py-3 px-4">
                        {asset.linkedPosts.length === 0 ? (
                          <span className="text-[#78716C]">پرونده بدون پیوند در اسناد</span>
                        ) : (
                          <div className="space-y-1">
                            {asset.linkedPosts.map((lp, idx) => (
                              <button
                                key={`${lp.postId}-${idx}`}
                                type="button"
                                onClick={() => onOpenPost(lp.postId)}
                                className="flex items-center gap-1.5 text-right text-xs text-[#9A3412] dark:text-[#FB923C] hover:underline"
                              >
                                <FileText className="w-3 h-3 shrink-0" />
                                <span className="truncate max-w-[220px]">{lp.postTitle}</span>
                                <span className="text-[10px] font-mono-tabular text-[#78716C]">
                                  ({lp.usageContext})
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(`![[${asset.originalName}]]`);
                              setCopiedId(asset.id);
                              setTimeout(() => setCopiedId(null), 1500);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] text-[11px] hover:border-[#9A3412]"
                            title="کپی ساختار پیوست ابسیدین ![[...]]"
                          >
                            {copiedId === asset.id ? (
                              <>
                                <Check className="w-3 h-3 text-[#14532D]" />
                                <span>کپی شد</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>کپی ساختار پیوست</span>
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
