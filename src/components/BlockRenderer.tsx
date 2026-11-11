import React, { useState } from 'react';
import {
  Info,
  AlertTriangle,
  Lightbulb,
  BookOpen,
  Quote,
  ArrowUpRight,
  CheckSquare,
  Square,
  CheckCircle2,
  Bug,
  Sparkles,
} from 'lucide-react';
import type { MediaAssetRecord, PlateBlock, PostRecord, TextDirection } from '../types/folio';
import { MediaGroupGrid, ImageWithFallback } from './MediaGroupAndLightbox';
import { formatDateShort } from '../lib/utils';

interface BlockRendererProps {
  blocks: PlateBlock[];
  allPosts: PostRecord[];
  onNavigatePost: (postIdOrSlug: string) => void;
  documentDirection?: TextDirection;
  justifyParagraphs?: boolean;
  enableDropCap?: boolean;
  vaultAssets?: MediaAssetRecord[];
}

/**
 * Renders a Mermaid flowchart block (`graph LR` / `graph TD`) as a crisp, self-hosted SVG diagram
 * with zero external runtime dependencies so it works reliably in air-gapped environments.
 */
const MermaidDiagramBlock: React.FC<{ code: string }> = ({ code }) => {
  const lines = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('graph ') && !l.startsWith('flowchart '));

  interface ParsedEdge {
    fromId: string;
    fromLabel: string;
    edgeLabel: string;
    toId: string;
    toLabel: string;
  }

  const edges: ParsedEdge[] = [];
  const nodeLabels: Record<string, string> = {};

  const parseNodeToken = (token: string) => {
    const m = token.trim().match(/^([A-Za-z0-9_]+)(?:[\[\(\{]([^\]\)\}]+)[\]\)\}])?$/);
    if (m) {
      const id = m[1];
      const label = m[2] || nodeLabels[id] || id;
      nodeLabels[id] = label;
      return { id, label };
    }
    return { id: token.trim(), label: token.trim() };
  };

  for (const line of lines) {
    const arrowMatch = line.match(/^(.+?)\s*-->\s*(?:\|([^|]+)\|\s*)?(.+)$/);
    if (arrowMatch) {
      const from = parseNodeToken(arrowMatch[1]);
      const edgeLabel = arrowMatch[2]?.trim() || '';
      const to = parseNodeToken(arrowMatch[3]);
      edges.push({
        fromId: from.id,
        fromLabel: nodeLabels[from.id] || from.label,
        edgeLabel,
        toId: to.id,
        toLabel: nodeLabels[to.id] || to.label,
      });
    }
  }

  const uniqueNodes = Array.from(
    new Set(edges.flatMap((e) => [e.fromId, e.toId]))
  );

  return (
    <div className="my-6 p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/70 dark:bg-[#1C1917]">
      <div className="flex items-center justify-between mb-3 text-xs text-[#78716C] font-sans-ui">
        <span>نمودار ساختاری Mermaid</span>
        <span className="font-mono-tabular">رندر برداری مستقل</span>
      </div>
      {uniqueNodes.length > 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-3 py-3">
          {edges.map((edge, idx) => (
            <React.Fragment key={idx}>
              {idx === 0 && (
                <div className="px-3.5 py-2 rounded-md border border-[#1C1917]/20 dark:border-[#F5F2EB]/20 bg-[#FBF9F5] dark:bg-[#141210] text-xs font-sans-ui font-medium shadow-2xs">
                  {nodeLabels[edge.fromId] || edge.fromLabel}
                </div>
              )}
              <div className="flex flex-col items-center text-[11px] text-[#78716C] font-mono-tabular px-1">
                {edge.edgeLabel && (
                  <span className="text-[10px] text-[#9A3412] dark:text-[#EA580C] mb-0.5">
                    {edge.edgeLabel}
                  </span>
                )}
                <span>───▶</span>
              </div>
              <div className="px-3.5 py-2 rounded-md border border-[#9A3412]/35 bg-[#FBF9F5] dark:bg-[#141210] text-xs font-sans-ui font-medium shadow-2xs">
                {nodeLabels[edge.toId] || edge.toLabel}
              </div>
            </React.Fragment>
          ))}
        </div>
      ) : (
        <pre className="text-xs font-mono-tabular overflow-x-auto p-2">{code}</pre>
      )}
    </div>
  );
};

