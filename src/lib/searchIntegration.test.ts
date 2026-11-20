import { describe, it, expect, beforeEach } from 'vitest';
import { handleOfflineApiRequest, saveLocalOfflineVault, type FolioOfflineVaultSnapshot } from './offlineEngine';
import type { PostRecord } from '../types/folio';

const VISITOR_HASH = 'test_visitor_hash';
const NOW = new Date().toISOString();

const samplePosts: PostRecord[] = [
  {
    id: 'post-1',
    slug: 'architecture-silence',
    title: 'معماری سکوت در کویر',
    coverImage: null,
    status: 'RELEASED',
    direction: 'RTL',
    justifyParagraphs: false,
    contentBlocks: [
      {
        id: 'b1',
        type: 'paragraph',
        content: 'کویر با آرامش و سکوت خود الهام‌بخش معماران کویری ایران بوده است.',
      },
    ],
    rawMarkdown: 'کویر با آرامش و سکوت خود الهام‌بخش معماران کویری ایران بوده است.',
    authorId: 'usr-local-vault',
    authorName: 'نگارنده محلی',
    authorUsername: 'local_writer',
    fields: {
      type: 'رساله پژوهشی',
      subtitle: 'هندسه نور و سایه',
      abstract: 'پژوهشی در معماری خاک و خشت کویر',
    },
    tags: ['معماری', 'کویر'],
    lock: null,
    createdAt: NOW,
    updatedAt: NOW,
    publishedAt: NOW,
  },
  {
    id: 'post-2',
    slug: 'pottery-clay',
    title: 'کیمیای سفال نیشابور',
    coverImage: null,
    status: 'RELEASED',
    direction: 'RTL',
    justifyParagraphs: false,
    contentBlocks: [
      {
        id: 'b2',
        type: 'paragraph',
        content: 'سفالگری و لعاب زرین‌فام یکی از برجسته‌ترین دستاوردهای هنری است.',
      },
    ],
    rawMarkdown: 'سفالگری و لعاب زرین‌فام یکی از برجسته‌ترین دستاوردهای هنری است.',
    authorId: 'usr-local-vault',
    authorName: 'نگارنده محلی',
    authorUsername: 'local_writer',
    fields: {
      type: 'جستار هنری',
      subtitle: 'خاک و کیمیاگری',
      abstract: 'بررسی لعاب و نقوش بر روی سفالینه‌های سده‌های میانه',
    },
    tags: ['سفال', 'هنر'],
    lock: null,
    createdAt: NOW,
    updatedAt: NOW,
    publishedAt: NOW,
  },
  {
    id: 'post-3',
    slug: 'draft-unreleased',
    title: 'پیش‌نویس منتشر نشده درباره معماری مدرن',
    coverImage: null,
    status: 'DRAFT',
    direction: 'RTL',
    justifyParagraphs: false,
    contentBlocks: [],
    rawMarkdown: 'این پیش‌نویس نباید در جستجوی میهمانان دیده شود.',
    authorId: 'usr-local-vault',
    authorName: 'نگارنده محلی',
    authorUsername: 'local_writer',
    fields: {},
    tags: ['معماری'],
    lock: null,
    createdAt: NOW,
    updatedAt: NOW,
    publishedAt: null,
  },
];

describe('Offline /api/search route parity', () => {
  beforeEach(() => {
    const vault: FolioOfflineVaultSnapshot = {
      version: '1.0.0',
      exportedAt: NOW,
      currentUser: null, // Guest visitor
      fields: [],
      tags: [],
      posts: samplePosts,
      files: [],
      visitorProfile: {
        cookieHash: VISITOR_HASH,
        consentAccepted: true,
        consentAcceptedAt: NOW,
        preferences: {},
        readingHistory: [],
        tagAffinity: {},
        notes: [],
        readLaterPostIds: [],
        likedPostIds: [],
        postLikeCounts: {},
        firstSeenAt: NOW,
        lastSeenAt: NOW,
      },
    };
    saveLocalOfflineVault(vault);
  });

  it('returns categorized matches for single Persian word', async () => {
    const res = await handleOfflineApiRequest('/api/search?q=معماری', { method: 'GET' }, VISITOR_HASH);
    expect(res).not.toBeNull();
    const data = await res.json();

    expect(data.totalCount).toBeGreaterThan(0);
    // Matched tag containing 'معماری'
    expect(data.matchedTags.some((t: any) => t.name.includes('معماری'))).toBe(true);
    // Matched title of released architecture post
    expect(data.matchedTitlePosts.some((item: any) => item.post.id === 'post-architecture-silence')).toBe(true);
    // Draft or pending posts must NOT be returned for guests
    expect(data.matchedTitlePosts.some((item: any) => item.post.status !== 'RELEASED')).toBe(false);
  });

  it('handles logical boolean operators in search', async () => {
    // "معماری و کویر" should match post-architecture-silence
    const res1 = await handleOfflineApiRequest('/api/search?q=معماری%20و%20کویر', { method: 'GET' }, VISITOR_HASH);
    const data1 = await res1.json();
    expect(data1.matchedTitlePosts.some((item: any) => item.post.id === 'post-architecture-silence')).toBe(true);

    // "معماری بدون کویر" should exclude post-architecture-silence
    const res2 = await handleOfflineApiRequest('/api/search?q=معماری%20بدون%20کویر', { method: 'GET' }, VISITOR_HASH);
    const data2 = await res2.json();
    expect(data2.matchedTitlePosts.some((item: any) => item.post.id === 'post-architecture-silence')).toBe(false);
  });

  it('extracts content snippets with matched terms', async () => {
    const res = await handleOfflineApiRequest('/api/search?q=مقرنس', { method: 'GET' }, VISITOR_HASH);
    const data = await res.json();
    expect(data.matchedContentPosts.length).toBeGreaterThan(0);
    const snip = data.matchedContentPosts[0].snippets[0];
    expect(snip).toBeDefined();
    expect(snip.matchedText).toBe('مقرنس');
  });
});
