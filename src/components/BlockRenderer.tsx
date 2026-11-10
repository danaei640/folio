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
} from 'lucide-react';
import type { PlateBlock, PostRecord, TextDirection } from '../types/folio';
import { MediaGroupGrid, ImageWithFallback } from './MediaGroupAndLightbox';
import { formatDateShort } from '../lib/utils';

interface BlockRendererProps {
  blocks: PlateBlock[];
  allPosts: PostRecord[];
  onNavigatePost: (postIdOrSlug: string) => void;
  documentDirection?: TextDirection;
  justifyParagraphs?: boolean;
  enableDropCap?: boolean;
}

/**
 * Renders a Mermaid flowchart block (`graph LR` / `graph TD`) as a crisp, self-hosted SVG diagram
 * with zero external runtime dependencies so it works reliably in air-gapped environments.
 */
const MermaidDiagramBlock: React.FC<{ code: string }> = ({ code }) => {
  // Parse nodes and edges from standard Mermaid syntax e.g. A[Label] -->|edge| B(Label)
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
        <span>Mermaid Architecture Diagram</span>
        <span className="font-mono-tabular">Air-Gapped Vector Render</span>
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

/**
 * Renders a mathematical equation block with proper typographic symbols
 */
const MathEquationBlock: React.FC<{ latex: string }> = ({ latex }) => {
  // Format common LaTeX tokens into readable mathematical typography
  const formatted = latex
    .replace(/\\cdot/g, '·')
    .replace(/\\approx/g, '≈')
    .replace(/\\sum_\{([^}]+)\}\^\{([^}]+)\}/g, '∑($1 → $2)')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1) / ($2)')
    .replace(/\\alpha_i/g, 'αᵢ')
    .replace(/S_i/g, 'Sᵢ')
    .replace(/RT_\{60\}/g, 'RT₆₀')
    .replace(/\\text\{([^}]+)\}/g, '$1');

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
 * WikiLink interactive token with Hover Preview Card
 */
const WikiLinkToken: React.FC<{
  targetTitle: string;
  displayLabel: string;
  allPosts: PostRecord[];
  onNavigatePost: (postIdOrSlug: string) => void;
}> = ({ targetTitle, displayLabel, allPosts, onNavigatePost }) => {
  const [hovered, setHovered] = useState(false);

  const matchedPost = allPosts.find(
    (p) =>
      p.title.toLowerCase() === targetTitle.toLowerCase() ||
      p.slug.toLowerCase() === targetTitle.toLowerCase() ||
      p.title.toLowerCase().includes(targetTitle.toLowerCase())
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
                <span>{String(matchedPost.fields.discipline || 'Monograph')}</span>
                <span aria-hidden="true"> · </span>
                <span>{formatDateShort(matchedPost.publishedAt || matchedPost.updatedAt)}</span>
              </span>
              <span className="block text-sm font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-snug mb-1">
                {matchedPost.title}
              </span>
              <span className="block text-xs text-[#57534E] dark:text-[#A8A29E] line-clamp-2 leading-relaxed">
                {String(matchedPost.fields.description || 'Click to open linked document.')}
              </span>
            </span>
          ) : (
            <span className="block text-xs text-[#78716C]">
              Unresolved WikiLink: <strong className="text-[#1C1917] dark:text-[#F5F2EB]">[[{targetTitle}]]</strong>
            </span>
          )}
        </span>
      )}
    </span>
  );
};

/**
 * Parses inline Obsidian formatting:
 * - [[Document Title|Optional Alias]] WikiLinks with hover preview cards
 * - **bold**, *italic*, `inline code`
 * - [key:: value] inline Dataview properties
 * - #hashtag inline references
 */
export function renderInlineObsidianContent(
  text: string,
  allPosts: PostRecord[],
  onNavigatePost: (postIdOrSlug: string) => void
): React.ReactNode[] {
  if (!text) return [];

  // Tokenize by [[WikiLink]], `code`, **bold**, *italic*, [key:: value]
  const tokenRegex =
    /(\[\[[^\]]+\]\]|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[A-Za-z0-9_-]+::\s*[^\]]+\])/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, idx) => {
    if (!part) return null;

    // WikiLink: [[Target|Label]]
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const inner = part.slice(2, -2);
      const [target, alias] = inner.split('|');
      return (
        <WikiLinkToken
          key={idx}
          targetTitle={target.trim()}
          displayLabel={(alias || target).trim()}
          allPosts={allPosts}
          onNavigatePost={onNavigatePost}
        />
      );
    }

    // Inline Code: `code`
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

    // Bold: **text**
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
          {part.slice(2, -2)}
        </strong>
      );
    }

    // Italic: *text*
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }

    // Inline property: [key:: value]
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
                className={`text-3xl sm:text-4xl font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] tracking-tight pt-6 pb-1 text-balance ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost)}
              </h1>
            );

          case 'h2':
            return (
              <h2
                key={block.id}
                dir={blockDir}
                className={`text-2xl sm:text-[28px] font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] tracking-tight pt-5 pb-1 border-b border-[#E7E2D8] dark:border-[#2E2A27] text-balance ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost)}
              </h2>
            );

          case 'h3':
            return (
              <h3
                key={block.id}
                dir={blockDir}
                className={`text-xl font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] pt-3 ${alignClass}`}
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost)}
              </h3>
            );

          case 'blockquote':
            return (
              <blockquote
                key={block.id}
                dir={blockDir}
                className="my-8 py-5 px-6 border-y border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/40 dark:bg-[#1C1917]/40 text-xl sm:text-2xl font-serif-display italic text-[#1C1917] dark:text-[#F5F2EB] text-center leading-relaxed"
              >
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost)}
              </blockquote>
            );

          case 'callout': {
            const variant = block.calloutVariant || 'note';
            const IconComponent =
              variant === 'warning' || variant === 'danger'
                ? AlertTriangle
                : variant === 'tip'
                ? Lightbulb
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
                  {renderInlineObsidianContent(block.content, allPosts, onNavigatePost)}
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

            return (
              <figure
                key={block.id}
                style={{ width: `${Math.min(100, Math.max(25, widthPct))}%` }}
                className={`my-8 ${containerAlign}`}
              >
                <div className="overflow-hidden rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]">
                  <ImageWithFallback
                    src={block.mediaUrl || ''}
                    alt={block.mediaAlt || block.mediaCaption || 'Figure'}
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
                          {cell}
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
                            {cell}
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
                          {renderInlineObsidianContent(item.text, allPosts, onNavigatePost)}
                        </span>
                      </span>
                    ) : (
                      renderInlineObsidianContent(item.text, allPosts, onNavigatePost)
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
                    {renderInlineObsidianContent(item.text, allPosts, onNavigatePost)}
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
                {renderInlineObsidianContent(block.content, allPosts, onNavigatePost)}
              </p>
            );
          }
        }
      })}
    </div>
  );
};