export function formatLatexTokens(latex: string): string {
  return latex
    .replace(/\\cdot/g, '·')
    .replace(/\\times/g, '×')
    .replace(/\\approx/g, '≈')
    .replace(/\\neq/g, '≠')
    .replace(/\\leq/g, '≤')
    .replace(/\\geq/g, '≥')
    .replace(/\\pm/g, '±')
    .replace(/\\infty/g, '∞')
    .replace(/\\sum_\{([^}]+)\}\^\{([^}]+)\}/g, '∑($1 → $2)')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1) / ($2)')
    .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
    .replace(/\\alpha_i/g, 'αᵢ')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\pi/g, 'π')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\omega/g, 'ω')
    .replace(/S_i/g, 'Sᵢ')
    .replace(/RT_\{60\}/g, 'RT₆₀')
    .replace(/\\text\{([^}]+)\}/g, '$1');
}

/**
 * Renders a mathematical equation block with proper typographic symbols
 */
const MathEquationBlock: React.FC<{ latex: string }> = ({ latex }) => {
  const formatted = formatLatexTokens(latex);

  return (
    <div className="my-6 py-4 px-6 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/50 dark:bg-[#1C1917]/60 text-center">
      <div className="text-base sm:text-lg font-serif-display italic tracking-wide text-[#1C1917] dark:text-[#F5F2EB]">
        {formatted}
      </div>
      <div className="mt-1.5 text-[11px] font-mono-tabular text-[#78716C] select-all">
        $$ {latex} $$
      </div>
    </div>
  );
};

/**
 * Resolves a media filename or path against the MinIO vault assets or post media blocks
 */
function resolveMediaUrl(
  rawTarget: string,
  allPosts: PostRecord[],
  vaultAssets?: MediaAssetRecord[]
): { url: string; mimeType?: string } | null {
  const cleaned = rawTarget.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (
    cleaned.startsWith('/') ||
    cleaned.startsWith('http://') ||
    cleaned.startsWith('https://') ||
    cleaned.startsWith('data:')
  ) {
    return { url: cleaned };
  }

  const lower = cleaned.toLowerCase();
  const base = lower.split('/').pop() || lower;

  // 1. Check vaultAssets if provided
  if (vaultAssets && vaultAssets.length > 0) {
    const foundAsset = vaultAssets.find(
      (a) =>
        a.originalName.toLowerCase() === lower ||
        a.originalName.toLowerCase() === base ||
        a.publicUrl.toLowerCase().endsWith(base)
    );
    if (foundAsset) {
      return { url: foundAsset.publicUrl, mimeType: foundAsset.mimeType };
    }
  }

  // 2. Check allPosts contentBlocks for any matching media item
  for (const p of allPosts) {
    for (const b of p.contentBlocks || []) {
      if (b.type === 'media' && b.mediaUrl) {
        if (
          b.mediaAlt?.toLowerCase() === base ||
          b.mediaUrl.toLowerCase().endsWith(base)
        ) {
          return { url: b.mediaUrl };
        }
      }
      if (b.type === 'media-group' && b.mediaItems) {
        for (const item of b.mediaItems) {
          if (
            item.originalName?.toLowerCase() === base ||
            item.alt?.toLowerCase() === base ||
            item.url.toLowerCase().endsWith(base)
          ) {
            return { url: item.url, mimeType: item.mimeType };
          }
        }
      }
    }
  }

  // 3. If it has a media extension, return fallback or direct path
  if (/\.(png|jpe?g|webp|gif|svg|avif|bmp|ico|mp4|webm|mov|m4v|ogv|mkv|avi|mp3|wav|ogg|m4a|flac)$/i.test(base)) {
    return { url: cleaned };
  }

  return null;
}

/**
 * WikiLink interactive token with Hover Preview Card
 */
