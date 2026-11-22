import React, { useState, useEffect, useMemo } from 'react';
import {
  Hash,
  Search,
  ArrowRight,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  AlignJustify,
  AlignLeft,
  Languages,
  MoreHorizontal,
  SlidersHorizontal,
  Edit3,
  Check,
  Sparkles,
} from 'lucide-react';
import type {
  PostRecord,
  TagRecord,
  TextDirection,
} from '../types/folio';
import { apiFetch, formatDateShort } from '../lib/utils';
import { t, toPersianDigits } from '../lib/i18n';
import { LoadMoreButton, useLoadMore } from './Pagination';

export interface SynthesizedParagraphItem {
  id: string;
  post: PostRecord;
  blockId: string;
  blockType: 'paragraph' | 'blockquote' | 'callout' | 'list';
  calloutTitle?: string;
  text: string;
  direction: TextDirection;
  mentionCount: number;
  publishedTimestamp: number;
  orderIndex: number;
}

function normalizeForTagMatch(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countTagMentionsInText(
  rawText: string,
  tagName: string,
  tagSlug?: string
): number {
  if (!rawText || !tagName) return 0;
  const normText = normalizeForTagMatch(rawText);
  const normTag = normalizeForTagMatch(tagName.replace(/^#/, ''));
  const normSlug = tagSlug
    ? normalizeForTagMatch(tagSlug.replace(/^#/, ''))
    : normTag.replace(/\s+/g, '-');

  let count = 0;
  if (normTag) {
    let idx = normText.indexOf(normTag);
    while (idx !== -1) {
      count += 1;
      idx = normText.indexOf(normTag, idx + normTag.length);
    }
  }

  if (normSlug && normSlug !== normTag) {
    const hashSlug = `#${normSlug}`;
    let idx = normText.indexOf(hashSlug);
    while (idx !== -1) {
      count += 1;
      idx = normText.indexOf(hashSlug, idx + hashSlug.length);
    }
  }

  return count;
}

export function extractSynthesizedTagParagraphs(
  posts: PostRecord[],
  tagName: string,
  tagSlug?: string
): SynthesizedParagraphItem[] {
  const results: SynthesizedParagraphItem[] = [];
  let runningOrder = 0;

  for (const post of posts) {
    if (post.status !== 'RELEASED') continue;
    const pubDateStr = String(
      post.fields.issueDate || post.publishedAt || post.updatedAt || post.createdAt
    );
    const publishedTimestamp = Number.isNaN(Date.parse(pubDateStr))
      ? 0
      : Date.parse(pubDateStr);

    for (const blk of post.contentBlocks || []) {
      if (
        blk.type === 'paragraph' ||
        blk.type === 'blockquote' ||
        blk.type === 'callout'
      ) {
        const cleanedText = (blk.content || '').trim();
        if (!cleanedText) continue;
        const mentions = countTagMentionsInText(cleanedText, tagName, tagSlug);
        if (mentions > 0) {
          results.push({
            id: `${post.id}__${blk.id}`,
            post,
            blockId: blk.id,
            blockType: blk.type,
            calloutTitle: blk.calloutTitle,
            text: cleanedText,
            direction: blk.direction || post.direction || 'RTL',
            mentionCount: mentions,
            publishedTimestamp,
            orderIndex: runningOrder++,
          });
        }
      } else if (
        (blk.type === 'ul' || blk.type === 'ol') &&
        blk.listItems &&
        blk.listItems.length > 0
      ) {
        for (let i = 0; i < blk.listItems.length; i++) {
          const itemText = (blk.listItems[i].text || '').trim();
          if (!itemText) continue;
          const mentions = countTagMentionsInText(itemText, tagName, tagSlug);
          if (mentions > 0) {
            results.push({
              id: `${post.id}__${blk.id}__li-${i}`,
              post,
              blockId: blk.id,
              blockType: 'list',
              text: itemText,
              direction: blk.direction || post.direction || 'RTL',
              mentionCount: mentions,
              publishedTimestamp,
              orderIndex: runningOrder++,
            });
          }
        }
      }
    }
  }

  return results;
}

function renderHighlightedTagProse(
  rawText: string,
  tagName: string,
  tagSlug?: string
): React.ReactNode {
  if (!rawText) return null;

  const displayProse = toPersianDigits(
    rawText.replace(
      /\[\[([^\]|#\^]+)(?:[#\^][^\]|]*)?(?:\|([^\]]+))?\]\]/g,
      (_, target, alias) => (alias ? alias.trim() : target.trim())
    )
  );

  const cleanTag = tagName.replace(/^#/, '').trim();
  if (!cleanTag) return displayProse;

  const escapedWords = cleanTag
    .split(/[\s\u200C]+/)
    .filter(Boolean)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  if (escapedWords.length === 0) return displayProse;

  const flexiblePhrasePattern = escapedWords.join('[\\s\\u200C\\-]+');
  const slugPattern = tagSlug
    ? `|#${tagSlug.replace(/^#/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
    : '';
  const regex = new RegExp(`(#?${flexiblePhrasePattern}${slugPattern})`, 'gi');

  const parts = displayProse.split(regex);
  return parts.map((part, idx) => {
    if (regex.test(part)) {
      regex.lastIndex = 0;
      return (
        <mark
          key={idx}
          className="bg-[#1E40AF]/12 dark:bg-[#38BDF8]/20 text-[#1E40AF] dark:text-[#38BDF8] px-1.5 py-0.5 rounded font-semibold"
        >
          {part}
        </mark>
      );
    }
    regex.lastIndex = 0;
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

// ============================================================================
// 1. TAGS DIRECTORY PAGE (/tags) — Editorial Glossary Cards
// ============================================================================
interface TagsDirectoryViewProps {
  posts: PostRecord[];
  tags: TagRecord[];
  onOpenTag: (tagName: string) => void;
  onBackToPosts: () => void;
}

export const TagsDirectoryView: React.FC<TagsDirectoryViewProps> = ({
  posts,
  tags,
  onOpenTag,
  onBackToPosts,
}) => {
  const [filterQuery, setFilterQuery] = useState('');
  const [sortBy, setSortBy] = useState<'PASSAGES' | 'POSTS' | 'ALPHA'>('PASSAGES');

  const releasedPosts = useMemo(
    () => posts.filter((p) => p.status === 'RELEASED'),
    [posts]
  );

  const enrichedTagEntries = useMemo(() => {
    const tagMap = new Map<
      string,
      {
        id: string;
        name: string;
        slug: string;
        color: string;
        description: string;
      }
    >();

    for (const tg of tags) {
      tagMap.set(tg.name, {
        id: tg.id,
        name: tg.name,
        slug: tg.slug,
        color: '#1E40AF',
        description: tg.description || '',
      });
    }

    for (const p of releasedPosts) {
      for (const pTag of p.tags) {
        if (!tagMap.has(pTag)) {
          tagMap.set(pTag, {
            id: `tag-${pTag}`,
            name: pTag,
            slug: pTag.replace(/\s+/g, '-'),
            color: '#1E40AF',
            description: '',
          });
        }
      }
    }

    return Array.from(tagMap.values()).map((tagInfo) => {
      const paragraphs = extractSynthesizedTagParagraphs(
        releasedPosts,
        tagInfo.name,
        tagInfo.slug
      );
      const sourcePostIds = new Set<string>(paragraphs.map((item) => item.post.id));
      for (const p of releasedPosts) {
        if (p.tags.includes(tagInfo.name)) {
          sourcePostIds.add(p.id);
        }
      }

      const relatedCounts = new Map<string, number>();
      for (const p of releasedPosts) {
        if (sourcePostIds.has(p.id)) {
          for (const otherTag of p.tags) {
            if (otherTag !== tagInfo.name) {
              relatedCounts.set(otherTag, (relatedCounts.get(otherTag) || 0) + 1);
            }
          }
        }
      }

      const relatedTags = Array.from(relatedCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name]) => name);

      return {
        ...tagInfo,
        passageCount: paragraphs.length,
        sourcePostCount: sourcePostIds.size,
        relatedTags,
      };
    });
  }, [tags, releasedPosts]);

  const filteredAndSortedTags = useMemo(() => {
    const q = filterQuery.trim().toLowerCase().replace(/^#/, '');
    const filtered = enrichedTagEntries.filter((item) => {
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.relatedTags.some((rt) => rt.toLowerCase().includes(q))
      );
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'PASSAGES') {
        if (b.passageCount !== a.passageCount) return b.passageCount - a.passageCount;
        return b.sourcePostCount - a.sourcePostCount;
      }
      if (sortBy === 'POSTS') {
        if (b.sourcePostCount !== a.sourcePostCount)
          return b.sourcePostCount - a.sourcePostCount;
        return b.passageCount - a.passageCount;
      }
      return a.name.localeCompare(b.name, 'fa');
    });
  }, [enrichedTagEntries, filterQuery, sortBy]);

  const tagsPagination = useLoadMore(filteredAndSortedTags, 24, {
    getItemKey: (tag) => tag.id,
  });

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 sm:py-10 space-y-8 font-sans-ui" dir="rtl">
      {/* Header Banner */}
      <section className="rounded-xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9] dark:bg-[#111A2E] p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E40AF] dark:text-[#38BDF8]">
              <Hash className="w-3.5 h-3.5" />
              <span>{t('tags.index.eyebrow')}</span>
            </div>
            <h1 className="text-2xl sm:text-4xl font-serif-display font-black text-[#0F172A] dark:text-[#F8FAFC] leading-tight">
              {t('tags.index.title')}
            </h1>
            <p className="font-serif-prose text-sm sm:text-base text-[#334155] dark:text-[#CBD5E1] leading-relaxed">
              {t('tags.index.subtitle')}
            </p>
          </div>

          <button
            type="button"
            onClick={onBackToPosts}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#1E40AF] dark:hover:border-[#38BDF8] transition-colors whitespace-nowrap shrink-0 self-start"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>{t('reader.back_to_posts')}</span>
          </button>
        </div>

        {/* Search & Sort Controls */}
        <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#1E293B] flex flex-wrap items-center justify-between gap-4">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder={t('tags.index.search_placeholder')}
              className="w-full pr-10 pl-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-xs focus:outline-none focus:border-[#1E40AF] dark:focus:border-[#38BDF8]"
            />
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#64748B] dark:text-[#94A3B8]">{t('tags.index.sort_label')}</span>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70 dark:bg-[#1E293B]">
              {(
                [
                  { id: 'PASSAGES', label: t('tags.index.sort_passages') },
                  { id: 'POSTS', label: t('tags.index.sort_posts') },
                  { id: 'ALPHA', label: t('tags.index.sort_alpha') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortBy(opt.id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    sortBy === opt.id
                      ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs'
                      : 'text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Editorial Glossary Cards Grid or Empty State */}
      {enrichedTagEntries.length === 0 ? (
        <div className="py-16 px-6 text-center rounded-2xl border border-dashed border-[#CBD5E1] dark:border-[#1E293B] bg-[#F1F5F9]/50 dark:bg-[#111A2E]/50 space-y-4 font-sans-ui max-w-xl mx-auto my-6">
          <div className="w-14 h-14 rounded-2xl bg-[#1E40AF]/10 dark:bg-[#38BDF8]/10 text-[#1E40AF] dark:text-[#38BDF8] flex items-center justify-center mx-auto shadow-xs">
            <Hash className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-lg font-serif-display font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {t('tags.empty_fresh.title')}
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed max-w-md mx-auto">
              {t('tags.empty_fresh.desc')}
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onBackToPosts}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1E40AF] text-white text-xs font-semibold hover:bg-[#1E3A8A] transition-colors shadow-xs"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>{t('reader.back_to_posts')}</span>
            </button>
          </div>
        </div>
      ) : filteredAndSortedTags.length === 0 ? (
        <div className="py-16 px-6 text-center rounded-xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/40 dark:bg-[#111A2E]/40 space-y-3 font-sans-ui max-w-lg mx-auto my-6">
          <Search className="w-7 h-7 text-[#64748B] mx-auto opacity-60" />
          <h3 className="text-base font-serif-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            {t('tags.empty_search.title')}
          </h3>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
            {t('tags.empty_search.desc')}
          </p>
          <button
            type="button"
            onClick={() => setFilterQuery('')}
            className="px-4 py-2 rounded-md bg-[#1E40AF] text-white text-xs font-medium hover:bg-[#1E3A8A]"
          >
            {t('tags.empty_search.clear')}
          </button>
        </div>
      ) : (
        <>
          <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {tagsPagination.visibleItems.map((tag) => (
              <article
                key={tag.id}
                onClick={() => onOpenTag(tag.name)}
                className="group cursor-pointer rounded-xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#111A2E] hover:border-[#1E40AF] dark:hover:border-[#38BDF8] p-6 transition-all flex flex-col justify-between gap-5 shadow-2xs"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#64748B] dark:text-[#94A3B8] ">
                    <span>
                      {t('tags.index.card_stats', {
                        passages: tag.passageCount,
                        posts: tag.sourcePostCount,
                      })}
                    </span>
                    <ArrowUpRight className="w-4 h-4 text-[#64748B] group-hover:text-[#1E40AF] dark:group-hover:text-[#38BDF8] transition-colors" />
                  </div>

                  <h2 className="text-xl sm:text-2xl font-serif-display font-bold text-[#0F172A] dark:text-[#F8FAFC] group-hover:text-[#1E40AF] dark:group-hover:text-[#38BDF8] transition-colors">
                    #{tag.name}
                  </h2>

                  <p className="font-serif-prose text-sm text-[#334155] dark:text-[#CBD5E1] leading-relaxed line-clamp-3">
                    {toPersianDigits(
                      tag.description || t('tags.index.default_desc', { tag: tag.name })
                    )}
                  </p>
                </div>

                <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#1E293B] space-y-3">
                  {tag.relatedTags.length > 0 && (
                    <div
                      className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span>{t('tags.index.co_occurring')}</span>
                      {tag.relatedTags.map((rt) => (
                        <button
                          key={rt}
                          type="button"
                          onClick={() => onOpenTag(rt)}
                          className=" text-[#475569] dark:text-[#94A3B8] hover:text-[#1E40AF] dark:hover:text-[#38BDF8] hover:underline"
                        >
                          #{rt}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs font-semibold text-[#1E40AF] dark:text-[#38BDF8]">
                    <span>{t('tags.index.view_topic')}</span>
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </div>
                </div>
              </article>
            ))}
          </section>
          <LoadMoreButton
            hasMore={tagsPagination.hasMore}
            remaining={tagsPagination.remaining}
            onClick={tagsPagination.loadMore}
          />
        </>
      )}
    </div>
  );
};

// ============================================================================
// 2. AUTOMATED SYNTHESIZED TAG MONOGRAPH PAGE (/tags/:tag)
// ============================================================================
interface TagSynthesizedArticleViewProps {
  tagNameOrSlug: string;
  posts: PostRecord[];
  tags: TagRecord[];
  isAdmin: boolean;
  onOpenPost: (postId: string) => void;
  onOpenTag: (tagName: string) => void;
  onBackToTags: () => void;
  onBackToPosts: () => void;
  onTagUpdated: () => void;
}

export const TagSynthesizedArticleView: React.FC<TagSynthesizedArticleViewProps> = ({
  tagNameOrSlug,
  posts,
  tags,
  isAdmin,
  onOpenPost,
  onOpenTag,
  onBackToTags,
  onBackToPosts,
  onTagUpdated,
}) => {
  const decodedParam = decodeURIComponent(tagNameOrSlug).replace(/^#/, '').trim();

  const matchedTagRecord = useMemo(() => {
    const cleanLower = decodedParam.toLowerCase();
    return (
      tags.find(
        (tg) =>
          tg.name.toLowerCase() === cleanLower ||
          tg.slug.toLowerCase() === cleanLower ||
          tg.name.replace(/\s+/g, '-').toLowerCase() === cleanLower
      ) || null
    );
  }, [tags, decodedParam]);

  const activeTagName = matchedTagRecord ? matchedTagRecord.name : decodedParam;
  const activeTagSlug = matchedTagRecord
    ? matchedTagRecord.slug
    : decodedParam.replace(/\s+/g, '-');

  const [readerDirection, setReaderDirection] = useState<TextDirection>('RTL');
  const [readerJustify, setReaderJustify] = useState<boolean>(true);
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false);
  const [sortMode, setSortMode] = useState<'NEWEST' | 'OLDEST' | 'BY_POST' | 'DENSITY'>(
    'NEWEST'
  );
  const [scrollProgress, setScrollProgress] = useState<number>(0);

  const [isEditingDescription, setIsEditingDescription] = useState<boolean>(false);
  const [descriptionDraft, setDescriptionDraft] = useState<string>(
    matchedTagRecord?.description || ''
  );
  const [savingDescription, setSavingDescription] = useState<boolean>(false);

  useEffect(() => {
    setDescriptionDraft(matchedTagRecord?.description || '');
    setIsEditingDescription(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [activeTagName, matchedTagRecord?.description]);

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

  const releasedPosts = useMemo(
    () => posts.filter((p) => p.status === 'RELEASED'),
    [posts]
  );

  const rawSynthesizedParagraphs = useMemo(
    () =>
      extractSynthesizedTagParagraphs(releasedPosts, activeTagName, activeTagSlug),
    [releasedPosts, activeTagName, activeTagSlug]
  );

  const sortedParagraphs = useMemo(() => {
    const copy = [...rawSynthesizedParagraphs];
    if (sortMode === 'NEWEST') {
      return copy.sort((a, b) => {
        if (b.publishedTimestamp !== a.publishedTimestamp) {
          return b.publishedTimestamp - a.publishedTimestamp;
        }
        return a.orderIndex - b.orderIndex;
      });
    }
    if (sortMode === 'OLDEST') {
      return copy.sort((a, b) => {
        if (a.publishedTimestamp !== b.publishedTimestamp) {
          return a.publishedTimestamp - b.publishedTimestamp;
        }
        return a.orderIndex - b.orderIndex;
      });
    }
    if (sortMode === 'DENSITY') {
      return copy.sort((a, b) => {
        if (b.mentionCount !== a.mentionCount) {
          return b.mentionCount - a.mentionCount;
        }
        return b.publishedTimestamp - a.publishedTimestamp;
      });
    }
    return copy.sort((a, b) => {
      const titleCmp = a.post.title.localeCompare(b.post.title, 'fa');
      if (titleCmp !== 0) return titleCmp;
      return a.orderIndex - b.orderIndex;
    });
  }, [rawSynthesizedParagraphs, sortMode]);

  const distinctSourcePosts = useMemo(() => {
    const map = new Map<string, PostRecord>();
    for (const item of sortedParagraphs) {
      map.set(item.post.id, item.post);
    }
    return Array.from(map.values());
  }, [sortedParagraphs]);

  // Progressive reveal for the synthesized prose body (20 passages per batch).
  const paragraphsPagination = useLoadMore(sortedParagraphs, 20, {
    getItemKey: (item) => item.id,
  });

  // Progressive reveal for the source monograph footer (24 per batch).
  const sourcePostsPagination = useLoadMore(distinctSourcePosts, 24, {
    getItemKey: (post) => post.id,
  });

  const relatedTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of distinctSourcePosts) {
      for (const tg of p.tags) {
        if (tg.toLowerCase() !== activeTagName.toLowerCase()) {
          counts.set(tg, (counts.get(tg) || 0) + 2);
        }
      }
    }
    for (const tg of tags) {
      if (tg.name.toLowerCase() !== activeTagName.toLowerCase() && !counts.has(tg.name)) {
        counts.set(tg.name, 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);
  }, [distinctSourcePosts, tags, activeTagName]);

  const handleSaveTagDescription = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDescription(true);
    try {
      if (matchedTagRecord) {
        await apiFetch(`/api/admin/tags/${matchedTagRecord.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: matchedTagRecord.name,
            description: descriptionDraft.trim(),
          }),
        });
      } else {
        await apiFetch('/api/admin/tags', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: activeTagName,
            description: descriptionDraft.trim(),
          }),
        });
      }
      setIsEditingDescription(false);
      onTagUpdated();
    } finally {
      setSavingDescription(false);
    }
  };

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
          className="h-full bg-[#1E40AF] dark:bg-[#38BDF8] transition-all duration-75"
        />
      </div>

      {/* Reader Utility Ribbon */}
      <div className="border-b border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/70 dark:bg-[#111A2E]/70 px-6 py-2.5">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-4 font-sans-ui">
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={onBackToTags}
              className="inline-flex items-center gap-1.5 font-medium text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>{t('tags.detail.back_tags')}</span>
            </button>
            <span aria-hidden="true" className="text-[#64748B]">
              •
            </span>
            <button
              type="button"
              onClick={onBackToPosts}
              className="font-medium text-[#64748B] hover:text-[#0F172A] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              {t('tags.detail.back_posts')}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setIsEditingDescription((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-xs font-medium text-[#1E40AF] dark:text-[#38BDF8] hover:border-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{t('tags.detail.edit_overview')}</span>
              </button>
            )}

            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#1E40AF] transition-colors"
              >
                <MoreHorizontal className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8]" />
                <span>{t('tags.detail.reading_options')}</span>
              </button>

              {moreMenuOpen && (
                <div className="absolute left-0 top-full mt-1.5 z-50 w-56 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#111A2E] shadow-2xl p-1.5 text-xs space-y-1">
                  <button
                    type="button"
                    onClick={() =>
                      setReaderDirection((prev) => (prev === 'RTL' ? 'LTR' : 'RTL'))
                    }
                    className="w-full px-2.5 py-2 rounded hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <Languages className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8]" />
                      <span>{t('tags.detail.text_direction')}</span>
                    </span>
                    <span className=" font-semibold text-[#1E40AF] dark:text-[#38BDF8]">
                      {readerDirection === 'RTL'
                        ? t('reader.direction_rtl')
                        : t('reader.direction_ltr')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReaderJustify((prev) => !prev)}
                    className="w-full px-2.5 py-2 rounded hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      {readerJustify ? (
                        <AlignJustify className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8]" />
                      ) : (
                        <AlignLeft className="w-3.5 h-3.5 text-[#64748B]" />
                      )}
                      <span>{t('reader.justify_on')}</span>
                    </span>
                    <span className=" font-semibold">
                      {readerJustify ? t('common.active') : t('common.inactive')}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* MAIN SYNTHESIZED TAG MONOGRAPH CANVAS */}
      <article
        dir={readerDirection === 'RTL' ? 'rtl' : 'ltr'}
        className="max-w-3xl mx-auto px-6 pt-10 sm:pt-12 space-y-8"
      >
        <header className="space-y-5 pb-7 border-b border-[#E2E8F0] dark:border-[#1E293B]">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8] font-sans-ui">
            <span className="text-[#1E40AF] dark:text-[#38BDF8] font-semibold inline-flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t('tags.detail.overview_badge')}</span>
            </span>
            <span aria-hidden="true">•</span>
            <span className="">
              {t('tags.detail.passages_count', { count: sortedParagraphs.length })}
            </span>
            <span aria-hidden="true">•</span>
            <span className="">
              {t('tags.detail.sources_count', { count: distinctSourcePosts.length })}
            </span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-serif-display font-black text-[#0F172A] dark:text-[#F8FAFC] leading-[1.15] tracking-tight">
            #{activeTagName}
          </h1>

          {/* Related Tags Rail */}
          {relatedTags.length > 0 && (
            <div className="pt-1 flex flex-wrap items-center gap-2 font-sans-ui text-xs">
              <span className="text-[#64748B] shrink-0">{t('tags.detail.related_tags')}</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {relatedTags.map((relTag) => (
                  <button
                    key={relTag}
                    type="button"
                    onClick={() => onOpenTag(relTag)}
                    className="px-2.5 py-1 rounded-md border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9] dark:bg-[#111A2E] text-[#475569] dark:text-[#94A3B8] hover:border-[#1E40AF] hover:text-[#1E40AF] dark:hover:text-[#38BDF8] transition-colors  whitespace-nowrap shrink-0"
                  >
                    #{relTag}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Admin-Stored Tag Description Intro */}
          {isEditingDescription ? (
            <form
              onSubmit={handleSaveTagDescription}
              className="p-4 rounded-lg border border-[#1E40AF] bg-[#F1F5F9] dark:bg-[#111A2E] space-y-3 font-sans-ui"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#1E40AF] dark:text-[#38BDF8]">
                  {t('tags.detail.edit_overview')} (#{activeTagName})
                </span>
              </div>
              <textarea
                rows={3}
                value={descriptionDraft}
                onChange={(e) => setDescriptionDraft(e.target.value)}
                placeholder={t('tags.detail.overview_placeholder')}
                className="w-full p-3 rounded border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-sm font-serif-prose leading-relaxed focus:outline-none focus:border-[#1E40AF]"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingDescription(false)}
                  className="px-3 py-1.5 rounded text-xs text-[#64748B] hover:text-[#0F172A]"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingDescription}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-[#1E40AF] text-white text-xs font-medium hover:bg-[#1E3A8A] disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    {savingDescription ? t('common.saving') : t('tags.detail.save_overview')}
                  </span>
                </button>
              </div>
            </form>
          ) : (
            (matchedTagRecord?.description || descriptionDraft) && (
              <div className="p-5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/85 dark:bg-[#111A2E] space-y-1.5">
                <div className="text-[11px]  text-[#1E40AF] dark:text-[#38BDF8] font-sans-ui font-semibold">
                  {t('tags.detail.overview_heading')}
                </div>
                <p className="text-base sm:text-lg font-serif-prose text-[#1E293B] dark:text-[#E2E8F0] leading-relaxed">
                  {toPersianDigits(matchedTagRecord?.description || descriptionDraft)}
                </p>
              </div>
            )
          )}

          {/* Paragraph Ordering / Sort Bar */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 font-sans-ui text-xs">
            <div className="flex items-center gap-2 text-[#475569] dark:text-[#94A3B8]">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#1E40AF] dark:text-[#38BDF8]" />
              <span>{t('tags.detail.sort_passages_label')}</span>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#E2E8F0]/70 dark:bg-[#1E293B]">
              {(
                [
                  { id: 'NEWEST', label: t('tags.detail.sort_newest') },
                  { id: 'OLDEST', label: t('tags.detail.sort_oldest') },
                  { id: 'BY_POST', label: t('tags.detail.sort_by_post') },
                  { id: 'DENSITY', label: t('tags.detail.sort_density') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortMode(opt.id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    sortMode === opt.id
                      ? 'bg-[#F8FAFC] dark:bg-[#0B111E] text-[#1E40AF] dark:text-[#38BDF8] shadow-2xs font-semibold'
                      : 'text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </header>

        {/* Synthesized Prose Body */}
        {sortedParagraphs.length === 0 ? (
          <div className="py-16 px-6 text-center rounded-xl border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/40 dark:bg-[#111A2E]/40 space-y-3 font-sans-ui">
            <BookOpen className="w-7 h-7 text-[#64748B] mx-auto opacity-60" />
            <div className="text-base font-serif-display font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {t('tags.detail.no_articles')}
            </div>
          </div>
        ) : (
          <section className="space-y-7">
            {paragraphsPagination.visibleItems.map((item, index) => {
              const prevItem = index > 0 ? sortedParagraphs[index - 1] : null;
              const showPostSubheader =
                sortMode === 'BY_POST' &&
                (!prevItem || prevItem.post.id !== item.post.id);

              return (
                <React.Fragment key={item.id}>
                  {showPostSubheader && (
                    <div className="pt-4 pb-1 border-b border-[#E2E8F0] dark:border-[#1E293B] flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => onOpenPost(item.post.id)}
                        className="text-base font-serif-display font-bold text-[#1E40AF] dark:text-[#38BDF8] hover:underline text-right"
                      >
                        {item.post.title}
                      </button>
                      <span className="text-xs  text-[#64748B] font-sans-ui">
                        {formatDateShort(
                          String(
                            item.post.fields.issueDate ||
                              item.post.publishedAt ||
                              item.post.updatedAt
                          )
                        )}
                      </span>
                    </div>
                  )}

                  <div
                    role="link"
                    tabIndex={0}
                    onClick={() => onOpenPost(item.post.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenPost(item.post.id);
                      }
                    }}
                    className={`group cursor-pointer rounded-lg -mx-3 px-3 py-2.5 transition-colors hover:bg-[#F1F5F9]/80 dark:hover:bg-[#111A2E]/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E40AF] ${
                      readerJustify ? 'text-justify' : ''
                    }`}
                  >
                    <p
                      className={`font-serif-prose text-base sm:text-[18px] text-[#0F172A] dark:text-[#E2E8F0] leading-[1.98] ${
                        index === 0
                          ? 'first-letter:text-3xl first-letter:font-serif-display first-letter:font-bold first-letter:text-[#1E40AF] dark:first-letter:text-[#38BDF8]'
                          : ''
                      }`}
                    >
                      {item.blockType === 'callout' && item.calloutTitle && (
                        <strong className="font-serif-display text-[#1E40AF] dark:text-[#38BDF8] ml-1.5">
                          [{toPersianDigits(item.calloutTitle)}]:
                        </strong>
                      )}
                      {renderHighlightedTagProse(
                        item.text,
                        activeTagName,
                        activeTagSlug
                      )}

                      <span className="inline-flex items-center gap-1 mr-2.5 text-xs font-sans-ui text-[#64748B] dark:text-[#94A3B8] group-hover:text-[#1E40AF] dark:group-hover:text-[#38BDF8] transition-colors align-baseline whitespace-nowrap">
                        <span aria-hidden="true">—</span>
                        <span className="underline decoration-[#CBD5E1] dark:decoration-[#1E293B] group-hover:decoration-[#1E40AF] underline-offset-4">
                          {toPersianDigits(item.post.title)}
                        </span>
                        <ArrowUpRight className="w-3 h-3 inline shrink-0 opacity-75 group-hover:opacity-100" />
                      </span>
                    </p>
                  </div>
                </React.Fragment>
              );
            })}
          </section>
        )}
        <LoadMoreButton
          hasMore={paragraphsPagination.hasMore}
          remaining={paragraphsPagination.remaining}
          onClick={paragraphsPagination.loadMore}
        />

        {/* Source Monographs Footer Summary */}
        {distinctSourcePosts.length > 0 && (
          <footer className="mt-14 pt-8 border-t border-[#E2E8F0] dark:border-[#1E293B] font-sans-ui space-y-4">
            <div className="text-xs  text-[#64748B] dark:text-[#94A3B8]">
              {t('tags.detail.related_articles', {
                tag: activeTagName,
                count: distinctSourcePosts.length,
              })}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {sourcePostsPagination.visibleItems.map((srcPost) => (
                <button
                  key={srcPost.id}
                  type="button"
                  onClick={() => onOpenPost(srcPost.id)}
                  className="group text-right p-3.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E] hover:border-[#1E40AF] dark:hover:border-[#38BDF8] transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#1E40AF] dark:text-[#38BDF8] font-semibold">
                      {toPersianDigits(
                        String(srcPost.fields.type || srcPost.tags[0] || t('app.new_post.default_type'))
                      )}
                    </div>
                    <div className="text-sm font-serif-display font-bold text-[#0F172A] dark:text-[#F1F5F9] group-hover:text-[#1E40AF] dark:group-hover:text-[#38BDF8] truncate mt-0.5">
                      {toPersianDigits(srcPost.title)}
                    </div>
                    <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                      {toPersianDigits(srcPost.authorName)} •{' '}
                      {formatDateShort(
                        String(
                          srcPost.fields.issueDate ||
                            srcPost.publishedAt ||
                            srcPost.updatedAt
                        )
                      )}
                    </div>
                  </div>
                  <ArrowLeft className="w-4 h-4 text-[#64748B] group-hover:text-[#1E40AF] shrink-0" />
                </button>
              ))}
            </div>
            <LoadMoreButton
              hasMore={sourcePostsPagination.hasMore}
              remaining={sourcePostsPagination.remaining}
              onClick={sourcePostsPagination.loadMore}
            />
          </footer>
        )}
      </article>
    </div>
  );
};
