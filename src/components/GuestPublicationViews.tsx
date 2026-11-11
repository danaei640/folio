import React, { useState, useEffect } from 'react';
import {
  Search,
  SlidersHorizontal,
  ArrowRight,
  ArrowLeft,
  AlignJustify,
  AlignLeft,
  Languages,
  RotateCcw,
  BookOpen,
  MoreHorizontal,
  Share2,
} from 'lucide-react';
import type {
  FieldDefinition,
  MediaAssetRecord,
  PostRecord,
  TagRecord,
  TextDirection,
} from '../types/folio';
import { BlockRenderer, renderInlineObsidianContent } from './BlockRenderer';
import { ImageWithFallback } from './MediaGroupAndLightbox';
import { KnowledgeGraphView } from './KnowledgeGraphView';
import { apiFetch, formatDateShort } from '../lib/utils';

interface GuestPostsIndexProps {
  posts: PostRecord[];
  fieldDefinitions: FieldDefinition[];
  tags: TagRecord[];
  onOpenPost: (postId: string) => void;
}

export const GuestPostsIndexView: React.FC<GuestPostsIndexProps> = ({
  posts,
  fieldDefinitions,
  tags,
  onOpenPost,
}) => {
  const releasedPosts = posts.filter((p) => p.status === 'RELEASED');

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('ALL');
  const [fieldFilters, setFieldFilters] = useState<Record<string, string>>({});
  const [numberMaxFilters, setNumberMaxFilters] = useState<Record<string, number | ''>>({});
  const [showGlobalGraph, setShowGlobalGraph] = useState<boolean>(false);

  const resetAllFilters = () => {
    setSearchQuery('');
    setSelectedTag('ALL');
    setFieldFilters({});
    setNumberMaxFilters({});
  };

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedTag !== 'ALL' ||
    Object.values(fieldFilters).some((v) => v && v !== 'ALL') ||
    Object.values(numberMaxFilters).some((v) => v !== '' && v !== undefined);

  const filteredPosts = releasedPosts.filter((post) => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const inTitle = post.title.toLowerCase().includes(q);
      const inSubtitle = String(post.fields.subtitle || '').toLowerCase().includes(q);
      const inSubSubtitle = String(post.fields.subSubtitle || '').toLowerCase().includes(q);
      const inAbstract = String(
        post.fields.abstract || post.fields.description || ''
      )
        .toLowerCase()
        .includes(q);
      const inResources = String(post.fields.resources || '').toLowerCase().includes(q);
      const inAuthor = post.authorName.toLowerCase().includes(q);
      if (
        !inTitle &&
        !inSubtitle &&
        !inSubSubtitle &&
        !inAbstract &&
        !inResources &&
        !inAuthor
      ) {
        return false;
      }
    }

    if (selectedTag !== 'ALL' && !post.tags.includes(selectedTag)) {
      return false;
    }

    for (const [fieldName, filterVal] of Object.entries(fieldFilters)) {
      if (!filterVal || filterVal === 'ALL') continue;
      const postVal = post.fields[fieldName];
      if (postVal === undefined || postVal === null) return false;
      const fieldDef = fieldDefinitions.find((f) => f.name === fieldName);
      if (fieldDef?.type === 'KEYWORD') {
        if (String(postVal).toLowerCase() !== filterVal.toLowerCase()) return false;
      } else if (fieldDef?.type === 'DATE') {
        if (!String(postVal).startsWith(filterVal)) return false;
      } else {
        if (!String(postVal).toLowerCase().includes(filterVal.toLowerCase())) return false;
      }
    }

    for (const [fieldName, maxVal] of Object.entries(numberMaxFilters)) {
      if (maxVal === '' || maxVal === undefined) continue;
      const numVal = Number(post.fields[fieldName]);
      if (Number.isNaN(numVal) || numVal > Number(maxVal)) return false;
    }

    return true;
  });

  const leadPost = !hasActiveFilters && filteredPosts.length > 0 ? filteredPosts[0] : null;
  const catalogPosts = leadPost ? filteredPosts.slice(1) : filteredPosts;

  const keywordFields = fieldDefinitions.filter((f) => f.type === 'KEYWORD');
  const numberFields = fieldDefinitions.filter((f) => f.type === 'NUMBER');
  const dateFields = fieldDefinitions.filter((f) => f.type === 'DATE');
  const customStringFields = fieldDefinitions.filter(
    (f) =>
      f.type === 'STRING' &&
      !['description', 'abstract', 'subtitle', 'subSubtitle', 'resources'].includes(f.name)
  );

  return (
    <div className="max-w-6xl mx-auto px-6 py-10 sm:py-14 space-y-14">
      {/* TIER 1: LEAD MONOGRAPH MARQUEE (When unfiltered) */}
      {leadPost && (
        <section className="pb-12 border-b border-[#E7E2D8] dark:border-[#2E2A27]">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div
              onClick={() => onOpenPost(leadPost.id)}
              className="lg:col-span-7 group cursor-pointer overflow-hidden rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320] min-h-[320px] sm:min-h-[420px]"
            >
              <ImageWithFallback
                src={leadPost.coverImage || ''}
                alt={leadPost.title}
                className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.015]"
              />
            </div>

            <div className="lg:col-span-5 flex flex-col justify-between py-2">
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#78716C] dark:text-[#A8A29E] font-sans-ui">
                  <span className="px-2 py-0.5 rounded bg-[#9A3412]/15 text-[#9A3412] dark:text-[#FB923C] font-semibold">
                    {String(leadPost.fields.type || leadPost.tags[0] || 'تک‌نگاری')}
                  </span>
                  {leadPost.fields.subSubtitle && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-serif-display font-semibold text-[#57534E] dark:text-[#A8A29E]">
                        {String(leadPost.fields.subSubtitle)}
                      </span>
                    </>
                  )}
                  {leadPost.fields.readingTime && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {leadPost.fields.readingTime} دقیقه مطالعه
                      </span>
                    </>
                  )}
                </div>

                <h1
                  onClick={() => onOpenPost(leadPost.id)}
                  className="text-3xl sm:text-4xl lg:text-[44px] font-serif-display font-black text-[#0C0A09] dark:text-[#FAF8F5] leading-[1.15] tracking-tight cursor-pointer hover:text-[#9A3412] dark:hover:text-[#FB923C] transition-colors"
                >
                  {leadPost.title}
                </h1>

                {leadPost.fields.subtitle && (
                  <p className="text-xl font-serif-display font-bold text-[#292524] dark:text-[#E7E5E4] leading-relaxed">
                    {String(leadPost.fields.subtitle)}
                  </p>
                )}

                <p className="font-serif-prose text-sm text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
                  {String(leadPost.fields.abstract || leadPost.fields.description || '')}
                </p>

                {leadPost.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {leadPost.tags.map((t) => (
                      <span
                        key={t}
                        className="text-[11px] font-mono-tabular text-[#78716C] dark:text-[#A8A29E]"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-8 mt-8 border-t border-[#E7E2D8] dark:border-[#2E2A27] flex items-center justify-between">
                <div className="text-xs text-[#78716C] dark:text-[#A8A29E] font-sans-ui">
                  <span>به قلم {leadPost.authorName}</span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    {formatDateShort(
                      String(leadPost.fields.issueDate || leadPost.publishedAt || leadPost.updatedAt)
                    )}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenPost(leadPost.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#1C1917] text-xs font-medium hover:bg-[#9A3412] dark:hover:bg-[#FB923C] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  <span>مطالعه رساله</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TIER 2: ATTRACTIVE INTERACTIVE DYNAMIC FIELD FILTER CONSOLE */}
      <section className="rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/75 dark:bg-[#1C1917] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-4">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-[#9A3412]" />
            <h2 className="text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              کاوشگر اسناد و فیلدهای پژوهشی
            </h2>
            <span className="text-xs text-[#78716C] font-mono-tabular">
              ({filteredPosts.length} از {releasedPosts.length} تک‌نگاری)
            </span>
          </div>

          <div className="flex items-center gap-3">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9A3412] hover:underline whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>پاکسازی همه فیلترها</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowGlobalGraph((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showGlobalGraph
                  ? 'border-[#9A3412] bg-[#9A3412] text-white'
                  : 'border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] hover:border-[#9A3412]'
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>{showGlobalGraph ? 'بستن گراف دانش' : 'نمای شبکه و گراف دانش'}</span>
            </button>
          </div>
        </div>

        {showGlobalGraph && (
          <div className="pt-2">
            <KnowledgeGraphView
              posts={releasedPosts}
              onNavigatePost={onOpenPost}
              title="گراف دانش اسناد و پژوهش‌های تاریخی"
              subtitle="شبکه تعاملی ارتباط میان تمامی تک‌نگاری‌های منتشر شده بر اساس [[پیوندهای درونی]] و #برچسب‌ها"
              heightClass="h-[440px]"
            />
          </div>
        )}

        {keywordFields.map((kwField) => {
          const distinctValues = Array.from(
            new Set([
              ...(kwField.options || []),
              ...releasedPosts
                .map((p) => p.fields[kwField.name])
                .filter((v): v is string => Boolean(v && typeof v === 'string')),
            ])
          );
          const currentSelected = fieldFilters[kwField.name] || 'ALL';

          return (
            <div key={kwField.id} className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[#78716C] w-24 shrink-0">
                {kwField.label}:
              </span>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#EBE6DF] dark:bg-[#262320]">
                <button
                  type="button"
                  onClick={() =>
                    setFieldFilters((prev) => ({ ...prev, [kwField.name]: 'ALL' }))
                  }
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    currentSelected === 'ALL'
                      ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs'
                      : 'text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
                  }`}
                >
                  همه {kwField.label}ها
                </button>
                {distinctValues.map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() =>
                      setFieldFilters((prev) => ({ ...prev, [kwField.name]: val }))
                    }
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      currentSelected === val
                        ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#9A3412] dark:text-[#FB923C] shadow-2xs'
                        : 'text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
                    }`}
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>
          );
        })}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[#78716C]">
              جستجو در عنوان، چکیده و توصیف
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجو بر اساس کلیدواژه یا متن..."
                className="w-full pl-8 pr-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
              />
            </div>
          </div>

          {numberFields.map((numField) => (
            <div key={numField.id} className="space-y-1">
              <label className="block text-[11px] font-medium text-[#78716C]">
                حداکثر {numField.label}
              </label>
              <input
                type="number"
                value={numberMaxFilters[numField.name] ?? ''}
                onChange={(e) =>
                  setNumberMaxFilters((prev) => ({
                    ...prev,
                    [numField.name]: e.target.value === '' ? '' : Number(e.target.value),
                  }))
                }
                placeholder={`هر مقدار...`}
                className="w-full px-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-mono-tabular"
              />
            </div>
          ))}

          {dateFields.map((dtField) => (
            <div key={dtField.id} className="space-y-1">
              <label className="block text-[11px] font-medium text-[#78716C]">
                {dtField.label}
              </label>
              <input
                type="date"
                value={fieldFilters[dtField.name] || ''}
                onChange={(e) =>
                  setFieldFilters((prev) => ({ ...prev, [dtField.name]: e.target.value }))
                }
                className="w-full px-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-mono-tabular"
              />
            </div>
          ))}

          {customStringFields.map((strField) => (
            <div key={strField.id} className="space-y-1">
              <label className="block text-[11px] font-medium text-[#78716C]">
                {strField.label}
              </label>
              <input
                type="text"
                value={fieldFilters[strField.name] || ''}
                onChange={(e) =>
                  setFieldFilters((prev) => ({ ...prev, [strField.name]: e.target.value }))
                }
                placeholder={`فیلتر بر اساس ${strField.label}...`}
                className="w-full px-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
              />
            </div>
          ))}

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[#78716C]">
              برچسب موضوعی
            </label>
            <select
              value={selectedTag}
              onChange={(e) => setSelectedTag(e.target.value)}
              className="w-full px-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
            >
              <option value="ALL">همه برچسب‌ها ({tags.length})</option>
              {tags.map((t) => (
                <option key={t.id} value={t.name}>
                  #{t.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* TIER 3: EDITORIAL MONOGRAPH GRID */}
      <section className="space-y-6">
        <div className="flex items-center justify-between border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-3">
          <h2 className="text-xl font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            {hasActiveFilters ? 'نتایج جستجو در اسناد بایگانی' : 'رساله‌ها و تک‌نگاری‌های پژوهشی اخیر'}
          </h2>
          <span className="text-xs text-[#78716C] font-mono-tabular">
            نمایش {filteredPosts.length} سند تاریخی
          </span>
        </div>

        {filteredPosts.length === 0 ? (
          <div className="py-16 text-center rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/40 dark:bg-[#1C1917]/40 space-y-3">
            <BookOpen className="w-7 h-7 text-[#78716C] mx-auto opacity-60" />
            <div className="text-base font-serif-display font-medium">
              هیچ رساله‌ای با فیلترهای انتخابی مطابقت ندارد
            </div>
            <p className="text-xs text-[#78716C] max-w-md mx-auto">
              لطفاً برخی از فیلترهای انتخابی را پاک کنید یا عبارت کلی‌تری را جستجو فرمایید.
            </p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="px-4 py-2 rounded-md bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12]"
            >
              پاکسازی همه فیلترها
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {(hasActiveFilters ? filteredPosts : catalogPosts).map((post) => {
              const mediaGroupBlock = post.contentBlocks.find((b) => b.type === 'media-group');
              const mediaPlateCount = mediaGroupBlock?.mediaItems?.length || 0;

              return (
                <article
                  key={post.id}
                  onClick={() => onOpenPost(post.id)}
                  className="group cursor-pointer flex flex-col justify-between border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-6"
                >
                  <div className="space-y-3.5">
                    <div className="aspect-[4/3] w-full overflow-hidden rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]">
                      <ImageWithFallback
                        src={post.coverImage || ''}
                        alt={post.title}
                        className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#78716C] dark:text-[#A8A29E] font-sans-ui">
                      <span className="px-2 py-0.5 rounded bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FB923C] font-semibold">
                        {String(post.fields.type || post.tags[0] || 'تک‌نگاری')}
                      </span>
                      {post.fields.subSubtitle && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-serif-display font-semibold text-[#57534E] dark:text-[#A8A29E] truncate max-w-[180px]">
                            {String(post.fields.subSubtitle)}
                          </span>
                        </>
                      )}
                      {mediaPlateCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{mediaPlateCount} صفحه تصویری</span>
                        </>
                      )}
                    </div>

                    <h3 className="text-2xl font-serif-display font-bold text-[#0C0A09] dark:text-[#FAF8F5] group-hover:text-[#9A3412] dark:group-hover:text-[#FB923C] transition-colors leading-snug">
                      {post.title}
                    </h3>

                    {post.fields.subtitle && (
                      <p className="font-serif-display font-medium text-sm text-[#44403C] dark:text-[#D6D3D1] line-clamp-2 leading-relaxed">
                        {String(post.fields.subtitle)}
                      </p>
                    )}

                    <p className="font-serif-prose text-sm text-[#57534E] dark:text-[#A8A29E] line-clamp-3 leading-relaxed">
                      {String(post.fields.abstract || post.fields.description || '')}
                    </p>

                    {post.tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {post.tags.slice(0, 4).map((t) => (
                          <span
                            key={t}
                            className="text-[11px] font-mono-tabular text-[#78716C]"
                          >
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-4 mt-4 flex items-center justify-between text-xs text-[#78716C] font-sans-ui">
                    <span>{post.authorName}</span>
                    <span className="font-mono-tabular">
                      {formatDateShort(
                        String(post.fields.issueDate || post.publishedAt || post.updatedAt)
                      )}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

// ============================================================================
// GUEST DOCUMENT READER VIEW (/posts/[id])
// ============================================================================
interface GuestPostDetailProps {
  post: PostRecord;
  allPosts: PostRecord[];
  fieldDefinitions: FieldDefinition[];
  canEdit: boolean;
  onBack: () => void;
  onNavigatePost: (postId: string) => void;
  onEditPost: (postId: string) => void;
}

export const GuestPostDetailView: React.FC<GuestPostDetailProps> = ({
  post,
  allPosts,
  fieldDefinitions,
  canEdit,
  onBack,
  onNavigatePost,
  onEditPost,
}) => {
  const [readerDirection, setReaderDirection] = useState<TextDirection>(post.direction || 'RTL');
  const [readerJustify, setReaderJustify] = useState<boolean>(post.justifyParagraphs);
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false);
  const [scrollProgress, setScrollProgress] = useState<number>(0);
  const [vaultAssets, setVaultAssets] = useState<MediaAssetRecord[]>([]);

  useEffect(() => {
    setReaderDirection(post.direction || 'RTL');
    setReaderJustify(post.justifyParagraphs);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [post.id, post.direction, post.justifyParagraphs]);

  useEffect(() => {
    apiFetch('/api/files')
      .then((r) => (r.ok ? r.json() : { files: [] }))
      .then((d) => setVaultAssets(d.files || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onScroll = () => {
      const docHeight =
        document.documentElement.scrollHeight - document.documentElement.clientHeight;
      if (docHeight <= 0) {
        setScrollProgress(0);
      } else {
        setScrollProgress(Math.min(100, Math.max(0, (window.scrollY / docHeight) * 100)));
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const relatedPosts = allPosts
    .filter((p) => p.id !== post.id && p.status === 'RELEASED')
    .slice(0, 2);

  return (
    <div
      className="relative pb-24"
      onClick={() => {
        if (moreMenuOpen) setMoreMenuOpen(false);
      }}
    >
      {/* Thin Reading Progress Bar */}
      <div className="fixed top-0 left-0 right-0 z-40 h-0.5 bg-transparent pointer-events-none">
        <div
          style={{ width: `${scrollProgress}%` }}
          className="h-full bg-[#9A3412] transition-all duration-75"
        />
      </div>

      {/* Reader Utility Ribbon (Back + More Viewing Options Menu) */}
      <div className="border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917]/70 px-6 py-2.5">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-4 font-sans-ui">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E] dark:text-[#A8A29E] hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>بازگشت به فهرست رساله‌ها</span>
          </button>

          {/* Reader Viewing Options in More (⋯) Menu */}
          <div className="flex items-center gap-2">
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] hover:border-[#9A3412] transition-colors"
                title="تنظیمات مطالعه (جهت متن، تراز)"
              >
                <MoreHorizontal className="w-3.5 h-3.5 text-[#9A3412]" />
                <span>تنظیمات مطالعه</span>
              </button>

              {moreMenuOpen && (
                <div className="absolute left-0 top-full mt-1.5 z-50 w-56 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl p-1.5 text-xs space-y-1">
                  <div className="px-2 py-1 text-[10px] font-mono-tabular uppercase tracking-wider text-[#78716C]">
                    شخصی‌سازی شیوه نمایش
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setReaderDirection((prev) => (prev === 'RTL' ? 'LTR' : 'RTL'))
                    }
                    className="w-full px-2.5 py-2 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <Languages className="w-3.5 h-3.5 text-[#9A3412]" />
                      <span>جهت چینش متن</span>
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#9A3412] dark:text-[#FB923C]">
                      {readerDirection === 'RTL' ? 'راست‌به‌چپ (RTL)' : 'چپ‌به‌راست (LTR)'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReaderJustify((prev) => !prev)}
                    className="w-full px-2.5 py-2 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      {readerJustify ? (
                        <AlignJustify className="w-3.5 h-3.5 text-[#9A3412]" />
                      ) : (
                        <AlignLeft className="w-3.5 h-3.5 text-[#78716C]" />
                      )}
                      <span>تراز پاراگراف‌ها</span>
                    </span>
                    <span className="font-mono-tabular font-semibold">
                      {readerJustify ? 'فعال' : 'غیرفعال'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() => onEditPost(post.id)}
                className="px-3 py-1 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] transition-colors whitespace-nowrap shrink-0"
              >
                ویرایش در استودیو
              </button>
            )}
          </div>
        </div>
      </div>

      {/* EDITORIAL ARTICLE HEADER & ACCESSION METADATA */}
      <article className="max-w-3xl mx-auto px-6 pt-10 sm:pt-14">
        <header
          dir={readerDirection === 'RTL' ? 'rtl' : 'ltr'}
          className="space-y-5 pb-8 border-b border-[#E7E2D8] dark:border-[#2E2A27]"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#78716C] dark:text-[#A8A29E] font-sans-ui">
            <span className="px-2.5 py-0.5 rounded bg-[#9A3412]/15 text-[#9A3412] dark:text-[#FB923C] font-semibold">
              {String(post.fields.type || post.tags[0] || 'تک‌نگاری')}
            </span>
            {post.fields.subSubtitle && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-serif-display font-semibold text-[#57534E] dark:text-[#A8A29E]">
                  {String(post.fields.subSubtitle)}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              انتشار یافته در{' '}
              {formatDateShort(
                String(post.fields.issueDate || post.publishedAt || post.updatedAt)
              )}
            </span>
            {post.fields.readingTime && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{post.fields.readingTime} دقیقه مطالعه</span>
              </>
            )}
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-[52px] font-serif-display font-black text-[#0C0A09] dark:text-[#FAF8F5] leading-[1.18] tracking-tight">
            {post.title}
          </h1>

          {post.fields.subtitle && (
            <p className="text-xl sm:text-2xl font-serif-display font-bold text-[#292524] dark:text-[#E7E5E4] leading-relaxed">
              {String(post.fields.subtitle)}
            </p>
          )}

          {post.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 font-sans-ui">
              {post.tags.map((t) => (
                <span
                  key={t}
                  className="px-2 py-0.5 rounded bg-[#EBE6DF] dark:bg-[#262320] text-[11px] font-mono-tabular text-[#57534E] dark:text-[#A8A29E]"
                >
                  #{t}
                </span>
              ))}
            </div>
          )}

          {(post.fields.abstract || post.fields.description) && (
            <div className="p-4 rounded-lg border-r-2 border-[#9A3412] bg-[#F4EFE6]/75 dark:bg-[#1C1917] space-y-1">
              <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-[#9A3412] dark:text-[#FB923C] font-sans-ui">
                چکیده رساله
              </div>
              <p className="text-base sm:text-lg font-serif-prose text-[#292524] dark:text-[#E7E5E4] leading-relaxed">
                {String(post.fields.abstract || post.fields.description)}
              </p>
            </div>
          )}

          <dl className="pt-4 grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-[#E7E2D8] dark:border-[#2E2A27] font-sans-ui text-xs">
            <div>
              <dt className="text-[#78716C] dark:text-[#A8A29E]">پژوهشگر / نویسنده</dt>
              <dd className="font-medium text-[#1C1917] dark:text-[#F5F2EB] mt-0.5">
                {post.authorName}
              </dd>
            </div>
            {fieldDefinitions
              .filter(
                (f) =>
                  ![
                    'description',
                    'abstract',
                    'subtitle',
                    'subSubtitle',
                    'resources',
                  ].includes(f.name) &&
                  post.fields[f.name] !== undefined &&
                  post.fields[f.name] !== null &&
                  post.fields[f.name] !== ''
              )
              .map((fieldDef) => (
                <div key={fieldDef.id}>
                  <dt className="text-[#78716C] dark:text-[#A8A29E]">{fieldDef.label}</dt>
                  <dd className="font-medium font-mono-tabular text-[#1C1917] dark:text-[#F5F2EB] mt-0.5">
                    {String(post.fields[fieldDef.name])}
                  </dd>
                </div>
              ))}
          </dl>
        </header>

        {post.coverImage && (
          <figure className="my-10">
            <div className="overflow-hidden rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]">
              <ImageWithFallback
                src={post.coverImage}
                alt={post.title}
                controls={true}
                className="w-full max-h-[480px] object-cover"
              />
            </div>
          </figure>
        )}

        <div className="mt-8">
          <BlockRenderer
            blocks={post.contentBlocks}
            allPosts={allPosts}
            onNavigatePost={onNavigatePost}
            documentDirection={readerDirection}
            justifyParagraphs={readerJustify}
            enableDropCap={true}
            vaultAssets={vaultAssets}
          />
        </div>

        {/* OPTIONAL RESOURCES & ARCHIVAL REFERENCES SECTION */}
        {post.fields.resources && (
          <section
            dir={readerDirection === 'RTL' ? 'rtl' : 'ltr'}
            className="mt-14 pt-8 border-t border-[#E7E2D8] dark:border-[#2E2A27] font-sans-ui"
          >
            <h2 className="text-xs font-mono-tabular uppercase tracking-wider text-[#9A3412] dark:text-[#FB923C] mb-3">
              منابع، اسناد و مراجع کهن تاریخی
            </h2>
            <ul className="space-y-2 text-xs text-[#57534E] dark:text-[#A8A29E] bg-[#F4EFE6]/60 dark:bg-[#1C1917] p-4 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27]">
              {String(post.fields.resources)
                .split(/\n|·/)
                .map((r) => r.trim())
                .filter(Boolean)
                .map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="font-mono-tabular text-[#9A3412] dark:text-[#FB923C] shrink-0">
                      [{idx + 1}]
                    </span>
                    <span className="leading-relaxed">
                      {renderInlineObsidianContent(
                        item,
                        allPosts,
                        onNavigatePost,
                        vaultAssets
                      )}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        )}

        {/* INTERACTIVE LOCAL KNOWLEDGE GRAPH VIEW (Cytoscape.js) */}
        <section className="mt-14 pt-10 border-t border-[#E7E2D8] dark:border-[#2E2A27]">
          <KnowledgeGraphView
            posts={allPosts.filter((p) => p.status === 'RELEASED' || p.id === post.id || canEdit)}
            centerPostId={post.id}
            onNavigatePost={onNavigatePost}
            heightClass="h-[380px]"
          />
        </section>

        {relatedPosts.length > 0 && (
          <section className="mt-14 pt-10 border-t border-[#E7E2D8] dark:border-[#2E2A27] font-sans-ui">
            <h2 className="text-lg font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] mb-6">
              سایر رساله‌ها و اسناد مرتبط در بایگانی
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {relatedPosts.map((rel) => (
                <div
                  key={rel.id}
                  onClick={() => onNavigatePost(rel.id)}
                  className="group cursor-pointer p-4 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/50 dark:bg-[#1C1917] hover:border-[#9A3412] transition-colors flex flex-col justify-between"
                >
                  <div>
                    <div className="text-xs text-[#78716C] mb-1">
                      <span className="text-[#9A3412] dark:text-[#FB923C] font-medium">
                        {String(rel.fields.type || rel.tags[0] || 'تک‌نگاری')}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>{formatDateShort(rel.publishedAt || rel.updatedAt)}</span>
                    </div>
                    <h3 className="text-lg font-serif-display font-semibold group-hover:text-[#9A3412] transition-colors">
                      {rel.title}
                    </h3>
                    <p className="text-xs text-[#57534E] dark:text-[#A8A29E] line-clamp-2 mt-1">
                      {String(rel.fields.abstract || rel.fields.description || '')}
                    </p>
                  </div>
                  <div className="mt-3 text-xs font-medium text-[#9A3412] inline-flex items-center gap-1">
                    <span>مطالعه رساله</span>
                    <ArrowLeft className="w-3 h-3" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </article>
    </div>
  );
};