const WikiLinkToken: React.FC<{
  targetTitle: string;
  displayLabel: string;
  allPosts: PostRecord[];
  onNavigatePost: (postIdOrSlug: string) => void;
}> = ({ targetTitle, displayLabel, allPosts, onNavigatePost }) => {
  const [hovered, setHovered] = useState(false);

  // Strip optional #heading or ^blockId anchor when matching post title
  const baseTitle = targetTitle.split('#')[0].split('^')[0].trim();

  const matchedPost = allPosts.find(
    (p) =>
      p.title.toLowerCase() === baseTitle.toLowerCase() ||
      p.slug.toLowerCase() === baseTitle.toLowerCase() ||
      (baseTitle.length > 2 && p.title.toLowerCase().includes(baseTitle.toLowerCase()))
  );

  return (
    <span
      className="relative inline-block"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        onClick={() => {
          if (matchedPost) {
            onNavigatePost(matchedPost.id);
          }
        }}
        className={`inline-flex items-center gap-0.5 border-b border-dashed transition-colors font-medium ${
          matchedPost
            ? 'text-[#9A3412] dark:text-[#FB923C] border-[#9A3412]/60 hover:border-[#9A3412]'
            : 'text-[#78716C] border-[#78716C]/50 cursor-default'
        }`}
      >
        <span>{displayLabel}</span>
        {matchedPost && <ArrowUpRight className="w-3 h-3 inline shrink-0" />}
      </button>

      {/* Rich Hover Preview Card */}
      {hovered && (
        <span
          role="tooltip"
          className="absolute left-0 bottom-full mb-2 z-40 w-72 sm:w-80 p-3.5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-xl text-left font-sans-ui block pointer-events-auto"
        >
          {matchedPost ? (
            <span>
              {matchedPost.coverImage && (
                <span className="block w-full h-28 rounded overflow-hidden mb-2.5 bg-[#EBE6DF]">
                  <ImageWithFallback
                    src={matchedPost.coverImage}
                    alt={matchedPost.title}
                    className="w-full h-full object-cover"
                  />
                </span>
              )}
              <span className="block text-[11px] text-[#78716C] dark:text-[#A8A29E] mb-1">
                <span className="text-[#9A3412] dark:text-[#FB923C] font-medium">
                  {String(matchedPost.fields.type || matchedPost.tags[0] || 'رساله پژوهشی')}
                </span>
                <span aria-hidden="true"> · </span>
                <span>{formatDateShort(matchedPost.publishedAt || matchedPost.updatedAt)}</span>
              </span>
              <span className="block text-sm font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-snug mb-1">
                {matchedPost.title}
              </span>
              <span className="block text-xs text-[#57534E] dark:text-[#A8A29E] line-clamp-2 leading-relaxed">
                {String(
                  matchedPost.fields.abstract ||
                    matchedPost.fields.description ||
                    'برای باز کردن رساله پیوندشده کلیک کنید.'
                )}
              </span>
            </span>
          ) : (
            <span className="block text-xs text-[#78716C]">
              پیوند نامشخص: <strong className="text-[#1C1917] dark:text-[#F5F2EB]">[[{targetTitle}]]</strong>
            </span>
          )}
        </span>
      )}
    </span>
  );
};

/**
 * Parses full inline Markdown + Obsidian formatting:
 * - ![[media.ext|caption|width]] Obsidian embeds (images, video, audio)
 * - ![alt](url) standard Markdown embeds
 * - [[Document Title|Optional Alias]] WikiLinks with hover preview cards
 * - [label](url) external/internal Markdown links
 * - ***bold italic***, **bold**, __bold__, *italic*, _italic_, ~~strikethrough~~, ==highlight==
 * - `inline code` and $inline math$
 * - [^footnote] references, [key:: value] inline Dataview properties, and #hashtags
 */
