import type {
  CalloutVariant,
  MediaGroupItem,
  PlateBlock,
  PostFieldValueMap,
  TextDirection,
} from '../types/folio';

export interface ResolvedAttachment {
  originalPath: string;
  basename: string;
  url: string;
  mediaAssetId?: string;
  sha256Hash?: string;
  mimeType?: string;
}

export interface ParsedObsidianDocument {
  title: string;
  frontmatter: Record<string, string | number | string[]>;
  tags: string[];
  inlineProperties: Record<string, string>;
  blocks: PlateBlock[];
  coverImage: string | null;
  direction: TextDirection;
}

function makeBlockId(prefix = 'blk'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}-${Date.now().toString(36).slice(-4)}`;
}

/**
 * Detects if a string contains predominantly RTL characters (Arabic, Persian, Hebrew)
 */
export function detectTextDirection(text: string): TextDirection {
  const rtlRegex = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/g;
  const ltrRegex = /[A-Za-z]/g;
  const rtlMatches = (text.match(rtlRegex) || []).length;
  const ltrMatches = (text.match(ltrRegex) || []).length;
  if (rtlMatches > 0 && rtlMatches > ltrMatches * 0.35) {
    return 'RTL';
  }
  return 'LTR';
}

/**
 * Matches a line that is purely an Obsidian media embed `![[file.jpg|Caption]]`
 * or standard Markdown image `![Caption](path/to/file.jpg)`
 */
function parseStandaloneMediaLine(
  line: string,
  attachments: ResolvedAttachment[]
): MediaGroupItem | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // 1. Obsidian WikiEmbed: ![[filename.ext]] or ![[folder/filename.ext|Caption text]]
  const obsidianMatch = trimmed.match(/^!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
  if (obsidianMatch) {
    const rawTarget = obsidianMatch[1].trim();
    const rawCaption = obsidianMatch[2]?.trim() || '';
    // Check if it looks like an image/media file (or matches an uploaded attachment)
    const extMatch = rawTarget.match(/\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i);
    const basename = rawTarget.split('/').pop() || rawTarget;
    const found = attachments.find(
      (a) =>
        a.originalPath.toLowerCase() === rawTarget.toLowerCase() ||
        a.basename.toLowerCase() === basename.toLowerCase()
    );
    if (found || extMatch) {
      return {
        id: makeBlockId('med'),
        mediaAssetId: found?.mediaAssetId,
        url: found ? found.url : rawTarget,
        caption: rawCaption || basename.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
        alt: rawCaption || basename,
        originalName: basename,
        sha256Hash: found?.sha256Hash,
        mimeType: found?.mimeType || 'image/jpeg',
      };
    }
  }

  // 2. Standard Markdown Image: ![Alt or Caption](url_or_path "Optional Title")
  const mdMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]+)")?\)$/);
  if (mdMatch) {
    const alt = mdMatch[1].trim();
    const rawTarget = decodeURIComponent(mdMatch[2].trim());
    const title = mdMatch[3]?.trim();
    const basename = rawTarget.split('/').pop() || rawTarget;
    const found = attachments.find(
      (a) =>
        a.originalPath.toLowerCase() === rawTarget.toLowerCase() ||
        a.basename.toLowerCase() === basename.toLowerCase()
    );
    return {
      id: makeBlockId('med'),
      mediaAssetId: found?.mediaAssetId,
      url: found ? found.url : rawTarget,
      caption: title || alt || basename.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
      alt: alt || basename,
      originalName: basename,
      sha256Hash: found?.sha256Hash,
      mimeType: found?.mimeType || 'image/jpeg',
    };
  }

  return null;
}

/**
 * Parses an Obsidian Markdown file (with YAML frontmatter, Callouts, Tables,
 * Math, Mermaid, WikiLinks, inline #tags, [key:: value], and consecutive media items)
 * into Folio's Plate.js AST blocks. Automatically groups consecutive media items
 * into a `media-group` block!
 */
export function parseObsidianMarkdown(
  rawMarkdown: string,
  fallbackTitle = 'Untitled Note',
  attachments: ResolvedAttachment[] = []
): ParsedObsidianDocument {
  const normalized = rawMarkdown.replace(/\r\n/g, '\n');
  let body = normalized;
  const frontmatter: Record<string, string | number | string[]> = {};
  const tagsSet = new Set<string>();
  const inlineProperties: Record<string, string> = {};

  // 1. Parse YAML Frontmatter if present
  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---\n', 4);
    if (endIdx !== -1) {
      const yamlRaw = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 5);
      const yamlLines = yamlRaw.split('\n');
      let currentArrayKey: string | null = null;
      for (const yLine of yamlLines) {
        const listMatch = yLine.match(/^\s*-\s+(.+)$/);
        if (listMatch && currentArrayKey) {
          const prev = frontmatter[currentArrayKey];
          const val = listMatch[1].trim().replace(/^["']|["']$/g, '');
          if (Array.isArray(prev)) {
            prev.push(val);
          } else {
            frontmatter[currentArrayKey] = [val];
          }
          if (currentArrayKey === 'tags') tagsSet.add(val.replace(/^#/, ''));
          continue;
        }
        const kvMatch = yLine.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (kvMatch) {
          const key = kvMatch[1].trim();
          const rawVal = kvMatch[2].trim();
          if (!rawVal) {
            currentArrayKey = key;
            frontmatter[key] = [];
          } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
            currentArrayKey = null;
            const items = rawVal
              .slice(1, -1)
              .split(',')
              .map((s) => s.trim().replace(/^["']|["']$/g, ''))
              .filter(Boolean);
            frontmatter[key] = items;
            if (key === 'tags') items.forEach((t) => tagsSet.add(t.replace(/^#/, '')));
          } else {
            currentArrayKey = null;
            const cleanVal = rawVal.replace(/^["']|["']$/g, '');
            const numVal = Number(cleanVal);
            frontmatter[key] =
              !Number.isNaN(numVal) && cleanVal !== '' && /^-?\d+(\.\d+)?$/.test(cleanVal)
                ? numVal
                : cleanVal;
          }
        }
      }
    }
  }

  // 2. Extract inline Obsidian properties [key:: value] and #hashtags from body
  const inlinePropRegex = /\[([A-Za-z0-9_-]+)::\s*([^\]]+)\]/g;
  let propMatch: RegExpExecArray | null;
  while ((propMatch = inlinePropRegex.exec(body)) !== null) {
    inlineProperties[propMatch[1].trim()] = propMatch[2].trim();
  }

  const hashtagRegex = /(?:^|\s)#([A-Za-z0-9_/-]+)\b/g;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = hashtagRegex.exec(body)) !== null) {
    tagsSet.add(tagMatch[1]);
  }

  // 3. Parse body lines into intermediate blocks
  const lines = body.split('\n');
  const rawBlocks: PlateBlock[] = [];
  let extractedTitle = typeof frontmatter.title === 'string' ? frontmatter.title : '';
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Check for standalone media line (will be auto-grouped if consecutive!)
    const mediaItem = parseStandaloneMediaLine(trimmed, attachments);
    if (mediaItem) {
      // Look ahead for consecutive standalone media lines (skipping single blank lines between them)
      const consecutiveMedia: MediaGroupItem[] = [mediaItem];
      let j = i + 1;
      while (j < lines.length) {
        const nextTrimmed = lines[j].trim();
        if (!nextTrimmed) {
          // Peek one line further
          if (j + 1 < lines.length) {
            const afterBlank = parseStandaloneMediaLine(lines[j + 1].trim(), attachments);
            if (afterBlank) {
              consecutiveMedia.push(afterBlank);
              j += 2;
              continue;
            }
          }
          break;
        }
        const nextMedia = parseStandaloneMediaLine(nextTrimmed, attachments);
        if (nextMedia) {
          consecutiveMedia.push(nextMedia);
          j++;
        } else {
          break;
        }
      }

      if (consecutiveMedia.length >= 2) {
        rawBlocks.push({
          id: makeBlockId('mgrp'),
          type: 'media-group',
          content: `${consecutiveMedia.length} media attachments`,
          mediaItems: consecutiveMedia,
        });
      } else {
        const single = consecutiveMedia[0];
        rawBlocks.push({
          id: makeBlockId('med'),
          type: 'media',
          content: single.caption,
          mediaUrl: single.url,
          mediaCaption: single.caption,
          mediaAlt: single.alt,
          mediaAssetId: single.mediaAssetId,
          mediaWidth: 100,
          mediaAlign: 'center',
        });
      }
      i = j;
      continue;
    }

    // Fenced code or Mermaid block ```lang
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      if (lang === 'mermaid') {
        rawBlocks.push({
          id: makeBlockId('mmd'),
          type: 'mermaid',
          content: codeLines.join('\n'),
        });
      } else {
        rawBlocks.push({
          id: makeBlockId('code'),
          type: 'code',
          language: lang || 'typescript',
          content: codeLines.join('\n'),
        });
      }
      continue;
    }

    // KaTeX Math block $$ ... $$
    if (trimmed.startsWith('$$')) {
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        rawBlocks.push({
          id: makeBlockId('math'),
          type: 'math',
          content: trimmed.slice(2, -2).trim(),
        });
        i++;
        continue;
      }
      const mathLines: string[] = [];
      if (trimmed.length > 2) mathLines.push(trimmed.slice(2));
      i++;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        const last = lines[i].trim().slice(0, -2).trim();
        if (last) mathLines.push(last);
        i++;
      }
      rawBlocks.push({
        id: makeBlockId('math'),
        type: 'math',
        content: mathLines.join('\n').trim(),
      });
      continue;
    }

    // Horizontal Divider
    if (/^(---|\*\*\*|___)$/.test(trimmed)) {
      rawBlocks.push({
        id: makeBlockId('div'),
        type: 'divider',
        content: '',
      });
      i++;
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      if (level === 1 && !extractedTitle && rawBlocks.length === 0) {
        extractedTitle = text;
        i++;
        continue;
      }
      rawBlocks.push({
        id: makeBlockId(`h${level}`),
        type: level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3',
        content: text,
        direction: detectTextDirection(text),
      });
      i++;
      continue;
    }

    // Obsidian Callout `> [!NOTE] Optional Title` or Standard Blockquote `> ...`
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      const firstLine = quoteLines[0] || '';
      const calloutMatch = firstLine.match(/^\[!([A-Za-z]+)\][+-]?\s*(.*)$/);
      if (calloutMatch) {
        const rawType = calloutMatch[1].toLowerCase();
        const variantMap: Record<string, CalloutVariant> = {
          note: 'note',
          info: 'info',
          todo: 'info',
          tip: 'tip',
          hint: 'tip',
          success: 'tip',
          warning: 'warning',
          caution: 'warning',
          attention: 'warning',
          danger: 'danger',
          error: 'danger',
          bug: 'danger',
          quote: 'quote',
          cite: 'quote',
        };
        const variant: CalloutVariant = variantMap[rawType] || 'note';
        const calloutTitle =
          calloutMatch[2].trim() || rawType.charAt(0).toUpperCase() + rawType.slice(1);
        const calloutBody = quoteLines.slice(1).join('\n').trim() || calloutTitle;
        rawBlocks.push({
          id: makeBlockId('cal'),
          type: 'callout',
          calloutVariant: variant,
          calloutTitle,
          content: calloutBody,
          direction: detectTextDirection(calloutBody),
        });
      } else {
        const quoteText = quoteLines.join('\n').trim();
        rawBlocks.push({
          id: makeBlockId('bq'),
          type: 'blockquote',
          content: quoteText,
          direction: detectTextDirection(quoteText),
        });
      }
      continue;
    }

    // Markdown Table `| Col 1 | Col 2 |`
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const rowStr = lines[i].trim();
        // Skip separator row like |---|---|
        if (/^\|[\s:-]+\|$/.test(rowStr.replace(/\|/g, '|'))) {
          const cells = rowStr
            .slice(1, -1)
            .split('|')
            .map((c) => c.trim());
          if (cells.every((c) => /^:?-+:?$/.test(c))) {
            i++;
            continue;
          }
        }
        const cells = rowStr
          .slice(1, -1)
          .split('|')
          .map((c) => c.trim());
        tableRows.push(cells);
        i++;
      }
      if (tableRows.length > 0) {
        rawBlocks.push({
          id: makeBlockId('tbl'),
          type: 'table',
          content: '',
          tableRows,
        });
      }
      continue;
    }

    // Unordered List `- item` or `* item` (supports task list `- [x] item`)
    if (/^[-*+]\s+/.test(trimmed)) {
      const listItems: { text: string; checked?: boolean }[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const itemRaw = lines[i].trim().replace(/^[-*+]\s+/, '');
        const taskMatch = itemRaw.match(/^\[([ xX])\]\s+(.+)$/);
        if (taskMatch) {
          listItems.push({
            checked: taskMatch[1].toLowerCase() === 'x',
            text: taskMatch[2],
          });
        } else {
          listItems.push({ text: itemRaw });
        }
        i++;
      }
      rawBlocks.push({
        id: makeBlockId('ul'),
        type: 'ul',
        content: listItems.map((li) => li.text).join('\n'),
        listItems,
      });
      continue;
    }

    // Ordered List `1. item`
    if (/^\d+\.\s+/.test(trimmed)) {
      const listItems: { text: string }[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        listItems.push({ text: lines[i].trim().replace(/^\d+\.\s+/, '') });
        i++;
      }
      rawBlocks.push({
        id: makeBlockId('ol'),
        type: 'ol',
        content: listItems.map((li) => li.text).join('\n'),
        listItems,
      });
      continue;
    }

    // Standard Paragraph (collect consecutive non-special lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith('#') ||
        next.startsWith('>') ||
        next.startsWith('```') ||
        next.startsWith('$$') ||
        next.startsWith('|') ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        /^(---|\*\*\*|___)$/.test(next) ||
        parseStandaloneMediaLine(next, attachments) !== null
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    const paraContent = paraLines.join(' ');
    rawBlocks.push({
      id: makeBlockId('p'),
      type: 'paragraph',
      content: paraContent,
      direction: detectTextDirection(paraContent),
    });
  }

  const finalTitle =
    extractedTitle ||
    fallbackTitle.replace(/\.md$/i, '').replace(/[-_]/g, ' ');

  // Determine cover image from frontmatter or first media item
  let coverImage: string | null = null;
  if (typeof frontmatter.cover === 'string') {
    const coverBase = frontmatter.cover.split('/').pop() || frontmatter.cover;
    const matchedCover = attachments.find(
      (a) =>
        a.basename.toLowerCase() === coverBase.toLowerCase() ||
        a.originalPath.toLowerCase() === String(frontmatter.cover).toLowerCase()
    );
    coverImage = matchedCover ? matchedCover.url : String(frontmatter.cover);
  }
  if (!coverImage) {
    for (const blk of rawBlocks) {
      if (blk.type === 'media' && blk.mediaUrl) {
        coverImage = blk.mediaUrl;
        break;
      }
      if (blk.type === 'media-group' && blk.mediaItems && blk.mediaItems.length > 0) {
        coverImage = blk.mediaItems[0].url;
        break;
      }
    }
  }

  const docDirection = detectTextDirection(body);

  return {
    title: finalTitle,
    frontmatter,
    tags: Array.from(tagsSet),
    inlineProperties,
    blocks:
      rawBlocks.length > 0
        ? rawBlocks
        : [
            {
              id: makeBlockId('p'),
              type: 'paragraph',
              content: '',
              direction: 'LTR',
            },
          ],
    coverImage,
    direction: docDirection,
  };
}

