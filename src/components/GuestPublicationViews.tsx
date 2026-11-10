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
} from 'lucide-react';
import type {
  FieldDefinition,
  PostRecord,
  TagRecord,
  TextDirection,
} from '../types/folio';
import { BlockRenderer } from './BlockRenderer';
import { ImageWithFallback } from './MediaGroupAndLightbox';
import { formatDateShort } from '../lib/utils';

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
  // Only show RELEASED posts to guest readers
  const releasedPosts = posts.filter((p) => p.status === 'RELEASED');

  // Dynamic Field Filters State
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('ALL');
  const [fieldFilters, setFieldFilters] = useState<Record<string, string>>({});
  const [numberMaxFilters, setNumberMaxFilters] = useState<Record<string, number | ''>>({});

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
    // 1. Free-text query across title, description, and string fields
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const inTitle = post.title.toLowerCase().includes(q);
      const inDesc = String(post.fields.description || '').toLowerCase().includes(q);
      const inAuthor = post.authorName.toLowerCase().includes(q);
      if (!inTitle && !inDesc && !inAuthor) return false;
    }

    // 2. Tag filter
    if (selectedTag !== 'ALL' && !post.tags.includes(selectedTag)) {
      return false;
    }

    // 3. Dynamic Field Filters (KEYWORD, STRING, DATE)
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

    // 4. Dynamic Numeric Field Filter (<= max)
    for (const [fieldName, maxVal] of Object.entries(numberMaxFilters)) {
      if (maxVal === '' || maxVal === undefined) continue;
      const numVal = Number(post.fields[fieldName]);
      if (Number.isNaN(numVal) || numVal > Number(maxVal)) return false;
    }

    return true;
  });

  const leadPost = !hasActiveFilters && filteredPosts.length > 0 ? filteredPosts[0] : null;
  const catalogPosts = leadPost ? filteredPosts.slice(1) : filteredPosts;

  // Extract distinct keyword options for any KEYWORD field
  const keywordFields = fieldDefinitions.filter((f) => f.type === 'KEYWORD');
  const numberFields = fieldDefinitions.filter((f) => f.type === 'NUMBER');
  const dateFields = fieldDefinitions.filter((f) => f.type === 'DATE');
  const customStringFields = fieldDefinitions.filter(
    (f) => f.type === 'STRING' && f.name !== 'description'
  );

  return (
    <div className="max-w-6xl mx-auto px-6 py-10 sm:py-14 space-y-14">
      {/* TIER 1: LEAD MONOGRAPH MARQUEE (When unfiltered) */}
      {leadPost && (
        <section className="pb-12 border-b border-[#E7E2D8] dark:border-[#2E2A27]">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            {/* Left 7 Cols: Editorial Cover Plate */}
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

            {/* Right 5 Cols: Curatorial Typography & Story Entry */}
            <div className="lg:col-span-5 flex flex-col justify-between py-2">
              <div className="space-y-4">
                {/* Zero-Pill Unboxed Metadata Line */}
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#78716C] dark:text-[#A8A29E] font-sans-ui">
                  <span className="text-[#9A3412] dark:text-[#FB923C] font-medium">
                    Lead Monograph
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{String(leadPost.fields.discipline || 'Editorial')}</span>
                  {leadPost.fields.issueNumber && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        Issue No. {leadPost.fields.issueNumber}
                      </span>
                    </>
                  )}
                  {leadPost.fields.readingTime && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {leadPost.fields.readingTime} min read
                      </span>
                    </>
                  )}
                </div>

                <h1
                  onClick={() => onOpenPost(leadPost.id)}
                  className="text-3xl sm:text-4xl lg:text-[42px] font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-[1.12] tracking-tight cursor-pointer hover:text-[#9A3412] dark:hover:text-[#FB923C] transition-colors text-balance"
                >
                  {leadPost.title}
                </h1>

                <p className="font-serif-prose text-base text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
                  {String(leadPost.fields.description || '')}
                </p>
              </div>

              <div className="pt-8 mt-8 border-t border-[#E7E2D8] dark:border-[#2E2A27] flex items-center justify-between">
                <div className="text-xs text-[#78716C] dark:text-[#A8A29E] font-sans-ui">
                  <span>By {leadPost.authorName}</span>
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
                  <span>Read Monograph</span>
                  <ArrowRight className="w-3.5 h-3.5" />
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
              Archive &amp; Dynamic Field Explorer
            </h2>
            <span className="text-xs text-[#78716C] font-mono-tabular">
              ({filteredPosts.length} of {releasedPosts.length} monographs)
            </span>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9A3412] hover:underline whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset All Filters</span>
            </button>
          )}
        </div>

        {/* Row 1: Keyword Segmented Buttons (Interactive Filter Controls) */}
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
                  All {kwField.label}s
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

        {/* Row 2: Search + Numeric Field Filters + Date Field Filters + Tag Filter */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
          {/* Search Title & Description */}
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[#78716C]">
              Search Title &amp; Description Field
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by keyword or prose..."
                className="w-full pl-8 pr-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
              />
            </div>
          </div>

          {/* Numeric Dynamic Fields (e.g. Reading Time, Issue Number) */}
          {numberFields.map((numField) => (
            <div key={numField.id} className="space-y-1">
              <label className="block text-[11px] font-medium text-[#78716C]">
                Max {numField.label}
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
                placeholder={`Any ${numField.label.toLowerCase()}...`}
                className="w-full px-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-mono-tabular"
              />
            </div>
          ))}

          {/* Date Dynamic Fields */}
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

          {/* Custom String Dynamic Fields */}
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
                placeholder={`Filter by ${strField.label.toLowerCase()}...`}
                className="w-full px-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
              />
            </div>
          ))}

          {/* Tag Filter Dropdown */}
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[#78716C]">
              Curatorial Tag
            </label>
            <select
              value={selectedTag}
              onChange={(e) => setSelectedTag(e.target.value)}
              className="w-full px-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
            >
              <option value="ALL">All Tags ({tags.length})</option>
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
            {hasActiveFilters ? 'Filtered Archive Results' : 'Recent Monographs & Field Studies'}
          </h2>
          <span className="text-xs text-[#78716C] font-mono-tabular">
            Showing {filteredPosts.length} {filteredPosts.length === 1 ? 'document' : 'documents'}
          </span>
        </div>

        {filteredPosts.length === 0 ? (
          <div className="py-16 text-center rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/40 dark:bg-[#1C1917]/40 space-y-3">
            <BookOpen className="w-7 h-7 text-[#78716C] mx-auto opacity-60" />
            <div className="text-base font-serif-display font-medium">
              No monographs match the selected field filters
            </div>
            <p className="text-xs text-[#78716C] max-w-md mx-auto">
              Try clearing one of your dynamic field constraints or searching for a broader term.
            </p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="px-4 py-2 rounded-md bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12]"
            >
              Reset All Field Filters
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
                    {/* Cover Image */}
                    <div className="aspect-[4/3] w-full overflow-hidden rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]">
                      <ImageWithFallback
                        src={post.coverImage || ''}
                        alt={post.title}
                        className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
                      />
                    </div>

                    {/* Zero-Pill Unboxed Metadata Line */}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#78716C] dark:text-[#A8A29E] font-sans-ui">
                      <span className="text-[#9A3412] dark:text-[#FB923C] font-medium">
                        {String(post.fields.discipline || 'Monograph')}
                      </span>
                      {post.fields.readingTime && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {post.fields.readingTime} min read
                          </span>
                        </>
                      )}
                      {mediaPlateCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{mediaPlateCount} plates</span>
                        </>
                      )}
                    </div>

                    {/* Title */}
                    <h3 className="text-2xl font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] group-hover:text-[#9A3412] dark:group-hover:text-[#FB923C] transition-colors leading-snug text-balance">
                      {post.title}
                    </h3>

                    {/* Default Description Field */}
                    <p className="font-serif-prose text-sm text-[#57534E] dark:text-[#A8A29E] line-clamp-3 leading-relaxed">
                      {String(post.fields.description || '')}
                    </p>
                  </div>

                  {/* Card Footer: Author + Dynamic Fields Summary */}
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
  // Reader-adjustable direction & paragraph justification overrides
  const [readerDirection, setReaderDirection] = useState<TextDirection>(post.direction || 'LTR');
  const [readerJustify, setReaderJustify] = useState<boolean>(post.justifyParagraphs);
  const [scrollProgress, setScrollProgress] = useState<number>(0);

  useEffect(() => {
    setReaderDirection(post.direction || 'LTR');
    setReaderJustify(post.justifyParagraphs);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [post.id, post.direction, post.justifyParagraphs]);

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

  // Related posts for backlinks / further reading
  const relatedPosts = allPosts
    .filter((p) => p.id !== post.id && p.status === 'RELEASED')
    .slice(0, 2);

  return (
    <div className="relative pb-24">
      {/* Thin Reading Progress Bar */}
      <div className="fixed top-0 left-0 right-0 z-40 h-0.5 bg-transparent pointer-events-none">
        <div
          style={{ width: `${scrollProgress}%` }}
          className="h-full bg-[#9A3412] transition-all duration-75"
        />
      </div>

      {/* Reader Utility Ribbon (Back + RTL/LTR + Paragraph Justify Toggle) */}
      <div className="border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917]/70 px-6 py-2.5">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-4 font-sans-ui">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E] dark:text-[#A8A29E] hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to All Monographs</span>
          </button>

          {/* Reader Typography & Viewing Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setReaderDirection((prev) => (prev === 'RTL' ? 'LTR' : 'RTL'))
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] hover:border-[#9A3412] transition-colors whitespace-nowrap shrink-0"
            >
              <Languages className="w-3.5 h-3.5 text-[#9A3412]" />
              <span>Direction: {readerDirection}</span>
            </button>

            <button
              type="button"
              onClick={() => setReaderJustify((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] hover:border-[#9A3412] transition-colors whitespace-nowrap shrink-0"
            >
              {readerJustify ? (
                <>
                  <AlignJustify className="w-3.5 h-3.5 text-[#9A3412]" />
                  <span>Justify: On</span>
                </>
              ) : (
                <>
                  <AlignLeft className="w-3.5 h-3.5 text-[#78716C]" />
                  <span>Justify: Off</span>
                </>
              )}
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={() => onEditPost(post.id)}
                className="px-3 py-1 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] transition-colors whitespace-nowrap shrink-0"
              >
                Open in Plate Editor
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
          {/* Unboxed Kicker Metadata */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#78716C] dark:text-[#A8A29E] font-sans-ui">
            <span className="text-[#9A3412] dark:text-[#FB923C] font-medium">
              {String(post.fields.discipline || 'Monograph')}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Published{' '}
              {formatDateShort(
                String(post.fields.issueDate || post.publishedAt || post.updatedAt)
              )}
            </span>
            {post.fields.readingTime && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{post.fields.readingTime} min read</span>
              </>
            )}
            {post.tags.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{post.tags.map((t) => `#${t}`).join('  ')}</span>
              </>
            )}
          </div>

          {/* Display Serif Title */}
          <h1 className="text-3xl sm:text-5xl font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-[1.12] tracking-tight text-balance">
            {post.title}
          </h1>

          {/* Subtitle / Default Description Field */}
          {post.fields.description && (
            <p className="text-lg sm:text-xl font-serif-prose text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
              {String(post.fields.description)}
            </p>
          )}

          {/* Dynamic Fields Accession Strip */}
          <dl className="pt-4 grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-[#E7E2D8] dark:border-[#2E2A27] font-sans-ui text-xs">
            <div>
              <dt className="text-[#78716C] dark:text-[#A8A29E]">Author</dt>
              <dd className="font-medium text-[#1C1917] dark:text-[#F5F2EB] mt-0.5">
                {post.authorName}
              </dd>
            </div>
            {fieldDefinitions
              .filter((f) => f.name !== 'description' && post.fields[f.name] !== undefined && post.fields[f.name] !== null && post.fields[f.name] !== '')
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

        {/* Cover Plate */}
        {post.coverImage && (
          <figure className="my-10">
            <div className="overflow-hidden rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]">
              <ImageWithFallback
                src={post.coverImage}
                alt={post.title}
                className="w-full max-h-[480px] object-cover"
              />
            </div>
          </figure>
        )}

        {/* Main Long-Form Editorial Body */}
        <div className="mt-8">
          <BlockRenderer
            blocks={post.contentBlocks}
            allPosts={allPosts}
            onNavigatePost={onNavigatePost}
            documentDirection={readerDirection}
            justifyParagraphs={readerJustify}
            enableDropCap={true}
          />
        </div>

        {/* Further Reading / Linked Monographs */}
        {relatedPosts.length > 0 && (
          <section className="mt-16 pt-10 border-t border-[#E7E2D8] dark:border-[#2E2A27] font-sans-ui">
            <h2 className="text-lg font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] mb-6">
              Continue Reading in the Archive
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
                      <span>{String(rel.fields.discipline || 'Monograph')}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{formatDateShort(rel.publishedAt || rel.updatedAt)}</span>
                    </div>
                    <h3 className="text-lg font-serif-display font-semibold group-hover:text-[#9A3412] transition-colors">
                      {rel.title}
                    </h3>
                    <p className="text-xs text-[#57534E] dark:text-[#A8A29E] line-clamp-2 mt-1">
                      {String(rel.fields.description || '')}
                    </p>
                  </div>
                  <div className="mt-3 text-xs font-medium text-[#9A3412] inline-flex items-center gap-1">
                    <span>Open Monograph</span>
                    <ArrowRight className="w-3 h-3" />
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