export function renderInlineObsidianContent(
  text: string,
  allPosts: PostRecord[],
  onNavigatePost: (postIdOrSlug: string) => void,
  vaultAssets?: MediaAssetRecord[]
): React.ReactNode[] {
  if (!text) return [];

  // Strip Obsidian %%comments%%
  const withoutComments = text.replace(/%%[\s\S]*?%%/g, '');

  const tokenRegex =
    /(!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|`[^`]+`|\$[^$\n]+\$|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=]+==|\*[^*\n]+\*|(?<![A-Za-z0-9])_[^_\s][^_\n]*_(?![A-Za-z0-9])|\[\^[^\]]+\]|\[[A-Za-z0-9_-]+::\s*[^\]]+\]|(?:\s|^)#[A-Za-z0-9_/-]+)/g;

  const parts = withoutComments.split(tokenRegex);

  return parts.map((part, idx) => {
    if (!part) return null;

    // 1. Obsidian Media Embed: ![[target|caption|width]]
    if (part.startsWith('![[') && part.endsWith(']]')) {
      const inner = part.slice(3, -2);
      const segments = inner.split('|').map((s) => s.trim());
      const target = segments[0];
      let caption = '';
      let widthPx: number | undefined;
      for (const seg of segments.slice(1)) {
        if (/^\d+(?:x\d+)?$/.test(seg)) {
          widthPx = parseInt(seg.split('x')[0], 10);
        } else if (seg) {
          caption = seg;
        }
      }
      const resolved = resolveMediaUrl(target, allPosts, vaultAssets);
      const srcUrl = resolved?.url || target;
      return (
        <span
          key={idx}
          style={widthPx ? { maxWidth: `${widthPx}px` } : undefined}
          className="my-4 block rounded-lg overflow-hidden border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]"
        >
          <ImageWithFallback
            src={srcUrl}
            alt={caption || target}
            mimeType={resolved?.mimeType}
            controls={true}
            className="w-full h-auto max-h-[520px] object-cover"
          />
          {caption && (
            <span className="block px-3 py-1.5 text-xs font-serif-prose italic text-[#78716C] dark:text-[#A8A29E] text-center bg-[#FBF9F5] dark:bg-[#1C1917]">
              {caption}
            </span>
          )}
        </span>
      );
    }

    // 2. Standard Markdown Image/Video Embed: ![alt](url)
    if (part.startsWith('![') && part.includes('](') && part.endsWith(')')) {
      const m = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (m) {
        const alt = m[1].trim();
        const rawUrl = m[2].trim();
        const resolved = resolveMediaUrl(rawUrl, allPosts, vaultAssets);
        return (
          <span
            key={idx}
            className="my-4 block rounded-lg overflow-hidden border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]"
          >
            <ImageWithFallback
              src={resolved?.url || rawUrl}
              alt={alt || rawUrl}
              mimeType={resolved?.mimeType}
              controls={true}
              className="w-full h-auto max-h-[520px] object-cover"
            />
            {alt && (
              <span className="block px-3 py-1.5 text-xs font-serif-prose italic text-[#78716C] dark:text-[#A8A29E] text-center bg-[#FBF9F5] dark:bg-[#1C1917]">
                {alt}
              </span>
            )}
          </span>
        );
      }
    }

    // 3. WikiLink: [[Target|Label]] (Also check if it's a media file linked via [[file.mp4]])
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const inner = part.slice(2, -2);
      const [target, alias] = inner.split('|');
      const cleanTarget = target.trim();

      // If user wrote [[attachment.mp4]] or [[photo.jpg]] for a media file, render the media!
      if (/\.(png|jpe?g|webp|gif|svg|avif|bmp|mp4|webm|mov|m4v|ogv|mkv|avi|mp3|wav|ogg|m4a)$/i.test(cleanTarget)) {
        const resolved = resolveMediaUrl(cleanTarget, allPosts, vaultAssets);
        if (resolved) {
          return (
            <span
              key={idx}
              className="my-4 block rounded-lg overflow-hidden border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]"
            >
              <ImageWithFallback
                src={resolved.url}
                alt={(alias || cleanTarget).trim()}
                mimeType={resolved.mimeType}
                controls={true}
                className="w-full h-auto max-h-[520px] object-cover"
              />
            </span>
          );
        }
      }

      return (
        <WikiLinkToken
          key={idx}
          targetTitle={cleanTarget}
          displayLabel={(alias || target).trim()}
          allPosts={allPosts}
          onNavigatePost={onNavigatePost}
        />
      );
    }

    // 4. Standard Markdown Link: [label](url)
    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m) {
        return (
          <a
            key={idx}
            href={m[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#9A3412] dark:text-[#FB923C] underline underline-offset-3 decoration-[#9A3412]/50 hover:decoration-[#9A3412]"
          >
            {m[1]}
          </a>
        );
      }
    }

    // 5. Inline Code: `code`
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-[#EBE6DF] dark:bg-[#262320] font-mono-tabular text-[0.85em] text-[#9A3412] dark:text-[#FB923C]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    // 6. Inline KaTeX Math: $math$
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      return (
        <span
          key={idx}
          className="px-1.5 py-0.5 rounded bg-[#F4EFE6] dark:bg-[#1C1917] font-serif-display italic text-[#1C1917] dark:text-[#F5F2EB] border border-[#E7E2D8] dark:border-[#2E2A27]"
          title={part}
        >
          {formatLatexTokens(part.slice(1, -1))}
        </span>
      );
    }

    // 7. Bold + Italic: ***text***
    if (part.startsWith('***') && part.endsWith('***') && part.length > 6) {
      return (
        <strong key={idx} className="font-semibold italic text-[#1C1917] dark:text-[#F5F2EB]">
          {part.slice(3, -3)}
        </strong>
      );
    }

    // 8. Bold: **text** or __text__
    if (
      ((part.startsWith('**') && part.endsWith('**')) ||
        (part.startsWith('__') && part.endsWith('__'))) &&
      part.length > 4
    ) {
      return (
        <strong key={idx} className="font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
          {part.slice(2, -2)}
        </strong>
      );
    }

    // 9. Strikethrough: ~~text~~
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return (
        <del key={idx} className="line-through text-[#78716C] dark:text-[#A8A29E]">
          {part.slice(2, -2)}
        </del>
      );
    }

    // 10. Obsidian Highlight: ==text==
    if (part.startsWith('==') && part.endsWith('==') && part.length > 4) {
      return (
        <mark
          key={idx}
          className="px-1 py-0.5 rounded-xs bg-[#F59E0B]/25 dark:bg-[#F59E0B]/30 text-[#1C1917] dark:text-[#F5F2EB]"
        >
          {part.slice(2, -2)}
        </mark>
      );
    }

    // 11. Italic: *text* or _text_
    if (
      ((part.startsWith('*') && part.endsWith('*')) ||
        (part.startsWith('_') && part.endsWith('_'))) &&
      part.length > 2
    ) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }

    // 12. Footnote reference: [^1]
    if (part.startsWith('[^') && part.endsWith(']')) {
      return (
        <sup
          key={idx}
          className="font-mono-tabular text-[11px] text-[#9A3412] dark:text-[#FB923C] ml-0.5 font-semibold"
        >
          [{part.slice(2, -1)}]
        </sup>
      );
    }

    // 13. Inline Dataview property: [key:: value]
    if (part.startsWith('[') && part.endsWith(']') && part.includes('::')) {
      const [k, v] = part.slice(1, -1).split('::');
      return (
        <span
          key={idx}
          className="font-mono-tabular text-xs text-[#78716C] border-b border-[#E7E2D8] dark:border-[#2E2A27] mx-0.5"
        >
          {k.trim()}: {v.trim()}
        </span>
      );
    }

    // 14. Inline #hashtag
    if (/^(?:\s|^)#[A-Za-z0-9_/-]+$/.test(part)) {
      const leadingSpace = part.startsWith(' ') ? ' ' : '';
      const tagText = part.trim();
      return (
        <React.Fragment key={idx}>
          {leadingSpace}
          <span className="font-sans-ui text-[0.88em] text-[#9A3412] dark:text-[#FB923C] font-medium">
            {tagText}
          </span>
        </React.Fragment>
      );
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const BlockRenderer: React.FC<BlockRendererProps> = ({
  blocks,
  allPosts,
  onNavigatePost,
  documentDirection = 'LTR',
  justifyParagraphs = false,
  enableDropCap = true,
  vaultAssets,
}) => {
  let firstParagraphRendered = false;

  return (
    <div
      dir={documentDirection === 'RTL' ? 'rtl' : 'ltr'}
      className="space-y-6 font-serif-prose text-[17px] leading-[1.82] text-[#292524] dark:text-[#E7E5E4]"
    >
      {blocks.map((block) => {
        const blockDir =
          block.direction === 'RTL'
            ? 'rtl'
            : block.direction === 'LTR'
            ? 'ltr'
            : documentDirection === 'RTL'
            ? 'rtl'
            : 'ltr';

        const alignClass =
          block.justify || justifyParagraphs
            ? 'text-justify'
            : block.align === 'center'
            ? 'text-center'
            : block.align === 'right'
            ? 'text-right'
            : '';

        switch (block.type) {
          case 'h1':
            return (
              <h1
                key={block.id}
                dir={blockDir}
                className={`text-3xl sm:text-4xl lg:text-[40px] font-serif-display font-black text-[#0C0A09] dark:text-[#FAF8F5] tracking-tight pt-7 pb-2 leading-tight ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
              </h1>
            );

          case 'h2':
            return (
              <h2
                key={block.id}
                dir={blockDir}
                className={`text-2xl sm:text-[30px] font-serif-display font-extrabold text-[#0C0A09] dark:text-[#FAF8F5] tracking-tight pt-6 pb-2 border-b border-[#E7E2D8] dark:border-[#2E2A27] leading-snug ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
              </h2>
            );

          case 'h3':
            return (
              <h3
                key={block.id}
                dir={blockDir}
                className={`text-xl sm:text-2xl font-serif-display font-bold text-[#1C1917] dark:text-[#F5F2EB] pt-4 pb-1 leading-snug ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
              </h3>
            );

          case 'h4':
            return (
              <h4
                key={block.id}
                dir={blockDir}
                className={`text-lg sm:text-xl font-serif-display font-bold text-[#292524] dark:text-[#E7E5E4] pt-3 pb-1 leading-snug ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
              </h4>
            );

          case 'h5':
            return (
              <h5
                key={block.id}
                dir={blockDir}
                className={`text-base font-serif-display font-semibold text-[#44403C] dark:text-[#D6D3D1] pt-2 leading-snug ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
              </h5>
            );

          case 'h6':
            return (
              <h6
                key={block.id}
                dir={blockDir}
                className={`text-sm font-serif-display font-semibold uppercase tracking-wider text-[#78716C] dark:text-[#A8A29E] pt-1.5 leading-snug ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
              </h6>
            );

          case 'blockquote':
            return (
              <blockquote
                key={block.id}
                dir={blockDir}
                className="my-8 py-5 px-6 border-y border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/40 dark:bg-[#1C1917]/40 text-xl sm:text-2xl font-serif-display italic text-[#1C1917] dark:text-[#F5F2EB] text-center leading-relaxed"
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
              </blockquote>
            );

          case 'callout': {
            const variant = block.calloutVariant || 'note';
            const IconComponent =
              variant === 'warning' || variant === 'danger'
                ? AlertTriangle
                : variant === 'tip'
                ? Lightbulb
                : variant === 'success'
                ? CheckCircle2
                : variant === 'bug'
                ? Bug
                : variant === 'example'
                ? Sparkles
                : variant === 'quote'
                ? Quote
                : variant === 'info'
                ? Info
                : BookOpen;

            return (
              <div
                key={block.id}
                dir={blockDir}
                className="my-6 p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] font-sans-ui"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412] dark:text-[#FB923C] mb-1.5">
                  <IconComponent className="w-4 h-4 shrink-0" />
                  <span>{block.calloutTitle || 'Archival Note'}</span>
                </div>
                <div className="text-sm text-[#292524] dark:text-[#E7E5E4] leading-relaxed">
                  {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
                </div>
              </div>
            );
          }

          case 'media-group':
            return (
              <MediaGroupGrid
                key={block.id}
                items={block.mediaItems || []}
              />
            );

          case 'media': {
            const widthPct = block.mediaWidth || 100;
            const mediaAlign = block.mediaAlign || 'center';
            const containerAlign =
              mediaAlign === 'left'
                ? 'mr-auto'
                : mediaAlign === 'right'
                ? 'ml-auto'
                : 'mx-auto';

            const resolved = resolveMediaUrl(block.mediaUrl || '', allPosts, vaultAssets);

            return (
              <figure
                key={block.id}
                style={{ width: `${Math.min(100, Math.max(25, widthPct))}%` }}
                className={`my-8 ${containerAlign}`}
              >
                <div className="overflow-hidden rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]">
                  <ImageWithFallback
                    src={resolved?.url || block.mediaUrl || ''}
                    alt={block.mediaAlt || block.mediaCaption || 'Figure'}
                    mimeType={resolved?.mimeType}
                    controls={true}
                    className="w-full h-auto object-cover"
                  />
                </div>
                {(block.mediaCaption || block.content) && (
                  <figcaption className="mt-2.5 text-xs font-serif-prose italic text-[#78716C] dark:text-[#A8A29E] text-center">
                    {block.mediaCaption || block.content}
                  </figcaption>
                )}
              </figure>
            );
          }

          case 'table': {
            const rows = block.tableRows || [];
            if (rows.length === 0) return null;
            const headerRow = rows[0];
            const bodyRows = rows.slice(1);
            return (
              <div
                key={block.id}
                className="my-6 overflow-x-auto rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] font-sans-ui"
              >
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917]">
                      {headerRow.map((cell, cIdx) => (
                        <th
                          key={cIdx}
                          className="py-2.5 px-4 font-semibold text-[#1C1917] dark:text-[#F5F2EB]"
                        >
                          {renderInlineObsidianContent(cell, allPosts, onNavigatePost, vaultAssets)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7E2D8] dark:divide-[#2E2A27]">
                    {bodyRows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className="hover:bg-[#F4EFE6]/50 dark:hover:bg-[#1C1917]/50 transition-colors"
                      >
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="py-2.5 px-4 font-mono-tabular text-[#292524] dark:text-[#E7E5E4]"
                          >
                            {renderInlineObsidianContent(cell, allPosts, onNavigatePost, vaultAssets)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }

          case 'math':
            return <MathEquationBlock key={block.id} latex={block.content} />;

          case 'mermaid':
            return <MermaidDiagramBlock key={block.id} code={block.content} />;

          case 'code':
            return (
              <div
                key={block.id}
                className="my-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#1C1917] text-[#F5F2EB] p-4 overflow-x-auto"
              >
                {block.language && (
                  <div className="text-[11px] font-mono-tabular text-[#A8A29E] mb-2">
                    {block.language}
                  </div>
                )}
                <pre className="text-xs font-mono-tabular leading-relaxed">
                  <code>{block.content}</code>
                </pre>
              </div>
            );

          case 'ul': {
            const items: { text: string; checked?: boolean }[] =
              block.listItems && block.listItems.length > 0
                ? block.listItems
                : block.content
                    .split('\n')
                    .filter(Boolean)
                    .map((t) => ({ text: t }));
            return (
              <ul key={block.id} dir={blockDir} className="space-y-2 my-4 pl-5 list-disc">
                {items.map((item, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {typeof item.checked === 'boolean' ? (
                      <span className="inline-flex items-center gap-2">
                        {item.checked ? (
                          <CheckSquare className="w-4 h-4 text-[#14532D] dark:text-[#4ADE80] shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-[#78716C] shrink-0" />
                        )}
                        <span className={item.checked ? 'line-through opacity-75' : ''}>
                          {renderInlineObsidianContent(item.text, allPosts, onNavigatePost, vaultAssets)}
                        </span>
                      </span>
                    ) : (
                      renderInlineObsidianContent(item.text, allPosts, onNavigatePost, vaultAssets)
                    )}
                  </li>
                ))}
              </ul>
            );
          }

          case 'ol': {
            const items =
              block.listItems && block.listItems.length > 0
                ? block.listItems
                : block.content
                    .split('\n')
                    .filter(Boolean)
                    .map((t) => ({ text: t }));
            return (
              <ol
                key={block.id}
                dir={blockDir}
                className="space-y-2 my-4 pl-5 list-decimal font-mono-tabular"
              >
                {items.map((item, idx) => (
                  <li key={idx} className="font-serif-prose leading-relaxed">
                    {renderInlineObsidianContent(item.text, allPosts, onNavigatePost, vaultAssets)}
                  </li>
                ))}
              </ol>
            );
          }

          case 'divider':
            return (
              <hr
                key={block.id}
                className="my-10 border-t border-[#E7E2D8] dark:border-[#2E2A27]"
              />
            );

          default: {
            const isFirst = !firstParagraphRendered && enableDropCap && blockDir === 'ltr';
            if (!firstParagraphRendered) {
              firstParagraphRendered = true;
            }
            return (
              <p
                key={block.id}
                dir={blockDir}
                className={`${isFirst ? 'editorial-dropcap' : ''} ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost, vaultAssets)}
              </p>
            );
          }
        }
      })}
    </div>
  );
};