/**
 * Serializes Folio's Plate.js AST blocks + dynamic fields back to valid Obsidian Markdown
 */
export function blocksToObsidianMarkdown(
  title: string,
  blocks: PlateBlock[],
  fields: PostFieldValueMap = {},
  tags: string[] = []
): string {
  const yamlLines: string[] = ['---', `title: "${title.replace(/"/g, '\\"')}"`];
  for (const [k, v] of Object.entries(fields)) {
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v === 'number') {
        yamlLines.push(`${k}: ${v}`);
      } else {
        yamlLines.push(`${k}: "${String(v).replace(/"/g, '\\"')}"`);
      }
    }
  }
  if (tags.length > 0) {
    yamlLines.push(`tags: [${tags.map((t) => `"${t}"`).join(', ')}]`);
  }
  yamlLines.push('---\n');

  const bodyParts: string[] = [`# ${title}`];

  for (const block of blocks) {
    switch (block.type) {
      case 'h1':
        bodyParts.push(`# ${block.content}`);
        break;
      case 'h2':
        bodyParts.push(`## ${block.content}`);
        break;
      case 'h3':
        bodyParts.push(`### ${block.content}`);
        break;
      case 'blockquote':
        bodyParts.push(
          block.content
            .split('\n')
            .map((l) => `> ${l}`)
            .join('\n')
        );
        break;
      case 'callout': {
        const tag = (block.calloutVariant || 'note').toUpperCase();
        const header = `> [!${tag}] ${block.calloutTitle || ''}`.trim();
        const lines = block.content
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n');
        bodyParts.push(`${header}\n${lines}`);
        break;
      }
      case 'code':
        bodyParts.push(`\`\`\`${block.language || ''}\n${block.content}\n\`\`\``);
        break;
      case 'mermaid':
        bodyParts.push(`\`\`\`mermaid\n${block.content}\n\`\`\``);
        break;
      case 'math':
        bodyParts.push(`$$\n${block.content}\n$$`);
        break;
      case 'media':
        bodyParts.push(`![${block.mediaCaption || block.content || 'Image'}](${block.mediaUrl || ''})`);
        break;
      case 'media-group':
        if (block.mediaItems && block.mediaItems.length > 0) {
          bodyParts.push(
            block.mediaItems
              .map((item) => `![[${item.originalName || item.url}|${item.caption || item.alt}]]`)
              .join('\n')
          );
        }
        break;
      case 'table':
        if (block.tableRows && block.tableRows.length > 0) {
          const header = `| ${block.tableRows[0].join(' | ')} |`;
          const sep = `| ${block.tableRows[0].map(() => '---').join(' | ')} |`;
          const rest = block.tableRows
            .slice(1)
            .map((r) => `| ${r.join(' | ')} |`)
            .join('\n');
          bodyParts.push([header, sep, rest].filter(Boolean).join('\n'));
        }
        break;
      case 'ul':
        if (block.listItems && block.listItems.length > 0) {
          bodyParts.push(
            block.listItems
              .map((li) =>
                typeof li.checked === 'boolean'
                  ? `- [${li.checked ? 'x' : ' '}] ${li.text}`
                  : `- ${li.text}`
              )
              .join('\n')
          );
        } else {
          bodyParts.push(
            block.content
              .split('\n')
              .map((l) => `- ${l}`)
              .join('\n')
          );
        }
        break;
      case 'ol':
        if (block.listItems && block.listItems.length > 0) {
          bodyParts.push(block.listItems.map((li, idx) => `${idx + 1}. ${li.text}`).join('\n'));
        } else {
          bodyParts.push(
            block.content
              .split('\n')
              .map((l, idx) => `${idx + 1}. ${l}`)
              .join('\n')
          );
        }
        break;
      case 'divider':
        bodyParts.push('---');
        break;
      default:
        bodyParts.push(block.content);
        break;
    }
  }

  return `${yamlLines.join('\n')}\n${bodyParts.join('\n\n')}\n`;
}
