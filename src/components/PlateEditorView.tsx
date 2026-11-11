import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  Save,
  Eye,
  Edit3,
  Lock,
  Unlock,
  Plus,
  GripVertical,
  Trash2,
  Copy,
  ArrowUp,
  ArrowDown,
  AlignLeft,
  AlignJustify,
  Languages,
  Link2,
  Image as ImageIcon,
  Film,
  Grid,
  Table as TableIcon,
  Code,
  Sigma,
  GitBranch,
  BookOpen,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  CheckSquare,
  Square,
  Quote,
  Minus,
  CheckCircle2,
  Upload,
  FileCode,
  Users,
  ChevronDown,
  ChevronRight,
  Type,
  Sparkles,
  Info,
  AlertTriangle,
  Lightbulb,
  MoreHorizontal,
  Hash,
  Keyboard,
  Bug,
} from 'lucide-react';
import type {
  CalloutVariant,
  FieldDefinition,
  MediaAlignment,
  MediaAssetRecord,
  MediaGroupItem,
  PlateBlock,
  PlateBlockType,
  PostFieldValueMap,
  PostRecord,
  TagRecord,
  TextDirection,
  UserRecord,
} from '../types/folio';
import { BlockRenderer, renderInlineObsidianContent } from './BlockRenderer';
import { MediaGroupGrid, ImageWithFallback } from './MediaGroupAndLightbox';
import { KnowledgeGraphView } from './KnowledgeGraphView';
import { blocksToObsidianMarkdown, parseObsidianMarkdown } from '../lib/obsidianParser';
import { apiFetch, uploadMediaFileToMinio, isVideoMedia, formatBytes } from '../lib/utils';

interface PlateEditorViewProps {
  post: PostRecord;
  allPosts: PostRecord[];
  fieldDefinitions: FieldDefinition[];
  availableTags: TagRecord[];
  currentUser: UserRecord;
  onBackToDashboard: () => void;
  onPostUpdated: (updated: PostRecord) => void;
  onNavigatePost: (postId: string) => void;
}

interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  shortcut: string;
  category: 'بلوک‌های متنی' | 'رسانه و شبکه‌ها' | 'ابزارهای ابسیدین و پژوهشی';
  icon: React.ComponentType<{ className?: string }>;
  action: (blockIndex: number) => void;
}

const CALLOUT_VARIANTS: {
  variant: CalloutVariant;
  label: string;
  description: string;
}[] = [
  { variant: 'note', label: '[!NOTE]', description: 'مشاهده آرشیوی یا یادداشت پژوهشی' },
  { variant: 'tip', label: '[!TIP]', description: 'توصیه کاربردی یا راهکار تحریریه' },
  { variant: 'info', label: '[!INFO]', description: 'اطلاعات و ارجاع زمینه‌ای سند' },
  { variant: 'success', label: '[!SUCCESS]', description: 'نتیجه تأییدشده یا دستاورد کارگاهی' },
  { variant: 'warning', label: '[!WARNING]', description: 'هشدار یا نکته مهم احتیاطی' },
  { variant: 'danger', label: '[!DANGER]', description: 'خطای اساسی یا محدودیت تاریخی' },
  { variant: 'quote', label: '[!QUOTE]', description: 'نقل‌قول مستند با ذکر منبع' },
  { variant: 'example', label: '[!EXAMPLE]', description: 'مطالعه موردی یا نمونه عینی' },
  { variant: 'bug', label: '[!BUG]', description: 'نقص فنی یا مورد نیازمند بازنگری' },
];

/**
 * Auto-resizing borderless textarea that feels like a continuous document line
 */
const AutoResizeTextarea: React.FC<{
  value: string;
  onChange: (val: string, e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onSelect?: (e: React.SyntheticEvent<HTMLTextAreaElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
  dir?: 'ltr' | 'rtl';
  disabled?: boolean;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
}> = ({
  value,
  onChange,
  onKeyDown,
  onSelect,
  onFocus,
  onBlur,
  placeholder,
  className = '',
  dir = 'ltr',
  disabled = false,
  inputRef,
}) => {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);

  const adjustHeight = useCallback(() => {
    const el = internalRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(28, el.scrollHeight)}px`;
  }, []);

  useEffect(() => {
    adjustHeight();
  }, [value, adjustHeight]);

  useEffect(() => {
    window.addEventListener('resize', adjustHeight);
    return () => window.removeEventListener('resize', adjustHeight);
  }, [adjustHeight]);

  return (
    <textarea
      ref={(el) => {
        internalRef.current = el;
        if (inputRef) inputRef(el);
      }}
      rows={1}
      dir={dir}
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value, e)}
      onKeyDown={onKeyDown}
      onSelect={onSelect}
      onFocus={onFocus}
      onBlur={onBlur}
      placeholder={placeholder}
      className={`w-full bg-transparent border-0 focus:outline-none focus:ring-0 resize-none overflow-hidden p-0 m-0 ${className}`}
    />
  );
};

export const PlateEditorView: React.FC<PlateEditorViewProps> = ({
  post,
  allPosts,
  fieldDefinitions,
  availableTags,
  currentUser,
  onBackToDashboard,
  onPostUpdated,
  onNavigatePost,
}) => {
  const [title, setTitle] = useState(post.title);
  const [coverImage, setCoverImage] = useState<string>(post.coverImage || '');
  const [status, setStatus] = useState<'DRAFT' | 'RELEASED'>(post.status);
  const [direction, setDirection] = useState<TextDirection>(post.direction || 'LTR');
  const [justifyParagraphs, setJustifyParagraphs] = useState<boolean>(post.justifyParagraphs);
  const [blocks, setBlocks] = useState<PlateBlock[]>(
    post.contentBlocks && post.contentBlocks.length > 0
      ? post.contentBlocks
      : [{ id: `blk-${Date.now()}`, type: 'paragraph', content: '', direction: 'LTR' }]
  );
  const [fields, setFields] = useState<PostFieldValueMap>(
    post.fields || { description: '' }
  );
  const [selectedTags, setSelectedTags] = useState<string[]>(post.tags || []);

  // Notion-Style Collapsible Properties Header state
  const [propertiesExpanded, setPropertiesExpanded] = useState<boolean>(false);

  // Header "More" (⋯) Viewing Options Menu & Shortcuts Guide state
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false);
  const [shortcutsGuideOpen, setShortcutsGuideOpen] = useState<boolean>(false);

  // View modes: 'write' (Fluid Notion/Obsidian Canvas), 'preview' (Reader View), 'markdown' (Raw .md)
  const [editorMode, setEditorMode] = useState<'write' | 'preview' | 'markdown'>('write');
  const [rawMdDraft, setRawMdDraft] = useState<string>(post.rawMarkdown || '');

  // Focus & Selection Tracking for Fluid Document Feel
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(
    post.contentBlocks?.[0]?.id || null
  );
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  const [gutterMenuBlockId, setGutterMenuBlockId] = useState<string | null>(null);
  const [selectionRange, setSelectionRange] = useState<{
    blockId: string;
    start: number;
    end: number;
    text: string;
  } | null>(null);

  // Refs to focus any block input programmatically
  const blockInputRefs = useRef<Record<string, HTMLTextAreaElement | HTMLInputElement | null>>({});
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);

  // 1. Slash Command (`/`) Popover State
  const [slashMenuState, setSlashMenuState] = useState<{
    blockId: string;
    blockIndex: number;
    query: string;
    selectedIndex: number;
  } | null>(null);

  // 2. WikiLink (`[[`) Autocomplete Popover State
  const [wikiMenuState, setWikiMenuState] = useState<{
    blockId: string;
    query: string;
    selectedIndex: number;
  } | null>(null);

  // 3. Obsidian Media Embed (`![[`) Autocomplete & Upload Popover State
  const [embedMenuState, setEmbedMenuState] = useState<{
    blockId: string;
    blockIndex: number;
    query: string;
    selectedIndex: number;
  } | null>(null);

  // 4. Obsidian Hashtag (`#tag`) Autocomplete Popover State
  const [tagMenuState, setTagMenuState] = useState<{
    blockId: string;
    query: string;
    selectedIndex: number;
  } | null>(null);

  // 5. Obsidian Callout (`> [!`) Variant Picker Popover State
  const [calloutMenuState, setCalloutMenuState] = useState<{
    blockId: string;
    query: string;
    selectedIndex: number;
  } | null>(null);

  // Auto-save & Concurrency Lock State
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'locked'>('saved');
  const [lastSavedTime, setLastSavedTime] = useState<string>(
    new Date(post.updatedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  );
  const [lockHolder, setLockHolder] = useState(post.lock);
  const [isLockedByOther, setIsLockedByOther] = useState<boolean>(
    Boolean(post.lock && post.lock.userId !== currentUser.id)
  );

  // MinIO Media Picker / Upload Modal State
  const [mediaModalOpen, setMediaModalOpen] = useState<boolean>(false);
  const [mediaModalTarget, setMediaModalTarget] = useState<
    | { mode: 'cover' }
    | { mode: 'single-block'; blockId: string }
    | { mode: 'media-group'; blockId: string }
    | { mode: 'new-media-group'; afterIndex: number }
    | { mode: 'inline-embed'; blockId: string; blockIndex: number }
    | null
  >(null);
  const [vaultAssets, setVaultAssets] = useState<MediaAssetRecord[]>([]);
  const [selectedForGroup, setSelectedForGroup] = useState<string[]>([]);
  const [isUploadingMedia, setIsUploadingMedia] = useState<boolean>(false);
  const fileUploadInputRef = useRef<HTMLInputElement | null>(null);

  // Load MinIO Vault Assets on mount so `![[` autocomplete and inline embeds work immediately
  const refreshVaultAssets = useCallback(async () => {
    try {
      const res = await apiFetch('/api/files');
      if (res.ok) {
        const data = await res.json();
        setVaultAssets(data.files || []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refreshVaultAssets();
  }, [refreshVaultAssets]);

  // Helper to focus a specific block at start or end
  const focusBlock = useCallback((blockId: string, cursorPos: 'start' | 'end' | number = 'end') => {
    setFocusedBlockId(blockId);
    requestAnimationFrame(() => {
      const el = blockInputRefs.current[blockId];
      if (el) {
        el.focus();
        const len = el.value.length;
        const pos = cursorPos === 'start' ? 0 : cursorPos === 'end' ? len : cursorPos;
        try {
          el.setSelectionRange(pos, pos);
        } catch {
          // ignore
        }
      }
    });
  }, []);

  // 1. Acquire / Heartbeat Document Lock on Mount
  const acquireOrHeartbeatLock = useCallback(
    async (force = false) => {
      try {
        const res = await apiFetch(`/api/posts/${post.id}/lock`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force }),
        });
        const data = await res.json();
        if (res.status === 423 || !data.acquired) {
          setLockHolder(data.lock);
          setIsLockedByOther(true);
          setSaveState('locked');
        } else {
          setLockHolder(data.lock);
          setIsLockedByOther(false);
          setSaveState('saved');
        }
      } catch {
        // Ignore transient network errors
      }
    },
    [post.id]
  );

  useEffect(() => {
    acquireOrHeartbeatLock(false);
    const interval = setInterval(() => {
      if (!isLockedByOther) {
        acquireOrHeartbeatLock(false);
      }
    }, 15000);

    return () => {
      clearInterval(interval);
      apiFetch(`/api/posts/${post.id}/lock`, { method: 'DELETE' }).catch(() => {});
    };
  }, [post.id, isLockedByOther, acquireOrHeartbeatLock]);

  // 2. Debounced Auto-Save whenever content, title, fields, or formatting changes
  const isFirstRender = useRef(true);
  const saveChanges = useCallback(
    async (forceTakeover = false) => {
      if (isLockedByOther && !forceTakeover) return;
      setSaveState('saving');
      const syncedMarkdown = blocksToObsidianMarkdown(title, blocks, fields, selectedTags);
      setRawMdDraft(syncedMarkdown);

      const mediaAssetLinks: {
        mediaAssetId?: string;
        url?: string;
        usageContext: string;
        caption?: string;
      }[] = [];
      if (coverImage) {
        mediaAssetLinks.push({ url: coverImage, usageContext: 'cover', caption: title });
      }
      for (const blk of blocks) {
        if (blk.type === 'media' && blk.mediaUrl) {
          mediaAssetLinks.push({
            mediaAssetId: blk.mediaAssetId,
            url: blk.mediaUrl,
            usageContext: 'inline-figure',
            caption: blk.mediaCaption,
          });
        }
        if (blk.type === 'media-group' && blk.mediaItems) {
          for (const item of blk.mediaItems) {
            mediaAssetLinks.push({
              mediaAssetId: item.mediaAssetId,
              url: item.url,
              usageContext: 'media-group',
              caption: item.caption,
            });
          }
        }
      }

      try {
        const res = await apiFetch(`/api/posts/${post.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            coverImage: coverImage || null,
            status,
            direction,
            justifyParagraphs,
            contentBlocks: blocks,
            rawMarkdown: syncedMarkdown,
            fields,
            tags: selectedTags,
            mediaAssetLinks,
            forceTakeover,
          }),
        });
        if (res.status === 423) {
          const errData = await res.json();
          setLockHolder(errData.lock);
          setIsLockedByOther(true);
          setSaveState('locked');
          return;
        }
        if (res.ok) {
          const data = await res.json();
          onPostUpdated(data.post);
          setSaveState('saved');
          setLastSavedTime(
            new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          );
        }
      } catch {
        setSaveState('unsaved');
      }
    },
    [
      isLockedByOther,
      title,
      blocks,
      fields,
      selectedTags,
      coverImage,
      status,
      direction,
      justifyParagraphs,
      post.id,
      onPostUpdated,
    ]
  );

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (isLockedByOther) return;
    setSaveState('unsaved');
    const timer = setTimeout(() => {
      saveChanges(false);
    }, 900);
    return () => clearTimeout(timer);
  }, [
    title,
    coverImage,
    status,
    direction,
    justifyParagraphs,
    blocks,
    fields,
    selectedTags,
    isLockedByOther,
    saveChanges,
  ]);

  const handleSimulatePeerLock = async () => {
    const res = await apiFetch(`/api/posts/${post.id}/simulate-peer-lock`, {
      method: 'POST',
    });
    if (res.ok) {
      const data = await res.json();
      setLockHolder(data.lock);
      setIsLockedByOther(true);
      setSaveState('locked');
    }
  };

  const handleForceTakeover = async () => {
    await acquireOrHeartbeatLock(true);
    await saveChanges(true);
  };

  // ============================================================================
  // 3. FLUID BLOCK MUTATION, AUTOFORMAT & SLASH COMMAND ENGINE
  // ============================================================================
  const updateBlock = useCallback(
    (id: string, patch: Partial<PlateBlock>) => {
      if (isLockedByOther) return;
      setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    },
    [isLockedByOther]
  );

  const openMediaVaultModal = async (
    target:
      | { mode: 'cover' }
      | { mode: 'single-block'; blockId: string }
      | { mode: 'media-group'; blockId: string }
      | { mode: 'new-media-group'; afterIndex: number }
      | { mode: 'inline-embed'; blockId: string; blockIndex: number }
  ) => {
    setMediaModalTarget(target);
    setSelectedForGroup([]);
    setMediaModalOpen(true);
    await refreshVaultAssets();
  };

  const closeAllAutocompleteMenus = useCallback(() => {
    setSlashMenuState(null);
    setWikiMenuState(null);
    setEmbedMenuState(null);
    setTagMenuState(null);
    setCalloutMenuState(null);
  }, []);

  const transformOrInsertBlock = useCallback(
    (index: number, type: PlateBlockType, extraPatch: Partial<PlateBlock> = {}) => {
      if (isLockedByOther) return;
      const targetBlock = blocks[index];
      if (!targetBlock) return;

      // Strip any trailing `/command` text from the current block content
      const cleanedContent = targetBlock.content.replace(/(?:^|\s)\/[a-zA-Z0-9_-]*$/, '').trim();

      if (!cleanedContent && targetBlock.type === 'paragraph') {
        const patched: PlateBlock = {
          ...targetBlock,
          type,
          content:
            type === 'math'
              ? 'RT_{60} = \\frac{0.161 \\cdot V}{S \\cdot \\alpha}'
              : type === 'mermaid'
              ? 'graph LR\n  A[Obsidian Vault] -->|SHA-256| B(MinIO Storage)\n  B --> C[4-Cell Media Grid]'
              : type === 'callout'
              ? 'Write your archival observation or note here...'
              : '',
          calloutVariant: type === 'callout' ? 'note' : undefined,
          calloutTitle: type === 'callout' ? 'Archival Note' : undefined,
          tableRows:
            type === 'table'
              ? [
                  ['Material', 'Origin', 'Specification'],
                  ['Honed Travertine', 'Tivoli Quarry', '62% Reflectance'],
                  ['Cotton Rag Paper', '300gsm Unbuffered', 'ISO-11799'],
                ]
              : undefined,
          listItems:
            type === 'ul' || type === 'ol'
              ? [{ text: '', checked: extraPatch.listItems?.[0]?.checked }]
              : undefined,
          mediaUrl:
            type === 'media'
              ? '/src/assets/images/editorial_ceramic_studio_1794299348172.jpg'
              : undefined,
          mediaCaption: type === 'media' ? 'Fig. 1 — Archival study plate' : undefined,
          mediaWidth: type === 'media' ? 90 : undefined,
          mediaAlign: type === 'media' ? 'center' : undefined,
          ...extraPatch,
        };

        setBlocks((prev) => {
          const next = [...prev];
          next[index] = patched;
          if (type === 'divider' && index === next.length - 1) {
            const afterId = `blk-${Math.random().toString(36).slice(2, 8)}`;
            next.push({ id: afterId, type: 'paragraph', content: '', direction });
            setTimeout(() => focusBlock(afterId, 'start'), 10);
          }
          return next;
        });
        closeAllAutocompleteMenus();
        if (type === 'media') {
          openMediaVaultModal({ mode: 'single-block', blockId: targetBlock.id });
        } else if (type !== 'divider') {
          setTimeout(() => focusBlock(targetBlock.id, 'end'), 10);
        }
      } else {
        const newId = `blk-${Math.random().toString(36).slice(2, 8)}`;
        const newBlock: PlateBlock = {
          id: newId,
          type,
          content:
            type === 'math'
              ? 'RT_{60} = \\frac{0.161 \\cdot V}{S \\cdot \\alpha}'
              : type === 'mermaid'
              ? 'graph LR\n  A[Obsidian Vault] -->|SHA-256| B(MinIO Storage)\n  B --> C[4-Cell Media Grid]'
              : type === 'callout'
              ? 'Write your archival observation or note here...'
              : '',
          direction,
          calloutVariant: type === 'callout' ? 'note' : undefined,
          calloutTitle: type === 'callout' ? 'Archival Note' : undefined,
          tableRows:
            type === 'table'
              ? [
                  ['Material', 'Origin', 'Specification'],
                  ['Honed Travertine', 'Tivoli Quarry', '62% Reflectance'],
                  ['Cotton Rag Paper', '300gsm Unbuffered', 'ISO-11799'],
                ]
              : undefined,
          listItems:
            type === 'ul' || type === 'ol'
              ? [{ text: '', checked: extraPatch.listItems?.[0]?.checked }]
              : undefined,
          mediaUrl:
            type === 'media'
              ? '/src/assets/images/editorial_ceramic_studio_1794299348172.jpg'
              : undefined,
          mediaCaption: type === 'media' ? 'Fig. 1 — Archival study plate' : undefined,
          mediaWidth: type === 'media' ? 90 : undefined,
          mediaAlign: type === 'media' ? 'center' : undefined,
          ...extraPatch,
        };

        setBlocks((prev) => {
          const next = [...prev];
          next[index] = { ...next[index], content: cleanedContent };
          next.splice(index + 1, 0, newBlock);
          return next;
        });
        closeAllAutocompleteMenus();
        if (type === 'media') {
          openMediaVaultModal({ mode: 'single-block', blockId: newId });
        } else {
          setTimeout(() => focusBlock(newId, 'start'), 10);
        }
      }
    },
    [blocks, closeAllAutocompleteMenus, direction, focusBlock, isLockedByOther]
  );

  // Define Notion + Obsidian Slash Commands (`/`)
  const slashCommands: SlashCommandItem[] = [
    {
      id: 'paragraph',
      label: 'پاراگراف متن',
      description: 'متن نگارش بدنه و روایت تاریخی',
      shortcut: 'p',
      category: 'بلوک‌های متنی',
      icon: Type,
      action: (idx) => transformOrInsertBlock(idx, 'paragraph'),
    },
    {
      id: 'h1',
      label: 'تیتر بزرگ (H1)',
      description: 'عنوان اصلی فصل یا بخش',
      shortcut: '# ',
      category: 'بلوک‌های متنی',
      icon: Heading1,
      action: (idx) => transformOrInsertBlock(idx, 'h1'),
    },
    {
      id: 'h2',
      label: 'تیتر بخش (H2)',
      description: 'عنوان متوسط همراه با خط زیرین ظریف',
      shortcut: '## ',
      category: 'بلوک‌های متنی',
      icon: Heading2,
      action: (idx) => transformOrInsertBlock(idx, 'h2'),
    },
    {
      id: 'h3',
      label: 'زیرتیتر (H3)',
      description: 'عنوان فرعی بندها و موضوعات',
      shortcut: '### ',
      category: 'بلوک‌های متنی',
      icon: Heading3,
      action: (idx) => transformOrInsertBlock(idx, 'h3'),
    },
    {
      id: 'h4',
      label: 'عنوان کوچک (H4)',
      description: 'زیرعنوان کوچک و فرعی',
      shortcut: '#### ',
      category: 'بلوک‌های متنی',
      icon: Heading3,
      action: (idx) => transformOrInsertBlock(idx, 'h4'),
    },
    {
      id: 'ul',
      label: 'فهرست نشانه‌دار',
      description: 'موارد و نکات بدون ترتیب مشخص',
      shortcut: '- ',
      category: 'بلوک‌های متنی',
      icon: List,
      action: (idx) => transformOrInsertBlock(idx, 'ul'),
    },
    {
      id: 'todo',
      label: 'فهرست وظایف و چک‌لیست',
      description: 'چک‌لیست پژوهشی با امکان ثبت انجام کار',
      shortcut: '- [ ] ',
      category: 'بلوک‌های متنی',
      icon: CheckSquare,
      action: (idx) =>
        transformOrInsertBlock(idx, 'ul', {
          listItems: [{ text: '', checked: false }],
        }),
    },
    {
      id: 'ol',
      label: 'فهرست شماره‌دار',
      description: 'فهرست ترتیبی با ارقام منظم',
      shortcut: '1. ',
      category: 'بلوک‌های متنی',
      icon: ListOrdered,
      action: (idx) => transformOrInsertBlock(idx, 'ol'),
    },
    {
      id: 'blockquote',
      label: 'نقل‌قول برجسته',
      description: 'نقل‌قول تحریریه با قلم درشت و خط کناری',
      shortcut: '> ',
      category: 'بلوک‌های متنی',
      icon: Quote,
      action: (idx) => transformOrInsertBlock(idx, 'blockquote'),
    },
    {
      id: 'divider',
      label: 'جداکننده افقی بخش‌ها',
      description: 'خط افقی ظریف میان بندها و گفتارها',
      shortcut: '---',
      category: 'بلوک‌های متنی',
      icon: Minus,
      action: (idx) => transformOrInsertBlock(idx, 'divider'),
    },
    {
      id: 'media-group',
      label: 'نگارخانه چندرسانه‌ای (شبکه ۴بخشی)',
      description: 'ترکیب خودکار تصاویر با نمایش +N و لایت‌باکس',
      shortcut: '/grid',
      category: 'رسانه و شبکه‌ها',
      icon: Grid,
      action: (idx) => {
        closeAllAutocompleteMenus();
        openMediaVaultModal({ mode: 'new-media-group', afterIndex: idx });
      },
    },
    {
      id: 'media',
      label: 'تصویر یا ویدیوی تکی',
      description: 'بارگذاری یا انتخاب از مخزن اسناد MinIO',
      shortcut: '![[',
      category: 'رسانه و شبکه‌ها',
      icon: Film,
      action: (idx) => transformOrInsertBlock(idx, 'media'),
    },
    {
      id: 'callout',
      label: 'کادر یادداشت ابسیدین (Callout)',
      description: 'کادر تأکیدی ([!NOTE]، [!TIP]، [!WARNING]، [!EXAMPLE])',
      shortcut: '> [!note]',
      category: 'ابزارهای ابسیدین و پژوهشی',
      icon: BookOpen,
      action: (idx) => transformOrInsertBlock(idx, 'callout'),
    },
    {
      id: 'wikilink',
      label: 'پیوند ویکی‌لینک به رساله دیگر',
      description: 'ارجاع به اثر دیگر با کارت پیش‌نمایش شناور',
      shortcut: '[[',
      category: 'ابزارهای ابسیدین و پژوهشی',
      icon: Link2,
      action: (idx) => {
        const blk = blocks[idx];
        if (!blk) return;
        closeAllAutocompleteMenus();
        setWikiMenuState({ blockId: blk.id, query: '', selectedIndex: 0 });
      },
    },
    {
      id: 'table',
      label: 'جدول داده‌های آرشیوی',
      description: 'سطرها و ستون‌های منظم داده‌های تطبیقی',
      shortcut: '| col |',
      category: 'ابزارهای ابسیدین و پژوهشی',
      icon: TableIcon,
      action: (idx) => transformOrInsertBlock(idx, 'table'),
    },
    {
      id: 'math',
      label: 'فرمول ریاضی KaTeX',
      description: 'نمایش معادلات ریاضی و روابط هندسی',
      shortcut: '$$',
      category: 'ابزارهای ابسیدین و پژوهشی',
      icon: Sigma,
      action: (idx) => transformOrInsertBlock(idx, 'math'),
    },
    {
      id: 'mermaid',
      label: 'نمودار ساختاری Mermaid',
      description: 'رسم فلوچارت، روابط و دیاگرام برداری',
      shortcut: '```mermaid',
      category: 'ابزارهای ابسیدین و پژوهشی',
      icon: GitBranch,
      action: (idx) => transformOrInsertBlock(idx, 'mermaid'),
    },
    {
      id: 'code',
      label: 'قطعه کد و اسکریپت',
      description: 'کادر تک‌فاصله برای ساختارها و اسناد فنی',
      shortcut: '```',
      category: 'ابزارهای ابسیدین و پژوهشی',
      icon: Code,
      action: (idx) => transformOrInsertBlock(idx, 'code'),
    },
  ];

  const filteredSlashCommands = slashMenuState
    ? slashCommands.filter(
        (cmd) =>
          cmd.label.toLowerCase().includes(slashMenuState.query.toLowerCase()) ||
          cmd.id.toLowerCase().includes(slashMenuState.query.toLowerCase()) ||
          cmd.description.toLowerCase().includes(slashMenuState.query.toLowerCase())
      )
    : [];

  const filteredWikiPosts = wikiMenuState
    ? allPosts.filter(
        (p) =>
          p.id !== post.id &&
          (p.title.toLowerCase().includes(wikiMenuState.query.toLowerCase()) ||
            p.slug.toLowerCase().includes(wikiMenuState.query.toLowerCase()))
      )
    : [];

  const filteredEmbedAssets = embedMenuState
    ? vaultAssets.filter((a) =>
        a.originalName.toLowerCase().includes(embedMenuState.query.toLowerCase())
      )
    : [];

  const filteredTags = tagMenuState
    ? availableTags.filter((t) =>
        t.name.toLowerCase().includes(tagMenuState.query.toLowerCase())
      )
    : [];

  const filteredCalloutVariants = calloutMenuState
    ? CALLOUT_VARIANTS.filter(
        (c) =>
          c.variant.includes(calloutMenuState.query.toLowerCase()) ||
          c.description.toLowerCase().includes(calloutMenuState.query.toLowerCase())
      )
    : [];

  // Handle text input changes with Full Live Markdown Autoformatting + Obsidian Keyboard Triggers
  const handleBlockTextChange = (block: PlateBlock, index: number, val: string) => {
    if (isLockedByOther) return;

    // 1. Live Markdown Autoformat on Space / Line triggers
    if (
      block.type === 'paragraph' ||
      block.type === 'h1' ||
      block.type === 'h2' ||
      block.type === 'h3' ||
      block.type === 'h4' ||
      block.type === 'h5' ||
      block.type === 'h6'
    ) {
      if (val.startsWith('###### ')) {
        updateBlock(block.id, { type: 'h6', content: val.slice(7) });
        return;
      }
      if (val.startsWith('##### ')) {
        updateBlock(block.id, { type: 'h5', content: val.slice(6) });
        return;
      }
      if (val.startsWith('#### ')) {
        updateBlock(block.id, { type: 'h4', content: val.slice(5) });
        return;
      }
      if (val.startsWith('### ')) {
        updateBlock(block.id, { type: 'h3', content: val.slice(4) });
        return;
      }
      if (val.startsWith('## ')) {
        updateBlock(block.id, { type: 'h2', content: val.slice(3) });
        return;
      }
      if (val.startsWith('# ')) {
        updateBlock(block.id, { type: 'h1', content: val.slice(2) });
        return;
      }
    }

    if (block.type === 'paragraph') {
      // Callout autoformat: > [!note] Title
      if (/^>\s*\[!([a-zA-Z]+)\][-+]?\s/.test(val)) {
        const m = val.match(/^>\s*\[!([a-zA-Z]+)\][-+]?\s(.*)$/);
        const rawType = (m?.[1] || 'note').toLowerCase();
        const rest = m?.[2] || '';
        const validVariants: CalloutVariant[] = [
          'note',
          'info',
          'tip',
          'success',
          'warning',
          'danger',
          'quote',
          'example',
          'bug',
        ];
        updateBlock(block.id, {
          type: 'callout',
          calloutVariant: validVariants.includes(rawType as CalloutVariant)
            ? (rawType as CalloutVariant)
            : 'note',
          calloutTitle: rest || rawType.charAt(0).toUpperCase() + rawType.slice(1),
          content: '',
        });
        closeAllAutocompleteMenus();
        return;
      }

      // Blockquote autoformat: > text (only if not typing > [!)
      if (val.startsWith('> ') && !val.startsWith('> [')) {
        updateBlock(block.id, { type: 'blockquote', content: val.slice(2) });
        return;
      }

      // Task Checklist autoformat: - [ ] , * [ ] , [] , [x]
      if (/^(?:[-*+]\s+)?\[([ xX])?\]\s/.test(val)) {
        const m = val.match(/^(?:[-*+]\s+)?\[([ xX])?\]\s(.*)$/);
        const checked = (m?.[1] || '').toLowerCase() === 'x';
        const rest = m?.[2] || '';
        updateBlock(block.id, {
          type: 'ul',
          listItems: [{ text: rest, checked }],
          content: rest,
        });
        return;
      }

      // Bullet list autoformat: - , * , +
      if ((val.startsWith('- ') || val.startsWith('* ') || val.startsWith('+ ')) && !val.startsWith('- [')) {
        updateBlock(block.id, {
          type: 'ul',
          listItems: [{ text: val.slice(2) }],
          content: val.slice(2),
        });
        return;
      }

      // Numbered list autoformat: 1.
      if (/^\d+\.\s/.test(val)) {
        const rest = val.replace(/^\d+\.\s/, '');
        updateBlock(block.id, {
          type: 'ol',
          listItems: [{ text: rest }],
          content: rest,
        });
        return;
      }

      // Horizontal Rule: --- or *** or ___
      if (val.trim() === '---' || val.trim() === '***' || val.trim() === '___') {
        transformOrInsertBlock(index, 'divider');
        return;
      }

      // Math Block: $$
      if (val.trim() === '$$') {
        transformOrInsertBlock(index, 'math');
        return;
      }

      // Mermaid Diagram: ```mermaid
      if (val.trim() === '```mermaid') {
        transformOrInsertBlock(index, 'mermaid');
        return;
      }

      // Code Block: ```lang or ~~~
      if (/^(?:```|~~~)[a-zA-Z0-9_-]*\s$/.test(val) || val.trim() === '```' || val.trim() === '~~~') {
        const lang = val.trim().slice(3).trim() || 'typescript';
        transformOrInsertBlock(index, 'code', { language: lang });
        return;
      }

      // Markdown Table row trigger: | Header 1 | Header 2 |
      if (/^\|.+\|.+\|\s*$/.test(val.trim())) {
        const headers = val
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());
        if (headers.length >= 2) {
          transformOrInsertBlock(index, 'table', {
            tableRows: [headers, Array(headers.length).fill('')],
          });
          return;
        }
      }
    }

    updateBlock(block.id, { content: val });

    // ============================================================================
    // 2. OBSIDIAN & NOTION KEYBOARD TRIGGERS DETECTION
    // ============================================================================

    // Trigger A: `> [!` Callout Variant Autocomplete
    const calloutMatch = val.match(/^>\s*\[!([a-zA-Z]*)$/);
    if (calloutMatch) {
      setCalloutMenuState({
        blockId: block.id,
        query: calloutMatch[1] || '',
        selectedIndex: 0,
      });
      setSlashMenuState(null);
      setWikiMenuState(null);
      setEmbedMenuState(null);
      setTagMenuState(null);
      return;
    } else if (calloutMenuState?.blockId === block.id) {
      setCalloutMenuState(null);
    }

    // Trigger B: `![[` Obsidian Media Embed Autocomplete & Upload
    const embedMatch = val.match(/!\[\[([^\]]*)$/);
    if (embedMatch) {
      setEmbedMenuState({
        blockId: block.id,
        blockIndex: index,
        query: embedMatch[1] || '',
        selectedIndex: 0,
      });
      setWikiMenuState(null);
      setSlashMenuState(null);
      setTagMenuState(null);
      return;
    } else if (embedMenuState?.blockId === block.id) {
      setEmbedMenuState(null);
    }

    // Trigger C: `[[` WikiLink Document Autocomplete (when NOT preceded by `!`)
    const wikiMatch = val.match(/(?:^|[^!])\[\[([^\]]*)$/);
    if (wikiMatch) {
      setWikiMenuState({
        blockId: block.id,
        query: wikiMatch[1] || '',
        selectedIndex: 0,
      });
      setSlashMenuState(null);
      setEmbedMenuState(null);
      setTagMenuState(null);
      return;
    } else if (wikiMenuState?.blockId === block.id) {
      setWikiMenuState(null);
    }

    // Trigger D: `/` Slash Command Menu
    const slashMatch = val.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
    if (slashMatch) {
      setSlashMenuState({
        blockId: block.id,
        blockIndex: index,
        query: slashMatch[1] || '',
        selectedIndex: 0,
      });
      setTagMenuState(null);
      return;
    } else if (slashMenuState?.blockId === block.id) {
      setSlashMenuState(null);
    }

    // Trigger E: `#tag` Obsidian Hashtag Autocomplete (when typing #word without space)
    const tagMatch = val.match(/(?:^|\s)#([A-Za-z0-9_/-]+)$/);
    if (tagMatch) {
      setTagMenuState({
        blockId: block.id,
        query: tagMatch[1] || '',
        selectedIndex: 0,
      });
      return;
    } else if (tagMenuState?.blockId === block.id) {
      setTagMenuState(null);
    }
  };

  // Handle Enter, Backspace, ArrowUp, ArrowDown, and Full Markdown Keyboard Shortcuts
  const handleBlockKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    block: PlateBlock,
    index: number
  ) => {
    if (isLockedByOther) return;

    // 1. Callout Variant Picker Menu (`> [!`)
    if (calloutMenuState && calloutMenuState.blockId === block.id) {
      const total = Math.max(1, filteredCalloutVariants.length);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setCalloutMenuState((prev) =>
          prev ? { ...prev, selectedIndex: (prev.selectedIndex + 1) % total } : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setCalloutMenuState((prev) =>
          prev ? { ...prev, selectedIndex: (prev.selectedIndex - 1 + total) % total } : null
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = filteredCalloutVariants[calloutMenuState.selectedIndex];
        if (chosen) {
          updateBlock(block.id, {
            type: 'callout',
            calloutVariant: chosen.variant,
            calloutTitle: chosen.variant.charAt(0).toUpperCase() + chosen.variant.slice(1),
            content: '',
          });
        }
        setCalloutMenuState(null);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setCalloutMenuState(null);
        return;
      }
    }

    // 2. Media Embed (`![[`) Autocomplete Menu
    if (embedMenuState && embedMenuState.blockId === block.id) {
      // Index 0 is "Upload Image / Video from Computer...", followed by filteredEmbedAssets
      const totalOptions = 1 + filteredEmbedAssets.length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setEmbedMenuState((prev) =>
          prev ? { ...prev, selectedIndex: (prev.selectedIndex + 1) % totalOptions } : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setEmbedMenuState((prev) =>
          prev
            ? { ...prev, selectedIndex: (prev.selectedIndex - 1 + totalOptions) % totalOptions }
            : null
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        if (embedMenuState.selectedIndex === 0) {
          // Open file picker for direct upload & embed
          const targetBlkId = block.id;
          const targetIdx = index;
          setEmbedMenuState(null);
          openMediaVaultModal({
            mode: 'inline-embed',
            blockId: targetBlkId,
            blockIndex: targetIdx,
          });
        } else {
          const chosenAsset = filteredEmbedAssets[embedMenuState.selectedIndex - 1];
          if (chosenAsset) {
            insertMediaEmbedIntoBlock(block.id, index, chosenAsset);
          }
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setEmbedMenuState(null);
        return;
      }
    }

    // 3. Slash Menu (`/`)
    if (slashMenuState && slashMenuState.blockId === block.id) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashMenuState((prev) =>
          prev
            ? {
                ...prev,
                selectedIndex:
                  filteredSlashCommands.length > 0
                    ? (prev.selectedIndex + 1) % filteredSlashCommands.length
                    : 0,
              }
            : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashMenuState((prev) =>
          prev
            ? {
                ...prev,
                selectedIndex:
                  filteredSlashCommands.length > 0
                    ? (prev.selectedIndex - 1 + filteredSlashCommands.length) %
                      filteredSlashCommands.length
                    : 0,
              }
            : null
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = filteredSlashCommands[slashMenuState.selectedIndex];
        if (chosen) {
          chosen.action(index);
        } else {
          setSlashMenuState(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashMenuState(null);
        return;
      }
    }

    // 4. WikiLink Autocomplete Menu (`[[`)
    if (wikiMenuState && wikiMenuState.blockId === block.id) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setWikiMenuState((prev) =>
          prev
            ? {
                ...prev,
                selectedIndex:
                  filteredWikiPosts.length > 0
                    ? (prev.selectedIndex + 1) % filteredWikiPosts.length
                    : 0,
              }
            : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setWikiMenuState((prev) =>
          prev
            ? {
                ...prev,
                selectedIndex:
                  filteredWikiPosts.length > 0
                    ? (prev.selectedIndex - 1 + filteredWikiPosts.length) %
                      filteredWikiPosts.length
                    : 0,
              }
            : null
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosenPost = filteredWikiPosts[wikiMenuState.selectedIndex];
        if (chosenPost) {
          insertWikiLinkIntoBlock(block.id, chosenPost);
        } else {
          setWikiMenuState(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setWikiMenuState(null);
        return;
      }
    }

    // 5. Hashtag (`#tag`) Autocomplete Menu
    if (tagMenuState && tagMenuState.blockId === block.id) {
      const total = Math.max(1, filteredTags.length);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setTagMenuState((prev) =>
          prev ? { ...prev, selectedIndex: (prev.selectedIndex + 1) % total } : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setTagMenuState((prev) =>
          prev ? { ...prev, selectedIndex: (prev.selectedIndex - 1 + total) % total } : null
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosenTag = filteredTags[tagMenuState.selectedIndex]?.name || tagMenuState.query;
        if (chosenTag) {
          insertHashtagIntoBlock(block.id, chosenTag);
        } else {
          setTagMenuState(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setTagMenuState(null);
        return;
      }
    }

    // 6. Full Markdown Keyboard Shortcuts:
    // Cmd/Ctrl+B (**bold**), Cmd/Ctrl+I (*italic*), Cmd/Ctrl+E (`code`),
    // Cmd/Ctrl+K ([link](url)), Cmd/Ctrl+M ($math$),
    // Cmd/Ctrl+Shift+S (~~strikethrough~~), Cmd/Ctrl+Shift+H (==highlight==)
    if (e.metaKey || e.ctrlKey) {
      const target = e.currentTarget;
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      const key = e.key.toLowerCase();

      if (e.shiftKey && key === 's') {
        e.preventDefault();
        wrapSelectionWithTokens(block.id, start, end, '~~');
        return;
      }
      if (e.shiftKey && key === 'h') {
        e.preventDefault();
        wrapSelectionWithTokens(block.id, start, end, '==');
        return;
      }
      if (!e.shiftKey && key === 'b') {
        e.preventDefault();
        wrapSelectionWithTokens(block.id, start, end, '**');
        return;
      }
      if (!e.shiftKey && key === 'i') {
        e.preventDefault();
        wrapSelectionWithTokens(block.id, start, end, '*');
        return;
      }
      if (!e.shiftKey && key === 'e') {
        e.preventDefault();
        wrapSelectionWithTokens(block.id, start, end, '`');
        return;
      }
      if (!e.shiftKey && key === 'm') {
        e.preventDefault();
        wrapSelectionWithTokens(block.id, start, end, '$');
        return;
      }
      if (!e.shiftKey && key === 'k') {
        e.preventDefault();
        const selected = block.content.slice(start, end) || 'link text';
        const before = block.content.slice(0, start);
        const after = block.content.slice(end);
        const replacement = `[${selected}](https://)`;
        updateBlock(block.id, { content: `${before}${replacement}${after}` });
        setTimeout(() => focusBlock(block.id, start + replacement.length - 1), 10);
        return;
      }
    }

    // 7. Enter Key: Split block at cursor and create new paragraph below
    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      (block.type === 'paragraph' ||
        block.type === 'h1' ||
        block.type === 'h2' ||
        block.type === 'h3' ||
        block.type === 'h4' ||
        block.type === 'h5' ||
        block.type === 'h6' ||
        block.type === 'blockquote')
    ) {
      e.preventDefault();
      const target = e.currentTarget;
      const cursor = target.selectionStart ?? block.content.length;
      const beforeText = block.content.slice(0, cursor);
      const afterText = block.content.slice(cursor);
      const newBlockId = `blk-${Math.random().toString(36).slice(2, 8)}`;

      setBlocks((prev) => {
        const next = [...prev];
        next[index] = { ...block, content: beforeText };
        next.splice(index + 1, 0, {
          id: newBlockId,
          type: 'paragraph',
          content: afterText,
          direction: block.direction || direction,
          justify: block.justify,
        });
        return next;
      });
      setTimeout(() => focusBlock(newBlockId, 'start'), 10);
      return;
    }

    // 8. Backspace at start of block: Convert non-paragraph to paragraph, or merge with previous block
    if (e.key === 'Backspace') {
      const target = e.currentTarget;
      const cursor = target.selectionStart ?? 0;
      const selEnd = target.selectionEnd ?? 0;
      if (cursor === 0 && selEnd === 0) {
        if (block.type !== 'paragraph') {
          e.preventDefault();
          updateBlock(block.id, { type: 'paragraph' });
          return;
        }
        if (index > 0) {
          e.preventDefault();
          const prevBlock = blocks[index - 1];
          if (
            prevBlock.type === 'paragraph' ||
            prevBlock.type === 'h1' ||
            prevBlock.type === 'h2' ||
            prevBlock.type === 'h3' ||
            prevBlock.type === 'h4' ||
            prevBlock.type === 'h5' ||
            prevBlock.type === 'h6' ||
            prevBlock.type === 'blockquote'
          ) {
            const joinPos = prevBlock.content.length;
            const mergedContent = prevBlock.content + block.content;
            setBlocks((prev) => {
              const next = [...prev];
              next[index - 1] = { ...prevBlock, content: mergedContent };
              next.splice(index, 1);
              return next;
            });
            setTimeout(() => focusBlock(prevBlock.id, joinPos), 10);
          } else if (!block.content) {
            setBlocks((prev) => prev.filter((_, i) => i !== index));
            setTimeout(() => focusBlock(prevBlock.id, 'end'), 10);
          }
          return;
        }
      }
    }

    // 9. ArrowUp at very start -> focus previous block
    if (e.key === 'ArrowUp') {
      const target = e.currentTarget;
      if ((target.selectionStart ?? 0) === 0 && index > 0) {
        e.preventDefault();
        focusBlock(blocks[index - 1].id, 'end');
      } else if ((target.selectionStart ?? 0) === 0 && index === 0) {
        e.preventDefault();
        titleInputRef.current?.focus();
      }
    }

    // 10. ArrowDown at very end -> focus next block
    if (e.key === 'ArrowDown') {
      const target = e.currentTarget;
      if ((target.selectionEnd ?? 0) === block.content.length && index < blocks.length - 1) {
        e.preventDefault();
        focusBlock(blocks[index + 1].id, 'start');
      }
    }
  };

  const wrapSelectionWithTokens = (
    blockId: string,
    start: number,
    end: number,
    token: string
  ) => {
    const blk = blocks.find((b) => b.id === blockId);
    if (!blk) return;
    const before = blk.content.slice(0, start);
    const selected = blk.content.slice(start, end);
    const after = blk.content.slice(end);
    updateBlock(blockId, {
      content: `${before}${token}${selected}${token}${after}`,
    });
    setSelectionRange(null);
    const nextCursor = selected.length > 0 ? end + token.length * 2 : start + token.length;
    setTimeout(() => focusBlock(blockId, nextCursor), 10);
  };

  const insertWikiLinkIntoBlock = (blockId: string, targetPost: PostRecord) => {
    if (isLockedByOther) return;
    const blk = blocks.find((b) => b.id === blockId);
    if (!blk) return;
    const cleaned = blk.content.replace(/\[\[[^\]]*$/, '');
    const updated = `${cleaned}[[${targetPost.title}]] `;
    updateBlock(blockId, { content: updated });
    setWikiMenuState(null);
    setTimeout(() => focusBlock(blockId, 'end'), 10);
  };

  const insertMediaEmbedIntoBlock = (
    blockId: string,
    blockIndex: number,
    asset: MediaAssetRecord
  ) => {
    if (isLockedByOther) return;
    const blk = blocks.find((b) => b.id === blockId);
    if (!blk) return;
    const cleaned = blk.content.replace(/!\[\[[^\]]*$/, '').trim();
    const caption = asset.originalName.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' ');

    if (!cleaned && blk.type === 'paragraph') {
      // Turn the paragraph directly into a rich media block
      updateBlock(blockId, {
        type: 'media',
        mediaUrl: asset.publicUrl,
        mediaAssetId: asset.id,
        mediaCaption: caption,
        mediaAlt: asset.originalName,
        mediaWidth: 100,
        mediaAlign: 'center',
        content: caption,
      });
    } else {
      // Keep text before `![[` and insert `![[url|caption]]` or a media block right below
      updateBlock(blockId, { content: cleaned });
      const newMediaId = `blk-${Math.random().toString(36).slice(2, 8)}`;
      setBlocks((prev) => {
        const next = [...prev];
        next.splice(blockIndex + 1, 0, {
          id: newMediaId,
          type: 'media',
          mediaUrl: asset.publicUrl,
          mediaAssetId: asset.id,
          mediaCaption: caption,
          mediaAlt: asset.originalName,
          mediaWidth: 100,
          mediaAlign: 'center',
          content: caption,
          direction,
        });
        return next;
      });
    }
    setEmbedMenuState(null);
  };

  const insertHashtagIntoBlock = (blockId: string, tagName: string) => {
    if (isLockedByOther) return;
    const blk = blocks.find((b) => b.id === blockId);
    if (!blk) return;
    const normalizedTag = tagName.replace(/^#/, '').trim();
    const cleaned = blk.content.replace(/#[A-Za-z0-9_/-]*$/, '');
    updateBlock(blockId, { content: `${cleaned}#${normalizedTag.replace(/\s+/g, '-')} ` });
    if (normalizedTag && !selectedTags.includes(normalizedTag)) {
      setSelectedTags((prev) => [...prev, normalizedTag]);
    }
    setTagMenuState(null);
    setTimeout(() => focusBlock(blockId, 'end'), 10);
  };

  const removeBlock = (index: number) => {
    if (isLockedByOther) return;
    if (blocks.length <= 1) {
      updateBlock(blocks[0].id, { type: 'paragraph', content: '' });
      return;
    }
    const prevId = blocks[Math.max(0, index - 1)]?.id;
    setBlocks((prev) => prev.filter((_, i) => i !== index));
    setGutterMenuBlockId(null);
    if (prevId) setTimeout(() => focusBlock(prevId, 'end'), 10);
  };

  const duplicateBlock = (index: number) => {
    if (isLockedByOther) return;
    const source = blocks[index];
    if (!source) return;
    const copyId = `blk-${Math.random().toString(36).slice(2, 8)}`;
    const copyBlock: PlateBlock = {
      ...JSON.parse(JSON.stringify(source)),
      id: copyId,
    };
    setBlocks((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, copyBlock);
      return next;
    });
    setGutterMenuBlockId(null);
    setTimeout(() => focusBlock(copyId, 'end'), 10);
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    if (isLockedByOther) return;
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return;
    setBlocks((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
    setGutterMenuBlockId(null);
  };

  // MinIO Media Binary Streaming Upload (Images, Videos, Audio)
  const handleUploadNewMediaToMinio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setIsUploadingMedia(true);

    try {
      let lastUploadedAsset: MediaAssetRecord | null = null;
      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        const uploaded = await uploadMediaFileToMinio(file, {
          postId: post.id,
          usageContext: 'editor-upload',
        });
        if (uploaded && uploaded.asset) {
          const newRecord: MediaAssetRecord = {
            ...uploaded.asset,
            linkedPosts: [],
          };
          lastUploadedAsset = newRecord;
          setVaultAssets((prev) => {
            const exists = prev.some((a) => a.id === newRecord.id);
            return exists ? prev : [newRecord, ...prev];
          });
        }
      }

      // If user uploaded from `![[` inline embed or single-block mode, apply immediately if 1 file
      if (lastUploadedAsset && fileList.length === 1 && mediaModalTarget) {
        if (mediaModalTarget.mode === 'inline-embed') {
          insertMediaEmbedIntoBlock(
            mediaModalTarget.blockId,
            mediaModalTarget.blockIndex,
            lastUploadedAsset
          );
          setMediaModalOpen(false);
        } else if (mediaModalTarget.mode === 'single-block') {
          applySelectedVaultAsset(lastUploadedAsset);
        }
      }
    } finally {
      setIsUploadingMedia(false);
      if (e.target) e.target.value = '';
    }
  };

  const applySelectedVaultAsset = (asset: MediaAssetRecord) => {
    if (!mediaModalTarget) return;
    if (mediaModalTarget.mode === 'cover') {
      setCoverImage(asset.publicUrl);
      setMediaModalOpen(false);
    } else if (mediaModalTarget.mode === 'single-block') {
      updateBlock(mediaModalTarget.blockId, {
        mediaUrl: asset.publicUrl,
        mediaAssetId: asset.id,
        mediaCaption: asset.originalName.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
        mediaAlt: asset.originalName,
      });
      setMediaModalOpen(false);
    } else if (mediaModalTarget.mode === 'inline-embed') {
      insertMediaEmbedIntoBlock(
        mediaModalTarget.blockId,
        mediaModalTarget.blockIndex,
        asset
      );
      setMediaModalOpen(false);
    } else if (mediaModalTarget.mode === 'media-group') {
      const blk = blocks.find((b) => b.id === mediaModalTarget.blockId);
      if (blk) {
        const nextItems: MediaGroupItem[] = [
          ...(blk.mediaItems || []),
          {
            id: `mitem-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            mediaAssetId: asset.id,
            url: asset.publicUrl,
            caption: asset.originalName.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
            alt: asset.originalName,
            originalName: asset.originalName,
            sha256Hash: asset.sha256Hash,
            mimeType: asset.mimeType,
          },
        ];
        updateBlock(blk.id, { mediaItems: nextItems });
      }
      setMediaModalOpen(false);
    }
  };

  const createMediaGroupFromSelection = () => {
    const chosen = vaultAssets.filter((a) => selectedForGroup.includes(a.id));
    if (chosen.length === 0) return;
    const afterIndex =
      mediaModalTarget?.mode === 'new-media-group'
        ? mediaModalTarget.afterIndex
        : blocks.length - 1;

    const newGroupBlock: PlateBlock = {
      id: `mgrp-${Date.now()}`,
      type: 'media-group',
      content: `${chosen.length} media attachments`,
      mediaItems: chosen.map((a, idx) => ({
        id: `mitem-${a.id}-${idx}`,
        mediaAssetId: a.id,
        url: a.publicUrl,
        caption: `Fig. ${idx + 1} — ${a.originalName.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' ')}`,
        alt: a.originalName,
        originalName: a.originalName,
        sha256Hash: a.sha256Hash,
        mimeType: a.mimeType,
      })),
    };
    setBlocks((prev) => {
      const next = [...prev];
      next.splice(afterIndex + 1, 0, newGroupBlock);
      return next;
    });
    setMediaModalOpen(false);
  };

  const populatedFieldCount = fieldDefinitions.filter(
    (f) => fields[f.name] !== undefined && fields[f.name] !== null && fields[f.name] !== ''
  ).length;

  return (
    <div
      className="min-h-screen bg-[#FBF9F5] dark:bg-[#141210] font-sans-ui pb-32"
      onClick={() => {
        if (gutterMenuBlockId) setGutterMenuBlockId(null);
        if (moreMenuOpen) setMoreMenuOpen(false);
      }}
    >
      {/* CONCURRENCY LOCK BANNER (If locked by another editor) */}
      {isLockedByOther && lockHolder && (
        <div className="bg-[#D97706]/15 border-b border-[#D97706]/40 px-6 py-2.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-xs text-[#9A3412] dark:text-[#FBBF24]">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              <strong>{lockHolder.displayName} (@{lockHolder.username})</strong> در حال ویرایش همزمان این سند است.
              جهت حفظ یکپارچگی، سند در حالت <strong>فقط خواندنی</strong> قرار دارد.
            </span>
          </div>
          <button
            type="button"
            onClick={handleForceTakeover}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] transition-colors whitespace-nowrap shrink-0"
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>تصاحب و باز کردن قفل ویرایش</span>
          </button>
        </div>
      )}

      {/* MINIMAL STICKY DOCUMENT HEADER */}
      <div className="sticky top-0 z-30 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5]/95 dark:bg-[#141210]/95 backdrop-blur-md px-6 py-2">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          {/* Left: Back + Concurrency Badge + Auto-save Status */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-[#57534E] dark:text-[#A8A29E] hover:text-[#1C1917] dark:hover:text-white hover:bg-[#EBE6DF]/60 dark:hover:bg-[#262320] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>فهرست اسناد</span>
            </button>

            <span className="text-[#E7E2D8] dark:text-[#2E2A27]">/</span>

            {/* Editor-Only Concurrency Status Badge */}
            <div
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium border ${
                isLockedByOther
                  ? 'border-[#D97706]/50 bg-[#D97706]/10 text-[#B45309] dark:text-[#FBBF24]'
                  : 'border-[#14532D]/30 bg-[#14532D]/10 text-[#14532D] dark:text-[#4ADE80]'
              }`}
            >
              <Lock className="w-2.5 h-2.5" />
              <span>
                {isLockedByOther
                  ? `${lockHolder?.displayName || 'همکار'} در حال ویرایش است`
                  : `${currentUser.displayName} در حال ویرایش است`}
              </span>
            </div>

            <span className="text-[11px] text-[#78716C] font-mono-tabular hidden md:inline">
              {saveState === 'saving'
                ? 'در حال ذخیره‌سازی…'
                : saveState === 'unsaved'
                ? 'تغییرات ذخیره‌نشده…'
                : saveState === 'locked'
                ? 'فقط خواندنی'
                : `ذخیره شد · ${lastSavedTime}`}
            </span>
          </div>

          {/* Center: Mode Tabs Component (Document | Reader View | Obsidian .md) + More (⋯) Viewing Options Menu */}
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#EBE6DF]/80 dark:bg-[#262320] border border-[#E7E2D8] dark:border-[#2E2A27]">
              <button
                type="button"
                onClick={() => setEditorMode('write')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  editorMode === 'write'
                    ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs'
                    : 'text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
                }`}
              >
                <Edit3 className="w-3 h-3" />
                <span>سند نگارش</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorMode('preview')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  editorMode === 'preview'
                    ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs'
                    : 'text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>نمای مطالعه</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRawMdDraft(blocksToObsidianMarkdown(title, blocks, fields, selectedTags));
                  setEditorMode('markdown');
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  editorMode === 'markdown'
                    ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs'
                    : 'text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
                }`}
              >
                <FileCode className="w-3 h-3" />
                <span>مارک‌داون ابسیدین</span>
              </button>
            </div>

            {/* MORE (⋯) MENU IMMEDIATELY AFTER TABS COMPONENT FOR VIEWING OPTIONS */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((prev) => !prev)}
                title="گزینه‌های نمایش و تایپوگرافی (جهت نوشتار، تراز پاراگراف‌ها، مشخصات)"
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                  moreMenuOpen
                    ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FB923C]'
                    : 'border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/80 dark:bg-[#1C1917] text-[#57534E] dark:text-[#A8A29E] hover:text-[#1C1917] dark:hover:text-white'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {moreMenuOpen && (
                <div className="absolute right-0 sm:left-0 top-full mt-1.5 z-50 w-64 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl p-1.5 font-sans-ui text-xs space-y-1">
                  <div className="px-2.5 py-1 text-[10px] font-mono-tabular uppercase tracking-wider text-[#78716C]">
                    گزینه‌های نمایش و تایپوگرافی
                  </div>

                  {/* Direction LTR / RTL */}
                  <button
                    type="button"
                    onClick={() => setDirection((d) => (d === 'RTL' ? 'LTR' : 'RTL'))}
                    className="w-full px-2.5 py-2 rounded-md hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between transition-colors"
                  >
                    <span className="flex items-center gap-2 text-[#1C1917] dark:text-[#F5F2EB]">
                      <Languages className="w-3.5 h-3.5 text-[#9A3412]" />
                      <span>جهت نوشتار</span>
                    </span>
                    <span className="font-mono-tabular px-1.5 py-0.5 rounded bg-[#EBE6DF] dark:bg-[#262320] text-[#9A3412] dark:text-[#FB923C] font-semibold">
                      {direction === 'RTL' ? 'راست‌به‌چپ' : 'چپ‌به‌راست'}
                    </span>
                  </button>

                  {/* Paragraph Justify Toggle */}
                  <button
                    type="button"
                    onClick={() => setJustifyParagraphs((j) => !j)}
                    className="w-full px-2.5 py-2 rounded-md hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between transition-colors"
                  >
                    <span className="flex items-center gap-2 text-[#1C1917] dark:text-[#F5F2EB]">
                      {justifyParagraphs ? (
                        <AlignJustify className="w-3.5 h-3.5 text-[#9A3412]" />
                      ) : (
                        <AlignLeft className="w-3.5 h-3.5 text-[#78716C]" />
                      )}
                      <span>تراز دوطرفه پاراگراف‌ها</span>
                    </span>
                    <span
                      className={`font-mono-tabular px-1.5 py-0.5 rounded ${
                        justifyParagraphs
                          ? 'bg-[#9A3412]/15 text-[#9A3412] dark:text-[#FB923C] font-semibold'
                          : 'bg-[#EBE6DF] dark:bg-[#262320] text-[#78716C]'
                      }`}
                    >
                      {justifyParagraphs ? 'فعال' : 'غیرفعال'}
                    </span>
                  </button>

                  {/* Expand / Collapse Document Properties */}
                  <button
                    type="button"
                    onClick={() => {
                      setPropertiesExpanded((v) => !v);
                      setMoreMenuOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-md hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between transition-colors"
                  >
                    <span className="text-[#1C1917] dark:text-[#F5F2EB]">
                      مشخصات و فراداده‌های سند
                    </span>
                    <span className="font-mono-tabular text-[#78716C]">
                      {propertiesExpanded ? 'باز' : 'بسته'}
                    </span>
                  </button>

                  <div className="border-t border-[#E7E2D8] dark:border-[#2E2A27] my-1 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShortcutsGuideOpen((v) => !v);
                        setMoreMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-2 rounded-md hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between text-[#9A3412] dark:text-[#FB923C] font-medium"
                    >
                      <span className="flex items-center gap-2">
                        <Keyboard className="w-3.5 h-3.5" />
                        <span>راهنمای میانبرهای مارک‌داون و ابسیدین</span>
                      </span>
                      <span className="font-mono-tabular text-[10px]">راهنما</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Test Peer Lock + Draft/Released Status + Save */}
          <div className="flex items-center gap-2">
            {!isLockedByOther && (
              <button
                type="button"
                onClick={handleSimulatePeerLock}
                title="شبیه‌سازی قفل شدن سند توسط ویراستار دیگر جهت آزمودن مدیریت همزمانی"
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] text-[11px] text-[#78716C] hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Users className="w-3 h-3 text-[#D97706]" />
                <span className="hidden lg:inline">شبیه‌سازی قفل همکار</span>
              </button>
            )}

            <select
              value={status}
              disabled={isLockedByOther}
              onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'RELEASED')}
              className="px-2.5 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] text-xs font-medium"
            >
              <option value="DRAFT">پیش‌نویس</option>
              <option value="RELEASED">منتشر شده</option>
            </select>

            <button
              type="button"
              disabled={isLockedByOther}
              onClick={() => saveChanges(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-3 h-3" />
              <span>ذخیره سند</span>
            </button>
          </div>
        </div>
      </div>

      {/* COLLAPSIBLE MARKDOWN & OBSIDIAN KEYBOARD TRIGGERS BAR (Toggleable from More menu) */}
      {shortcutsGuideOpen && (
        <div className="border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] px-6 py-3">
          <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono-tabular text-[11px] text-[#57534E] dark:text-[#A8A29E]">
              <span>
                <strong className="text-[#9A3412] dark:text-[#FB923C]">/</strong> Slash Menu
              </span>
              <span>
                <strong className="text-[#9A3412] dark:text-[#FB923C]">[[</strong> Link Post
              </span>
              <span>
                <strong className="text-[#9A3412] dark:text-[#FB923C]">![[</strong> Embed Image/Video
              </span>
              <span>
                <strong className="text-[#9A3412] dark:text-[#FB923C]">#tag</strong> Tag Autocomplete
              </span>
              <span>
                <strong className="text-[#9A3412] dark:text-[#FB923C]">&gt; [!</strong> Callout Picker
              </span>
              <span>
                <strong className="text-[#9A3412] dark:text-[#FB923C]">#..######</strong> H1–H6
              </span>
              <span>
                <strong className="text-[#9A3412] dark:text-[#FB923C]">**B** *I* ~~S~~ ==H== `C` $M$</strong>
              </span>
              <span>
                <strong className="text-[#9A3412] dark:text-[#FB923C]">Cmd+B/I/E/K/M</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShortcutsGuideOpen(false)}
              className="text-xs text-[#78716C] hover:text-[#1C1917]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* FLOATING SELECTION FORMATTING TOOLBAR (Appears when text is highlighted inside a block) */}
      {selectionRange && !isLockedByOther && editorMode === 'write' && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex flex-wrap items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1C1917] text-[#F5F2EB] shadow-2xl border border-white/15 animate-in fade-in duration-150">
          <span className="text-[11px] text-[#A8A29E] mr-1 font-mono-tabular">
            Format:
          </span>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              wrapSelectionWithTokens(
                selectionRange.blockId,
                selectionRange.start,
                selectionRange.end,
                '**'
              );
            }}
            className="px-2 py-1 rounded hover:bg-white/15 text-xs font-bold"
            title="Bold (**text** or Cmd+B)"
          >
            B
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              wrapSelectionWithTokens(
                selectionRange.blockId,
                selectionRange.start,
                selectionRange.end,
                '*'
              );
            }}
            className="px-2 py-1 rounded hover:bg-white/15 text-xs italic font-serif-prose"
            title="Italic (*text* or Cmd+I)"
          >
            I
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              wrapSelectionWithTokens(
                selectionRange.blockId,
                selectionRange.start,
                selectionRange.end,
                '~~'
              );
            }}
            className="px-2 py-1 rounded hover:bg-white/15 text-xs line-through"
            title="Strikethrough (~~text~~ or Cmd+Shift+S)"
          >
            S
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              wrapSelectionWithTokens(
                selectionRange.blockId,
                selectionRange.start,
                selectionRange.end,
                '=='
              );
            }}
            className="px-2 py-1 rounded hover:bg-white/15 text-xs text-amber-300 font-medium"
            title="Obsidian Highlight (==text== or Cmd+Shift+H)"
          >
            ==Hi==
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              wrapSelectionWithTokens(
                selectionRange.blockId,
                selectionRange.start,
                selectionRange.end,
                '`'
              );
            }}
            className="px-2 py-1 rounded hover:bg-white/15 text-xs font-mono-tabular"
            title="Inline Code (`code` or Cmd+E)"
          >
            `Code`
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              wrapSelectionWithTokens(
                selectionRange.blockId,
                selectionRange.start,
                selectionRange.end,
                '$'
              );
            }}
            className="px-2 py-1 rounded hover:bg-white/15 text-xs font-serif-display italic"
            title="Inline KaTeX Math ($math$ or Cmd+M)"
          >
            $Math$
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              const blk = blocks.find((b) => b.id === selectionRange.blockId);
              if (blk) {
                const before = blk.content.slice(0, selectionRange.start);
                const selected = blk.content.slice(selectionRange.start, selectionRange.end);
                const after = blk.content.slice(selectionRange.end);
                updateBlock(blk.id, { content: `${before}[[${selected}]]${after}` });
                setSelectionRange(null);
              }
            }}
            className="px-2 py-1 rounded hover:bg-white/15 text-xs text-[#FB923C] font-medium"
            title="Convert selection to [[WikiLink]]"
          >
            [[WikiLink]]
          </button>

          <span className="h-4 w-px bg-white/20 mx-1" />

          {(['paragraph', 'h1', 'h2', 'h3', 'blockquote', 'callout'] as PlateBlockType[]).map(
            (t) => (
              <button
                key={t}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  updateBlock(selectionRange.blockId, { type: t });
                  setSelectionRange(null);
                }}
                className="px-2 py-1 rounded hover:bg-white/15 text-[11px] uppercase tracking-wider"
              >
                {t === 'paragraph' ? 'P' : t === 'blockquote' ? 'Quote' : t}
              </button>
            )
          )}
        </div>
      )}

      {/* ============================================================================ */}
      {/* CENTERED FLUID DOCUMENT PAGE CANVAS (max-w-3xl)                              */}
      {/* ============================================================================ */}
      <div className="max-w-3xl mx-auto px-8 sm:px-14 pt-8">
        {editorMode === 'write' && (
          <div>
            {/* 1. COVER IMAGE BANNER (Hover to Change or Remove) */}
            {coverImage ? (
              <div className="group relative mb-8 -mx-4 sm:-mx-8 rounded-lg overflow-hidden border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] aspect-[21/9]">
                <ImageWithFallback
                  src={coverImage}
                  alt={title}
                  controls={true}
                  className="w-full h-full object-cover"
                />
                {!isLockedByOther && (
                  <div className="absolute top-3 right-3 flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={() => openMediaVaultModal({ mode: 'cover' })}
                      className="px-2.5 py-1 rounded bg-black/75 text-white text-xs font-medium hover:bg-black"
                    >
                      تغییر تصویر جلد
                    </button>
                    <button
                      type="button"
                      onClick={() => setCoverImage('')}
                      className="px-2.5 py-1 rounded bg-black/75 text-white text-xs hover:bg-red-700"
                    >
                      حذف جلد
                    </button>
                  </div>
                )}
              </div>
            ) : (
              !isLockedByOther && (
                <div className="mb-3 flex items-center gap-4 text-xs text-[#78716C] opacity-70 hover:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={() => openMediaVaultModal({ mode: 'cover' })}
                    className="inline-flex items-center gap-1.5 hover:text-[#1C1917] dark:hover:text-white"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>افزودن لوح جلد اثر</span>
                  </button>
                </div>
              )
            )}

            {/* 2. CANONICAL POST METADATA HEADER: TYPE (TAG-BASED) + SUB-SUBTITLE (OPTIONAL) */}
            <div
              dir={direction === 'RTL' ? 'rtl' : 'ltr'}
              className="flex flex-wrap items-center gap-2 mb-2.5 text-xs font-sans-ui"
            >
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#9A3412]/30 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FB923C]">
                <Hash className="w-3 h-3 shrink-0" />
                <span className="text-[10px] font-mono-tabular uppercase tracking-wider opacity-75">
                  قالب اثر:
                </span>
                <select
                  disabled={isLockedByOther}
                  value={String(fields.type || 'رساله پژوهشی')}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    setFields((prev) => ({ ...prev, type: nextType }));
                    if (nextType && !selectedTags.includes(nextType)) {
                      setSelectedTags((prev) => [nextType, ...prev]);
                    }
                  }}
                  className="bg-transparent border-0 focus:outline-none font-semibold text-xs text-[#9A3412] dark:text-[#FB923C] cursor-pointer"
                >
                  {[
                    'رساله پژوهشی',
                    'جستار تحلیلی',
                    'یادداشت میدانی',
                    'مطالعه آرشیوی',
                    'سندپژوهی',
                    'ترجمه و تصحیح',
                    ...availableTags
                      .map((t) => t.name)
                      .filter(
                        (n) =>
                          ![
                            'رساله پژوهشی',
                            'جستار تحلیلی',
                            'یادداشت میدانی',
                            'مطالعه آرشیوی',
                            'سندپژوهی',
                            'ترجمه و تصحیح',
                            'Monograph',
                            'Essay',
                            'Field Note',
                            'Case Study',
                            'Archival Study',
                            'Translation',
                          ].includes(n)
                      ),
                  ].map((opt) => (
                    <option key={opt} value={opt} className="bg-[#FBF9F5] dark:bg-[#1C1917] text-[#1C1917] dark:text-[#F5F2EB]">
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <span className="text-[#78716C]/50" aria-hidden="true">
                ·
              </span>

              {/* SUB-SUBTITLE (OPTIONAL) */}
              <input
                type="text"
                dir={direction === 'RTL' ? 'rtl' : 'ltr'}
                disabled={isLockedByOther}
                value={String(fields.subSubtitle || '')}
                onChange={(e) =>
                  setFields((prev) => ({ ...prev, subSubtitle: e.target.value }))
                }
                placeholder="افزودن زیرعنوان فرعی اختیاری (مثال: سالنامه شماره ۱۴ · رساله آکوستیک کویر)…"
                className="flex-1 min-w-[220px] bg-transparent border-0 focus:outline-none text-xs font-mono-tabular text-[#78716C] dark:text-[#A8A29E] placeholder:text-[#78716C]/45"
              />
            </div>

            {/* 3. SEAMLESS DOCUMENT TITLE */}
            <AutoResizeTextarea
              inputRef={(el) => {
                titleInputRef.current = el;
              }}
              dir={direction === 'RTL' ? 'rtl' : 'ltr'}
              disabled={isLockedByOther}
              value={title}
              onChange={(val) => setTitle(val)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  if (blocks[0]) {
                    focusBlock(blocks[0].id, 'start');
                  }
                }
              }}
              placeholder="عنوان رساله یا جستار…"
              className="text-3xl sm:text-5xl font-serif-display font-black text-[#0C0A09] dark:text-[#FAF8F5] leading-[1.15] tracking-tight placeholder:text-[#78716C]/40 mb-2"
            />

            {/* 4. SEAMLESS SUBTITLE */}
            <AutoResizeTextarea
              dir={direction === 'RTL' ? 'rtl' : 'ltr'}
              disabled={isLockedByOther}
              value={String(fields.subtitle || '')}
              onChange={(val) =>
                setFields((prev) => ({
                  ...prev,
                  subtitle: val,
                }))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (blocks[0]) focusBlock(blocks[0].id, 'start');
                }
              }}
              placeholder="افزودن زیرعنوان اثر…"
              className="text-lg sm:text-2xl font-serif-display font-bold text-[#292524] dark:text-[#E7E5E4] leading-relaxed placeholder:text-[#78716C]/40 mb-4"
            />

            {/* 5. INLINE TAGS BAR */}
            <div
              dir={direction === 'RTL' ? 'rtl' : 'ltr'}
              className="flex flex-wrap items-center gap-1.5 mb-4 font-sans-ui"
            >
              <span className="text-[11px] font-mono-tabular text-[#78716C] mr-1">
                برچسب‌ها:
              </span>
              {availableTags.map((tag) => {
                const active = selectedTags.includes(tag.name);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={isLockedByOther}
                    onClick={() =>
                      setSelectedTags((prev) =>
                        active
                          ? prev.filter((t) => t !== tag.name)
                          : [...prev, tag.name]
                      )
                    }
                    className={`px-2 py-0.5 rounded text-[11px] transition-colors ${
                      active
                        ? 'bg-[#9A3412] text-white font-medium'
                        : 'bg-[#EBE6DF]/80 dark:bg-[#262320] text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
                    }`}
                  >
                    #{tag.name}
                  </button>
                );
              })}
            </div>

            {/* 6. EDITORIAL ABSTRACT BLOCK */}
            <div
              dir={direction === 'RTL' ? 'rtl' : 'ltr'}
              className="mb-4 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917]/60 p-3.5"
            >
              <div className="flex items-center justify-between text-[10px] font-mono-tabular uppercase tracking-wider text-[#78716C] mb-1">
                <span>چکیده پژوهش</span>
                <span>خلاصه و نمای کارت نشریه</span>
              </div>
              <AutoResizeTextarea
                dir={direction === 'RTL' ? 'rtl' : 'ltr'}
                disabled={isLockedByOther}
                value={String(fields.abstract ?? fields.description ?? '')}
                onChange={(val) =>
                  setFields((prev) => ({
                    ...prev,
                    abstract: val,
                    description: val,
                  }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (blocks[0]) focusBlock(blocks[0].id, 'start');
                  }
                }}
                placeholder="چکیده رساله را بنویسید (ایده اصلی را خلاصه کرده و روی کارت‌های نشریه نمایش داده می‌شود)…"
                className="text-sm font-serif-prose text-[#292524] dark:text-[#E7E5E4] leading-relaxed placeholder:text-[#78716C]/50"
              />
            </div>

            {/* 7. NOTION-STYLE COLLAPSIBLE PAGE PROPERTIES HEADER (All Metadata & Custom Fields) */}
            <div className="mb-8 border-y border-[#E7E2D8] dark:border-[#2E2A27] py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setPropertiesExpanded((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#78716C] hover:text-[#1C1917] dark:hover:text-white transition-colors"
                >
                  {propertiesExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[#9A3412]" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[#9A3412]" />
                  )}
                  <span>تمامی مشخصات و فیلدهای اختصاصی</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">
                    {populatedFieldCount} از {fieldDefinitions.length} فیلد تکمیل شده
                  </span>
                  {fields.resources && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#9A3412] dark:text-[#FB923C]">
                        منابع پیوست شده‌اند
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShortcutsGuideOpen((v) => !v)}
                  className="text-[11px] font-mono-tabular text-[#78716C] hover:text-[#9A3412] dark:hover:text-[#FB923C] transition-colors"
                >
                  / دستورات · [[ پیوندها · ![[ رسانه‌ها · #برچسب‌ها
                </button>
              </div>

              {/* Expanded Notion-Style Property Rows */}
              {propertiesExpanded && (
                <div className="mt-3 pt-3 border-t border-[#E7E2D8]/60 dark:border-[#2E2A27] space-y-2 text-xs">
                  {fieldDefinitions
                    .filter((f) => f.name !== 'description')
                    .map((fieldDef) => {
                      const val =
                        fieldDef.name === 'abstract'
                          ? fields.abstract ?? fields.description ?? ''
                          : fields[fieldDef.name] ?? '';
                      return (
                        <div
                          key={fieldDef.id}
                          className="grid grid-cols-1 sm:grid-cols-12 items-start sm:items-center gap-1 sm:gap-3 py-1 rounded hover:bg-[#F4EFE6]/60 dark:hover:bg-[#1C1917]/60 px-2"
                        >
                          <label className="sm:col-span-4 text-[#78716C] font-medium flex items-center gap-1.5">
                            <span>{fieldDef.label}</span>
                            <span className="text-[10px] font-mono-tabular opacity-60">
                              {fieldDef.type.toLowerCase()}
                            </span>
                          </label>
                          <div className="sm:col-span-8">
                            {fieldDef.name === 'abstract' ? (
                              <input
                                type="text"
                                disabled={isLockedByOther}
                                value={String(val)}
                                onChange={(e) =>
                                  setFields((prev) => ({
                                    ...prev,
                                    abstract: e.target.value,
                                    description: e.target.value,
                                  }))
                                }
                                placeholder="خلاصه و چکیده پژوهش..."
                                className="w-full bg-transparent border-0 focus:outline-none focus:ring-0 text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C]/50"
                              />
                            ) : fieldDef.type === 'KEYWORD' &&
                              fieldDef.options &&
                              fieldDef.options.length > 0 ? (
                              <select
                                disabled={isLockedByOther}
                                value={String(val)}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setFields((prev) => ({
                                    ...prev,
                                    [fieldDef.name]: nextVal,
                                  }));
                                  if (
                                    fieldDef.name === 'type' &&
                                    nextVal &&
                                    !selectedTags.includes(nextVal)
                                  ) {
                                    setSelectedTags((prev) => [nextVal, ...prev]);
                                  }
                                }}
                                className="bg-transparent border-0 focus:outline-none text-[#1C1917] dark:text-[#F5F2EB]"
                              >
                                <option value="">Empty</option>
                                {fieldDef.options.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={
                                  fieldDef.type === 'NUMBER'
                                    ? 'number'
                                    : fieldDef.type === 'DATE'
                                    ? 'date'
                                    : 'text'
                                }
                                disabled={isLockedByOther}
                                value={String(val)}
                                onChange={(e) =>
                                  setFields((prev) => ({
                                    ...prev,
                                    [fieldDef.name]:
                                      fieldDef.type === 'NUMBER'
                                        ? e.target.value === ''
                                          ? null
                                          : Number(e.target.value)
                                        : e.target.value,
                                  }))
                                }
                                placeholder={
                                  fieldDef.name === 'subSubtitle' || fieldDef.name === 'resources'
                                    ? 'Optional'
                                    : 'Empty'
                                }
                                className="w-full bg-transparent border-0 focus:outline-none font-mono-tabular text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C]/50"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>

            {/* 4. CONTINUOUS BORDERLESS DOCUMENT BLOCK STREAM */}
            <div
              dir={direction === 'RTL' ? 'rtl' : 'ltr'}
              className="space-y-3 font-serif-prose text-[17px] leading-[1.82] text-[#292524] dark:text-[#E7E5E4]"
            >
              {blocks.map((block, index) => {
                const isFocused = focusedBlockId === block.id;
                const isHovered = hoveredBlockId === block.id;
                const isGutterMenuOpen = gutterMenuBlockId === block.id;
                const blockDir =
                  block.direction === 'RTL'
                    ? 'rtl'
                    : block.direction === 'LTR'
                    ? 'ltr'
                    : direction === 'RTL'
                    ? 'rtl'
                    : 'ltr';
                const shouldJustify = block.justify ?? justifyParagraphs;

                return (
                  <div
                    key={block.id}
                    onMouseEnter={() => setHoveredBlockId(block.id)}
                    onMouseLeave={() =>
                      setHoveredBlockId((prev) => (prev === block.id ? null : prev))
                    }
                    className="group relative py-0.5"
                  >
                    {/* LEFT MARGIN HOVER GUTTER (+ and ⋮⋮ Notion-style handles) */}
                    {!isLockedByOther && (
                      <div
                        dir="ltr"
                        className={`hidden sm:flex items-center gap-0.5 absolute -left-13 top-1.5 select-none transition-opacity duration-100 ${
                          isHovered || isFocused || isGutterMenuOpen
                            ? 'opacity-100'
                            : 'opacity-0 pointer-events-none'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const newId = `blk-${Math.random().toString(36).slice(2, 8)}`;
                            setBlocks((prev) => {
                              const next = [...prev];
                              next.splice(index + 1, 0, {
                                id: newId,
                                type: 'paragraph',
                                content: '/',
                                direction,
                              });
                              return next;
                            });
                            setSlashMenuState({
                              blockId: newId,
                              blockIndex: index + 1,
                              query: '',
                              selectedIndex: 0,
                            });
                            setTimeout(() => focusBlock(newId, 'end'), 10);
                          }}
                          title="Click to insert block below (/)"
                          className="w-5 h-6 rounded flex items-center justify-center text-[#78716C] hover:text-[#1C1917] dark:hover:text-white hover:bg-[#EBE6DF] dark:hover:bg-[#262320]"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>

                        <div className="relative">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setGutterMenuBlockId((prev) =>
                                prev === block.id ? null : block.id
                              );
                            }}
                            title="Block options (Turn into, Direction, Move, Delete)"
                            className="w-5 h-6 rounded flex items-center justify-center text-[#78716C] hover:text-[#1C1917] dark:hover:text-white hover:bg-[#EBE6DF] dark:hover:bg-[#262320]"
                          >
                            <GripVertical className="w-3.5 h-3.5" />
                          </button>

                          {/* GUTTER BLOCK CONTEXT MENU */}
                          {isGutterMenuOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute left-0 top-full mt-1 z-50 w-56 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-xl p-1.5 font-sans-ui text-xs space-y-1"
                            >
                              <div className="px-2 py-1 text-[10px] font-mono-tabular uppercase tracking-wider text-[#78716C]">
                                Turn Block Into
                              </div>
                              {(
                                [
                                  { type: 'paragraph', label: 'Text Paragraph' },
                                  { type: 'h1', label: 'Heading 1 (#)' },
                                  { type: 'h2', label: 'Heading 2 (##)' },
                                  { type: 'h3', label: 'Heading 3 (###)' },
                                  { type: 'h4', label: 'Heading 4 (####)' },
                                  { type: 'blockquote', label: 'Pull Quote (>)' },
                                  { type: 'callout', label: 'Obsidian Callout' },
                                  { type: 'ul', label: 'Bullet / Task List' },
                                  { type: 'code', label: 'Code Block' },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.type}
                                  type="button"
                                  onClick={() => {
                                    updateBlock(block.id, { type: opt.type });
                                    setGutterMenuBlockId(null);
                                  }}
                                  className={`w-full text-left px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between ${
                                    block.type === opt.type
                                      ? 'text-[#9A3412] font-semibold'
                                      : ''
                                  }`}
                                >
                                  <span>{opt.label}</span>
                                </button>
                              ))}

                              <div className="border-t border-[#E7E2D8] dark:border-[#2E2A27] my-1 pt-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateBlock(block.id, {
                                      direction: blockDir === 'rtl' ? 'LTR' : 'RTL',
                                    });
                                    setGutterMenuBlockId(null);
                                  }}
                                  className="w-full text-left px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between"
                                >
                                  <span>Block Direction</span>
                                  <span className="font-mono-tabular text-[#78716C]">
                                    {blockDir.toUpperCase()}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    updateBlock(block.id, { justify: !shouldJustify });
                                    setGutterMenuBlockId(null);
                                  }}
                                  className="w-full text-left px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center justify-between"
                                >
                                  <span>Justify Block</span>
                                  <span className="font-mono-tabular text-[#78716C]">
                                    {shouldJustify ? 'On' : 'Off'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => duplicateBlock(index)}
                                  className="w-full text-left px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] flex items-center gap-2"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>Duplicate</span>
                                </button>

                                <div className="flex items-center gap-1 pt-0.5">
                                  <button
                                    type="button"
                                    disabled={index === 0}
                                    onClick={() => moveBlock(index, -1)}
                                    className="flex-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] disabled:opacity-30 flex items-center justify-center gap-1"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                    <span>Up</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={index === blocks.length - 1}
                                    onClick={() => moveBlock(index, 1)}
                                    className="flex-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] disabled:opacity-30 flex items-center justify-center gap-1"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                    <span>Down</span>
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => removeBlock(index)}
                                  className="w-full text-left px-2 py-1 rounded hover:bg-red-500/10 text-red-600 flex items-center gap-2 mt-0.5"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Delete Block</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ==================================================================== */}
                    {/* FLUID BLOCK RENDERING BY TYPE                                        */}
                    {/* ==================================================================== */}

                    {/* A. STANDARD PROSE & HEADING BLOCKS (Live Preview when unfocused, Seamless Textarea when focused) */}
                    {(block.type === 'paragraph' ||
                      block.type === 'h1' ||
                      block.type === 'h2' ||
                      block.type === 'h3' ||
                      block.type === 'h4' ||
                      block.type === 'h5' ||
                      block.type === 'h6' ||
                      block.type === 'blockquote') && (
                      <div
                        onClick={() => {
                          if (!isFocused) {
                            focusBlock(block.id, 'end');
                          }
                        }}
                        className={
                          block.type === 'h1'
                            ? 'pt-5 pb-1'
                            : block.type === 'h2'
                            ? 'pt-4 pb-1 border-b border-[#E7E2D8] dark:border-[#2E2A27]'
                            : block.type === 'h3'
                            ? 'pt-2'
                            : block.type === 'h4'
                            ? 'pt-1.5'
                            : block.type === 'blockquote'
                            ? 'my-4 py-3 px-6 border-y border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/35 dark:bg-[#1C1917]/35 text-center'
                            : ''
                        }
                      >
                        {/* Show Live Preview of formatted tokens when unfocused and non-empty */}
                        {!isFocused &&
                        block.content.trim() !== '' &&
                        /(!\[\[|!\[|\[\[|\[[^\]]+\]\(|\*\*|__|~~|==|\*|_|\$|`|\s#[a-zA-Z]|\[\^|\[[a-zA-Z0-9_-]+::)/.test(
                          block.content
                        ) ? (
                          <div
                            dir={blockDir}
                            className={`cursor-text ${
                              block.type === 'h1'
                                ? 'text-3xl sm:text-4xl lg:text-[40px] font-serif-display font-black text-[#0C0A09] dark:text-[#FAF8F5] tracking-tight leading-tight'
                                : block.type === 'h2'
                                ? 'text-2xl sm:text-[30px] font-serif-display font-extrabold text-[#0C0A09] dark:text-[#FAF8F5] tracking-tight leading-snug'
                                : block.type === 'h3'
                                ? 'text-xl sm:text-2xl font-serif-display font-bold text-[#1C1917] dark:text-[#F5F2EB] leading-snug'
                                : block.type === 'h4'
                                ? 'text-lg sm:text-xl font-serif-display font-bold text-[#292524] dark:text-[#E7E5E4] leading-snug'
                                : block.type === 'h5'
                                ? 'text-base font-serif-display font-semibold text-[#44403C] dark:text-[#D6D3D1] leading-snug'
                                : block.type === 'h6'
                                ? 'text-sm font-serif-display font-semibold uppercase tracking-wider text-[#78716C] dark:text-[#A8A29E] leading-snug'
                                : block.type === 'blockquote'
                                ? 'text-xl sm:text-2xl font-serif-display italic text-[#1C1917] dark:text-[#F5F2EB]'
                                : shouldJustify
                                ? 'text-justify'
                                : ''
                            }`}
                          >
                            {renderInlineObsidianContent(
                              block.content,
                              allPosts,
                              onNavigatePost,
                              vaultAssets
                            )}
                          </div>
                        ) : (
                          <AutoResizeTextarea
                            inputRef={(el) => {
                              blockInputRefs.current[block.id] = el;
                            }}
                            dir={blockDir}
                            disabled={isLockedByOther}
                            value={block.content}
                            onFocus={() => setFocusedBlockId(block.id)}
                            onSelect={(e) => {
                              const t = e.currentTarget;
                              const s = t.selectionStart ?? 0;
                              const end = t.selectionEnd ?? 0;
                              if (end > s) {
                                setSelectionRange({
                                  blockId: block.id,
                                  start: s,
                                  end,
                                  text: block.content.slice(s, end),
                                });
                              } else if (selectionRange?.blockId === block.id) {
                                setSelectionRange(null);
                              }
                            }}
                            onChange={(val) => handleBlockTextChange(block, index, val)}
                            onKeyDown={(e) => handleBlockKeyDown(e, block, index)}
                            placeholder={
                              block.type === 'h1'
                                ? 'Heading 1'
                                : block.type === 'h2'
                                ? 'Heading 2'
                                : block.type === 'h3'
                                ? 'Heading 3'
                                : block.type === 'h4'
                                ? 'Heading 4'
                                : block.type === 'h5'
                                ? 'Heading 5'
                                : block.type === 'h6'
                                ? 'Heading 6'
                                : block.type === 'blockquote'
                                ? 'Enter pull quote…'
                                : isFocused || blocks.length === 1
                                ? "Type '/' for blocks, '[[' to link post, '![[' to embed media/video, '#tag' or '# ' for headings…"
                                : ''
                            }
                            className={`${
                              block.type === 'h1'
                                ? 'text-3xl sm:text-4xl lg:text-[40px] font-serif-display font-black text-[#0C0A09] dark:text-[#FAF8F5] tracking-tight leading-tight'
                                : block.type === 'h2'
                                ? 'text-2xl sm:text-[30px] font-serif-display font-extrabold text-[#0C0A09] dark:text-[#FAF8F5] tracking-tight leading-snug'
                                : block.type === 'h3'
                                ? 'text-xl sm:text-2xl font-serif-display font-bold text-[#1C1917] dark:text-[#F5F2EB] leading-snug'
                                : block.type === 'h4'
                                ? 'text-lg sm:text-xl font-serif-display font-bold text-[#292524] dark:text-[#E7E5E4] leading-snug'
                                : block.type === 'h5'
                                ? 'text-base font-serif-display font-semibold text-[#44403C] dark:text-[#D6D3D1] leading-snug'
                                : block.type === 'h6'
                                ? 'text-sm font-serif-display font-semibold uppercase tracking-wider text-[#78716C] dark:text-[#A8A29E] leading-snug'
                                : block.type === 'blockquote'
                                ? 'text-xl sm:text-2xl font-serif-display italic text-[#1C1917] dark:text-[#F5F2EB] text-center'
                                : `font-serif-prose text-[17px] leading-[1.82] ${
                                    shouldJustify ? 'text-justify' : ''
                                  }`
                            } placeholder:text-[#78716C]/45`}
                          />
                        )}
                      </div>
                    )}

                    {/* B. OBSIDIAN CALLOUT BLOCK */}
                    {block.type === 'callout' && (
                      <div
                        dir={blockDir}
                        onClick={() => setFocusedBlockId(block.id)}
                        className="my-4 p-4 sm:p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/85 dark:bg-[#1C1917] font-sans-ui space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1">
                            <button
                              type="button"
                              onClick={() => {
                                const order: CalloutVariant[] = [
                                  'note',
                                  'info',
                                  'tip',
                                  'success',
                                  'warning',
                                  'danger',
                                  'quote',
                                  'example',
                                  'bug',
                                ];
                                const nextVariant =
                                  order[
                                    (order.indexOf(block.calloutVariant || 'note') + 1) %
                                      order.length
                                  ];
                                updateBlock(block.id, { calloutVariant: nextVariant });
                              }}
                              title="Click to cycle callout type ([!NOTE], [!TIP], [!WARNING], [!EXAMPLE], etc.)"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FB923C] text-[11px] font-mono-tabular uppercase"
                            >
                              {block.calloutVariant === 'warning' ||
                              block.calloutVariant === 'danger' ? (
                                <AlertTriangle className="w-3.5 h-3.5" />
                              ) : block.calloutVariant === 'tip' ? (
                                <Lightbulb className="w-3.5 h-3.5" />
                              ) : block.calloutVariant === 'info' ? (
                                <Info className="w-3.5 h-3.5" />
                              ) : block.calloutVariant === 'bug' ? (
                                <Bug className="w-3.5 h-3.5" />
                              ) : block.calloutVariant === 'example' ? (
                                <Sparkles className="w-3.5 h-3.5" />
                              ) : (
                                <BookOpen className="w-3.5 h-3.5" />
                              )}
                              <span>[!{block.calloutVariant || 'note'}]</span>
                            </button>

                            <input
                              type="text"
                              disabled={isLockedByOther}
                              value={block.calloutTitle || ''}
                              onChange={(e) =>
                                updateBlock(block.id, { calloutTitle: e.target.value })
                              }
                              placeholder="Callout title…"
                              className="flex-1 bg-transparent border-0 focus:outline-none text-xs font-semibold text-[#1C1917] dark:text-[#F5F2EB]"
                            />
                          </div>
                        </div>

                        <AutoResizeTextarea
                          inputRef={(el) => {
                            blockInputRefs.current[block.id] = el;
                          }}
                          dir={blockDir}
                          disabled={isLockedByOther}
                          value={block.content}
                          onFocus={() => setFocusedBlockId(block.id)}
                          onChange={(val) => handleBlockTextChange(block, index, val)}
                          onKeyDown={(e) => handleBlockKeyDown(e, block, index)}
                          placeholder="Write callout content… Type [[ to link another monograph or ![[ to embed media."
                          className="text-sm text-[#292524] dark:text-[#E7E5E4] leading-relaxed"
                        />
                      </div>
                    )}

                    {/* C. FLUID BULLET, TASK CHECKLIST & NUMBERED LISTS */}
                    {(block.type === 'ul' || block.type === 'ol') && (
                      <div dir={blockDir} className="my-2 space-y-1.5 pl-1">
                        {(block.listItems && block.listItems.length > 0
                          ? block.listItems
                          : [{ text: block.content || '' }]
                        ).map((li, lIdx, arr) => (
                          <div key={lIdx} className="flex items-start gap-2.5">
                            {block.type === 'ul' ? (
                              typeof li.checked === 'boolean' ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextList = arr.map((item, ii) =>
                                      ii === lIdx ? { ...item, checked: !item.checked } : item
                                    );
                                    updateBlock(block.id, { listItems: nextList });
                                  }}
                                  className="mt-1.5 text-[#9A3412] shrink-0"
                                >
                                  {li.checked ? (
                                    <CheckSquare className="w-4 h-4 text-[#14532D] dark:text-[#4ADE80]" />
                                  ) : (
                                    <Square className="w-4 h-4 text-[#78716C]" />
                                  )}
                                </button>
                              ) : (
                                <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-[#78716C] shrink-0" />
                              )
                            ) : (
                              <span className="mt-0.5 text-sm font-mono-tabular text-[#78716C] w-5 shrink-0">
                                {lIdx + 1}.
                              </span>
                            )}

                            <input
                              ref={(el) => {
                                if (lIdx === arr.length - 1) {
                                  blockInputRefs.current[block.id] = el;
                                }
                              }}
                              type="text"
                              disabled={isLockedByOther}
                              value={li.text}
                              onFocus={() => setFocusedBlockId(block.id)}
                              onChange={(e) => {
                                const nextList = arr.map((item, ii) =>
                                  ii === lIdx ? { ...item, text: e.target.value } : item
                                );
                                updateBlock(block.id, {
                                  listItems: nextList,
                                  content: nextList.map((x) => x.text).join('\n'),
                                });
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (!li.text.trim()) {
                                    const remaining = arr.filter((_, ii) => ii !== lIdx);
                                    const newParaId = `blk-${Math.random().toString(36).slice(2, 8)}`;
                                    setBlocks((prev) => {
                                      const next = [...prev];
                                      if (remaining.length === 0) {
                                        next[index] = {
                                          id: newParaId,
                                          type: 'paragraph',
                                          content: '',
                                          direction,
                                        };
                                      } else {
                                        next[index] = { ...block, listItems: remaining };
                                        next.splice(index + 1, 0, {
                                          id: newParaId,
                                          type: 'paragraph',
                                          content: '',
                                          direction,
                                        });
                                      }
                                      return next;
                                    });
                                    setTimeout(() => focusBlock(newParaId, 'start'), 10);
                                  } else {
                                    const nextList = [...arr];
                                    nextList.splice(lIdx + 1, 0, {
                                      text: '',
                                      checked:
                                        typeof li.checked === 'boolean' ? false : undefined,
                                    });
                                    updateBlock(block.id, { listItems: nextList });
                                  }
                                } else if (
                                  e.key === 'Backspace' &&
                                  !li.text &&
                                  arr.length > 1
                                ) {
                                  e.preventDefault();
                                  const nextList = arr.filter((_, ii) => ii !== lIdx);
                                  updateBlock(block.id, { listItems: nextList });
                                } else if (
                                  e.key === 'Backspace' &&
                                  !li.text &&
                                  arr.length === 1
                                ) {
                                  e.preventDefault();
                                  updateBlock(block.id, {
                                    type: 'paragraph',
                                    content: '',
                                    listItems: undefined,
                                  });
                                }
                              }}
                              placeholder="List item (press Enter for next, Enter on empty to exit)…"
                              className={`flex-1 bg-transparent border-0 focus:outline-none font-serif-prose text-[17px] leading-relaxed ${
                                li.checked ? 'line-through opacity-60' : ''
                              }`}
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* D. SINGLE MEDIA FIGURE (Supports Images, Videos, Audio with Hover Alignment & Width Slider) */}
                    {block.type === 'media' && (
                      <figure
                        style={{ width: `${Math.min(100, Math.max(25, block.mediaWidth || 100))}%` }}
                        className={`my-6 relative group/media ${
                          block.mediaAlign === 'left'
                            ? 'mr-auto'
                            : block.mediaAlign === 'right'
                            ? 'ml-auto'
                            : 'mx-auto'
                        }`}
                      >
                        {!isLockedByOther && (
                          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-3 py-1.5 rounded-md bg-black/80 backdrop-blur-xs text-white text-xs font-sans-ui opacity-0 group-hover/media:opacity-100 transition-opacity whitespace-nowrap">
                            {(['left', 'center', 'right', 'full'] as MediaAlignment[]).map(
                              (alignOpt) => (
                                <button
                                  key={alignOpt}
                                  type="button"
                                  onClick={() => updateBlock(block.id, { mediaAlign: alignOpt })}
                                  className={`px-1.5 py-0.5 rounded capitalize ${
                                    (block.mediaAlign || 'center') === alignOpt
                                      ? 'bg-[#9A3412] text-white'
                                      : 'text-white/75 hover:text-white'
                                  }`}
                                >
                                  {alignOpt}
                                </button>
                              )
                            )}
                            <span className="h-3 w-px bg-white/25" />
                            <input
                              type="range"
                              min={25}
                              max={100}
                              step={5}
                              value={block.mediaWidth || 100}
                              onChange={(e) =>
                                updateBlock(block.id, { mediaWidth: Number(e.target.value) })
                              }
                              className="w-20 accent-[#9A3412]"
                            />
                            <span className="font-mono-tabular text-[11px]">
                              {block.mediaWidth || 100}%
                            </span>
                            <span className="h-3 w-px bg-white/25" />
                            <button
                              type="button"
                              onClick={() =>
                                openMediaVaultModal({ mode: 'single-block', blockId: block.id })
                              }
                              className="text-[#FB923C] hover:underline"
                            >
                              Replace
                            </button>
                          </div>
                        )}

                        <div className="overflow-hidden rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF] dark:bg-[#262320]">
                          <ImageWithFallback
                            src={block.mediaUrl || ''}
                            alt={block.mediaCaption || 'Figure'}
                            controls={true}
                            className="w-full h-auto object-cover"
                          />
                        </div>

                        <input
                          type="text"
                          disabled={isLockedByOther}
                          value={block.mediaCaption || ''}
                          onChange={(e) =>
                            updateBlock(block.id, {
                              mediaCaption: e.target.value,
                              content: e.target.value,
                            })
                          }
                          placeholder="Write figure or video caption…"
                          className="mt-2 w-full bg-transparent border-0 focus:outline-none text-xs font-serif-prose italic text-[#78716C] text-center"
                        />
                      </figure>
                    )}

                    {/* E. 4-CELL MEDIA GROUP GRID WITH LIGHTBOX RAIL */}
                    {block.type === 'media-group' && (
                      <MediaGroupGrid
                        items={block.mediaItems || []}
                        editable={!isLockedByOther}
                        onAddMediaToGroup={() =>
                          openMediaVaultModal({ mode: 'media-group', blockId: block.id })
                        }
                        onRemoveItem={(itemId) => {
                          const filtered = (block.mediaItems || []).filter(
                            (it) => it.id !== itemId
                          );
                          updateBlock(block.id, { mediaItems: filtered });
                        }}
                        onUpdateCaption={(itemId, caption) => {
                          const updated = (block.mediaItems || []).map((it) =>
                            it.id === itemId ? { ...it, caption } : it
                          );
                          updateBlock(block.id, { mediaItems: updated });
                        }}
                      />
                    )}

                    {/* F. INTERACTIVE EDITORIAL TABLE */}
                    {block.type === 'table' && (
                      <div className="my-6 font-sans-ui">
                        <div className="overflow-x-auto rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27]">
                          <table className="w-full border-collapse text-xs">
                            <tbody>
                              {(block.tableRows || []).map((row, rIdx) => (
                                <tr
                                  key={rIdx}
                                  className={
                                    rIdx === 0
                                      ? 'bg-[#F4EFE6] dark:bg-[#1C1917] border-b border-[#E7E2D8] dark:border-[#2E2A27]'
                                      : 'border-b border-[#E7E2D8]/60 dark:border-[#2E2A27]/60 last:border-0'
                                  }
                                >
                                  {row.map((cell, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="p-2 border-r border-[#E7E2D8]/50 dark:border-[#2E2A27]/50 last:border-r-0"
                                    >
                                      <input
                                        type="text"
                                        disabled={isLockedByOther}
                                        value={cell}
                                        onChange={(e) => {
                                          const nextRows = (block.tableRows || []).map((r, ri) =>
                                            ri === rIdx
                                              ? r.map((c, ci) =>
                                                  ci === cIdx ? e.target.value : c
                                                )
                                              : r
                                          );
                                          updateBlock(block.id, { tableRows: nextRows });
                                        }}
                                        className={`w-full bg-transparent border-0 focus:outline-none ${
                                          rIdx === 0
                                            ? 'font-semibold text-[#1C1917] dark:text-[#F5F2EB]'
                                            : 'font-mono-tabular text-[#292524] dark:text-[#E7E5E4]'
                                        }`}
                                      />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {!isLockedByOther && (
                          <div className="mt-1.5 flex items-center gap-3 text-[11px] text-[#78716C] opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={() => {
                                const cols = block.tableRows?.[0]?.length || 3;
                                updateBlock(block.id, {
                                  tableRows: [
                                    ...(block.tableRows || []),
                                    Array(cols).fill(''),
                                  ],
                                });
                              }}
                              className="hover:text-[#9A3412]"
                            >
                              + Row
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextRows = (block.tableRows || []).map((r, idx) => [
                                  ...r,
                                  idx === 0 ? `Header ${r.length + 1}` : '',
                                ]);
                                updateBlock(block.id, { tableRows: nextRows });
                              }}
                              className="hover:text-[#9A3412]"
                            >
                              + Column
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* G. LIVE KATEX MATH & MERMAID DIAGRAM BLOCKS */}
                    {(block.type === 'math' || block.type === 'mermaid') && (
                      <div
                        onClick={() => setFocusedBlockId(block.id)}
                        className="my-4 cursor-pointer"
                      >
                        <BlockRenderer
                          blocks={[block]}
                          allPosts={allPosts}
                          onNavigatePost={onNavigatePost}
                          documentDirection={direction}
                          justifyParagraphs={justifyParagraphs}
                          enableDropCap={false}
                          vaultAssets={vaultAssets}
                        />
                        {isFocused && !isLockedByOther && (
                          <div className="mt-1 p-3 rounded-md border border-[#9A3412]/40 bg-[#F4EFE6] dark:bg-[#1C1917] font-sans-ui">
                            <div className="text-[11px] font-mono-tabular text-[#78716C] mb-1">
                              {block.type === 'math'
                                ? 'Edit KaTeX LaTeX Expression:'
                                : 'Edit Mermaid Flowchart Definition:'}
                            </div>
                            <AutoResizeTextarea
                              inputRef={(el) => {
                                blockInputRefs.current[block.id] = el;
                              }}
                              value={block.content}
                              onChange={(val) => updateBlock(block.id, { content: val })}
                              onKeyDown={(e) => handleBlockKeyDown(e, block, index)}
                              className="font-mono-tabular text-xs text-[#1C1917] dark:text-[#F5F2EB]"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* H. CODE BLOCK */}
                    {block.type === 'code' && (
                      <div className="my-4 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#1C1917] text-[#F5F2EB] p-4 font-mono-tabular">
                        <div className="flex items-center justify-between text-[11px] text-[#A8A29E] mb-2">
                          <input
                            type="text"
                            value={block.language || 'typescript'}
                            onChange={(e) =>
                              updateBlock(block.id, { language: e.target.value })
                            }
                            className="bg-transparent border-0 focus:outline-none w-28 text-[#A8A29E]"
                          />
                          <span>Code Block</span>
                        </div>
                        <AutoResizeTextarea
                          inputRef={(el) => {
                            blockInputRefs.current[block.id] = el;
                          }}
                          disabled={isLockedByOther}
                          value={block.content}
                          onFocus={() => setFocusedBlockId(block.id)}
                          onChange={(val) => updateBlock(block.id, { content: val })}
                          onKeyDown={(e) => handleBlockKeyDown(e, block, index)}
                          placeholder="// Enter code…"
                          className="text-xs font-mono-tabular text-[#F5F2EB] leading-relaxed"
                        />
                      </div>
                    )}

                    {/* I. DIVIDER BLOCK */}
                    {block.type === 'divider' && (
                      <div className="py-4">
                        <hr className="border-t border-[#E7E2D8] dark:border-[#2E2A27]" />
                      </div>
                    )}

                    {/* ==================================================================== */}
                    {/* FLOATING `/` SLASH COMMAND MENU ANCHORED TO THIS BLOCK               */}
                    {/* ==================================================================== */}
                    {slashMenuState && slashMenuState.blockId === block.id && (
                      <div
                        dir="ltr"
                        className="absolute left-0 top-full mt-1.5 z-50 w-80 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl overflow-hidden font-sans-ui"
                      >
                        <div className="px-3 py-2 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] flex items-center justify-between text-[11px] text-[#78716C]">
                          <span className="font-semibold">
                            دستورات اسلش {slashMenuState.query && `· "/${slashMenuState.query}"`}
                          </span>
                          <span className="font-mono-tabular">↑↓ · ↵</span>
                        </div>
                        <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                          {filteredSlashCommands.map((cmd, cIdx) => {
                            const IconComp = cmd.icon;
                            const isSelected = cIdx === slashMenuState.selectedIndex;
                            return (
                              <button
                                key={cmd.id}
                                type="button"
                                onMouseEnter={() =>
                                  setSlashMenuState((prev) =>
                                    prev ? { ...prev, selectedIndex: cIdx } : null
                                  )
                                }
                                onClick={() => cmd.action(index)}
                                className={`w-full text-right px-2.5 py-2 rounded-md flex items-center justify-between gap-3 transition-colors ${
                                  isSelected
                                    ? 'bg-[#9A3412] text-white'
                                    : 'hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-[#1C1917] dark:text-[#F5F2EB]'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <IconComp
                                    className={`w-4 h-4 shrink-0 ${
                                      isSelected ? 'text-white' : 'text-[#9A3412]'
                                    }`}
                                  />
                                  <div className="truncate text-right">
                                    <div className="text-xs font-medium truncate">
                                      {cmd.label}
                                    </div>
                                    <div
                                      className={`text-[11px] truncate ${
                                        isSelected ? 'text-white/80' : 'text-[#78716C]'
                                      }`}
                                    >
                                      {cmd.description}
                                    </div>
                                  </div>
                                </div>
                                <span
                                  className={`text-[10px] font-mono-tabular px-1.5 py-0.5 rounded shrink-0 ${
                                    isSelected
                                      ? 'bg-white/20 text-white'
                                      : 'bg-[#EBE6DF] dark:bg-[#262320] text-[#78716C]'
                                  }`}
                                >
                                  {cmd.shortcut}
                                </span>
                              </button>
                            );
                          })}
                          {filteredSlashCommands.length === 0 && (
                            <div className="py-4 text-center text-xs text-[#78716C]">
                              موردی برای دستور "/{slashMenuState.query}" یافت نشد
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ==================================================================== */}
                    {/* FLOATING `![[` OBSIDIAN MEDIA EMBED & UPLOAD MENU                    */}
                    {/* ==================================================================== */}
                    {embedMenuState && embedMenuState.blockId === block.id && (
                      <div
                        dir="rtl"
                        className="absolute left-0 top-full mt-1.5 z-50 w-80 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl overflow-hidden font-sans-ui"
                      >
                        <div className="px-3 py-2 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] flex items-center justify-between text-[11px] text-[#78716C]">
                          <span className="font-semibold">
                            جای‌گذاری تصویر یا ویدیو از مخزن (![[{embedMenuState.query}]])
                          </span>
                          <span className="font-mono-tabular">↵ درج</span>
                        </div>
                        <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                          <button
                            type="button"
                            onMouseEnter={() =>
                              setEmbedMenuState((prev) =>
                                prev ? { ...prev, selectedIndex: 0 } : null
                              )
                            }
                            onClick={() => {
                              setEmbedMenuState(null);
                              openMediaVaultModal({
                                mode: 'inline-embed',
                                blockId: block.id,
                                blockIndex: index,
                              });
                            }}
                            className={`w-full text-right px-2.5 py-2 rounded-md flex items-center gap-2.5 transition-colors ${
                              embedMenuState.selectedIndex === 0
                                ? 'bg-[#9A3412] text-white'
                                : 'hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-[#9A3412] dark:text-[#FB923C]'
                            }`}
                          >
                            <Upload className="w-4 h-4 shrink-0" />
                            <div className="truncate text-right">
                              <div className="text-xs font-semibold">
                                بارگذاری فایل تصویر یا ویدیو…
                              </div>
                              <div
                                className={`text-[10px] ${
                                  embedMenuState.selectedIndex === 0
                                    ? 'text-white/80'
                                    : 'text-[#78716C]'
                                }`}
                              >
                                ذخیره‌سازی در مخزن MinIO با اعتبارسنجی SHA-256
                              </div>
                            </div>
                          </button>

                          {filteredEmbedAssets.map((asset, aIdx) => {
                            const optionIndex = aIdx + 1;
                            const isSelected = embedMenuState.selectedIndex === optionIndex;
                            const isVid = isVideoMedia(asset.originalName, asset.mimeType);
                            return (
                              <button
                                key={asset.id}
                                type="button"
                                onMouseEnter={() =>
                                  setEmbedMenuState((prev) =>
                                    prev ? { ...prev, selectedIndex: optionIndex } : null
                                  )
                                }
                                onClick={() => insertMediaEmbedIntoBlock(block.id, index, asset)}
                                className={`w-full text-right px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 transition-colors ${
                                  isSelected
                                    ? 'bg-[#9A3412] text-white'
                                    : 'hover:bg-[#EBE6DF] dark:hover:bg-[#262320]'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  {isVid ? (
                                    <Film className="w-3.5 h-3.5 shrink-0" />
                                  ) : (
                                    <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                                  )}
                                  <span className="text-xs font-medium truncate">
                                    {asset.originalName}
                                  </span>
                                </div>
                                <span
                                  className={`text-[10px] font-mono-tabular shrink-0 ${
                                    isSelected ? 'text-white/80' : 'text-[#78716C]'
                                  }`}
                                >
                                  {formatBytes(asset.sizeBytes)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* ==================================================================== */}
                    {/* FLOATING `[[` WIKILINK AUTOCOMPLETE MENU ANCHORED TO THIS BLOCK      */}
                    {/* ==================================================================== */}
                    {wikiMenuState && wikiMenuState.blockId === block.id && (
                      <div
                        dir="rtl"
                        className="absolute left-0 top-full mt-1.5 z-50 w-80 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl overflow-hidden font-sans-ui"
                      >
                        <div className="px-3 py-2 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] flex items-center justify-between text-[11px] text-[#78716C]">
                          <span className="font-semibold">
                            پیوند به رساله داخلی ([[{wikiMenuState.query}]])
                          </span>
                          <span className="font-mono-tabular">↵ پیوند</span>
                        </div>
                        <div className="max-h-56 overflow-y-auto p-1.5 space-y-0.5">
                          {filteredWikiPosts.map((target, wIdx) => {
                            const isSelected = wIdx === wikiMenuState.selectedIndex;
                            return (
                              <button
                                key={target.id}
                                type="button"
                                onMouseEnter={() =>
                                  setWikiMenuState((prev) =>
                                    prev ? { ...prev, selectedIndex: wIdx } : null
                                  )
                                }
                                onClick={() => insertWikiLinkIntoBlock(block.id, target)}
                                className={`w-full text-right px-2.5 py-2 rounded-md transition-colors ${
                                  isSelected
                                    ? 'bg-[#9A3412] text-white'
                                    : 'hover:bg-[#EBE6DF] dark:hover:bg-[#262320]'
                                }`}
                              >
                                <div className="text-xs font-medium truncate">
                                  {target.title}
                                </div>
                                <div
                                  className={`text-[11px] truncate ${
                                    isSelected ? 'text-white/80' : 'text-[#78716C]'
                                  }`}
                                >
                                  {String(target.fields.type || target.tags[0] || 'رساله پژوهشی')} ·{' '}
                                  {target.status === 'RELEASED' ? 'منتشر شده' : 'پیش‌نویس'}
                                </div>
                              </button>
                            );
                          })}
                          {filteredWikiPosts.length === 0 && (
                            <div className="py-4 text-center text-xs text-[#78716C]">
                              رساله‌ای منطبق یافت نشد. راهنمایی: برای الصاق فایل‌های رسانه از ![[ استفاده کنید.
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ==================================================================== */}
                    {/* FLOATING `#tag` OBSIDIAN HASHTAG AUTOCOMPLETE MENU                   */}
                    {/* ==================================================================== */}
                    {tagMenuState && tagMenuState.blockId === block.id && (
                      <div
                        dir="rtl"
                        className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl overflow-hidden font-sans-ui"
                      >
                        <div className="px-3 py-1.5 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] flex items-center justify-between text-[11px] text-[#78716C]">
                          <span className="font-semibold">برچسب (#{tagMenuState.query})</span>
                          <span className="font-mono-tabular">↵</span>
                        </div>
                        <div className="max-h-48 overflow-y-auto p-1 space-y-0.5">
                          {filteredTags.map((t, tIdx) => {
                            const isSelected = tIdx === tagMenuState.selectedIndex;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onMouseEnter={() =>
                                  setTagMenuState((prev) =>
                                    prev ? { ...prev, selectedIndex: tIdx } : null
                                  )
                                }
                                onClick={() => insertHashtagIntoBlock(block.id, t.name)}
                                className={`w-full text-right px-2.5 py-1.5 rounded flex items-center gap-2 text-xs ${
                                  isSelected
                                    ? 'bg-[#9A3412] text-white'
                                    : 'hover:bg-[#EBE6DF] dark:hover:bg-[#262320]'
                                }`}
                              >
                                <Hash className="w-3 h-3 shrink-0" />
                                <span>{t.name}</span>
                              </button>
                            );
                          })}
                          {filteredTags.length === 0 && tagMenuState.query && (
                            <button
                              type="button"
                              onClick={() => insertHashtagIntoBlock(block.id, tagMenuState.query)}
                              className="w-full text-right px-2.5 py-1.5 rounded bg-[#9A3412] text-white text-xs flex items-center gap-2"
                            >
                              <Plus className="w-3 h-3" />
                              <span>افزودن برچسب #{tagMenuState.query}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ==================================================================== */}
                    {/* FLOATING `> [!` OBSIDIAN CALLOUT VARIANT PICKER                      */}
                    {/* ==================================================================== */}
                    {calloutMenuState && calloutMenuState.blockId === block.id && (
                      <div
                        dir="rtl"
                        className="absolute left-0 top-full mt-1.5 z-50 w-72 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl overflow-hidden font-sans-ui"
                      >
                        <div className="px-3 py-1.5 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] flex items-center justify-between text-[11px] text-[#78716C]">
                          <span className="font-semibold">نوع کادر یادداشت ابسیدین</span>
                          <span className="font-mono-tabular">↵</span>
                        </div>
                        <div className="max-h-56 overflow-y-auto p-1 space-y-0.5">
                          {filteredCalloutVariants.map((c, cIdx) => {
                            const isSelected = cIdx === calloutMenuState.selectedIndex;
                            return (
                              <button
                                key={c.variant}
                                type="button"
                                onMouseEnter={() =>
                                  setCalloutMenuState((prev) =>
                                    prev ? { ...prev, selectedIndex: cIdx } : null
                                  )
                                }
                                onClick={() => {
                                  updateBlock(block.id, {
                                    type: 'callout',
                                    calloutVariant: c.variant,
                                    calloutTitle:
                                      c.variant.charAt(0).toUpperCase() + c.variant.slice(1),
                                    content: '',
                                  });
                                  setCalloutMenuState(null);
                                }}
                                className={`w-full text-right px-2.5 py-1.5 rounded flex items-center justify-between text-xs ${
                                  isSelected
                                    ? 'bg-[#9A3412] text-white'
                                    : 'hover:bg-[#EBE6DF] dark:hover:bg-[#262320]'
                                }`}
                              >
                                <span className="font-mono-tabular font-semibold">{c.label}</span>
                                <span
                                  className={`text-[11px] truncate ml-2 ${
                                    isSelected ? 'text-white/80' : 'text-[#78716C]'
                                  }`}
                                >
                                  {c.description}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* CLICKABLE BOTTOM CANVAS AREA (Click below last line to continue writing seamlessly) */}
              {!isLockedByOther && (
                <div
                  onClick={() => {
                    const last = blocks[blocks.length - 1];
                    if (last && last.type === 'paragraph' && last.content === '') {
                      focusBlock(last.id, 'start');
                    } else {
                      const newId = `blk-${Math.random().toString(36).slice(2, 8)}`;
                      setBlocks((prev) => [
                        ...prev,
                        { id: newId, type: 'paragraph', content: '', direction },
                      ]);
                      setTimeout(() => focusBlock(newId, 'start'), 10);
                    }
                  }}
                  className="h-20 cursor-text flex items-start pt-4 text-xs text-[#78716C]/40 hover:text-[#78716C]/70 transition-colors font-sans-ui select-none"
                >
                  <span>
                    Click anywhere to continue writing, or type '/' for blocks, '[[' for WikiLinks, '![[' for media/video…
                  </span>
                </div>
              )}

              {/* 8. OPTIONAL RESOURCES & REFERENCES FOOTER ON DOCUMENT CANVAS */}
              <div
                dir={direction === 'RTL' ? 'rtl' : 'ltr'}
                className="mt-8 pt-6 border-t border-[#E7E2D8] dark:border-[#2E2A27] font-sans-ui space-y-2"
              >
                <div className="flex items-center justify-between text-xs text-[#78716C]">
                  <span className="font-semibold uppercase tracking-wider text-[11px] font-mono-tabular">
                    Resources &amp; Archival References (Optional)
                  </span>
                  <span className="text-[11px] font-mono-tabular">
                    Supports [[WikiLinks]], citations, or URLs separated by · or newlines
                  </span>
                </div>
                <AutoResizeTextarea
                  dir={direction === 'RTL' ? 'rtl' : 'ltr'}
                  disabled={isLockedByOther}
                  value={String(fields.resources || '')}
                  onChange={(val) =>
                    setFields((prev) => ({
                      ...prev,
                      resources: val,
                    }))
                  }
                  onKeyDown={() => {}}
                  placeholder="Add optional bibliography, archival sources, [[Internal Post Links]], or external URLs…"
                  className="w-full p-3 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/40 dark:bg-[#1C1917]/50 text-xs font-mono-tabular text-[#292524] dark:text-[#E7E5E4] placeholder:text-[#78716C]/50"
                />
                {fields.resources && (
                  <div className="pt-1 text-xs text-[#57534E] dark:text-[#A8A29E] space-y-1">
                    {String(fields.resources)
                      .split(/\n|·/)
                      .map((r) => r.trim())
                      .filter(Boolean)
                      .map((item, rIdx) => (
                        <div key={rIdx} className="flex items-start gap-2">
                          <span className="text-[#9A3412] font-mono-tabular">[{rIdx + 1}]</span>
                          <span>
                            {renderInlineObsidianContent(
                              item,
                              allPosts,
                              onNavigatePost,
                              vaultAssets
                            )}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* READER PREVIEW MODE */}
        {editorMode === 'preview' && (
          <div className="pt-2" dir={direction === 'RTL' ? 'rtl' : 'ltr'}>
            {coverImage && (
              <div className="mb-8 rounded-lg overflow-hidden border border-[#E7E2D8] dark:border-[#2E2A27]">
                <ImageWithFallback
                  src={coverImage}
                  alt={title}
                  controls={true}
                  className="w-full max-h-[420px] object-cover"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 mb-3 text-xs font-sans-ui">
              <span className="px-2.5 py-0.5 rounded bg-[#9A3412]/15 text-[#9A3412] dark:text-[#FB923C] font-semibold">
                {String(fields.type || selectedTags[0] || 'Monograph')}
              </span>
              {fields.subSubtitle && (
                <>
                  <span aria-hidden="true" className="text-[#78716C]">
                    ·
                  </span>
                  <span className="font-serif-display font-semibold text-[#57534E] dark:text-[#A8A29E]">
                    {String(fields.subSubtitle)}
                  </span>
                </>
              )}
              {selectedTags.length > 0 && (
                <>
                  <span aria-hidden="true" className="text-[#78716C]">
                    ·
                  </span>
                  <span className="text-[#78716C]">
                    {selectedTags.map((t) => `#${t}`).join('  ')}
                  </span>
                </>
              )}
            </div>

            <h1 className="text-3xl sm:text-5xl font-serif-display font-black text-[#0C0A09] dark:text-[#FAF8F5] mb-3 leading-tight">
              {title}
            </h1>

            {fields.subtitle && (
              <p className="text-xl sm:text-2xl font-serif-display font-bold text-[#292524] dark:text-[#E7E5E4] mb-6 leading-relaxed">
                {String(fields.subtitle)}
              </p>
            )}

            {(fields.abstract || fields.description) && (
              <div className="mb-8 p-4 rounded-lg border-l-2 border-[#9A3412] bg-[#F4EFE6]/70 dark:bg-[#1C1917] font-serif-prose text-base text-[#292524] dark:text-[#E7E5E4] leading-relaxed">
                <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-[#9A3412] dark:text-[#FB923C] mb-1 font-sans-ui">
                  Abstract
                </div>
                {String(fields.abstract || fields.description)}
              </div>
            )}

            <BlockRenderer
              blocks={blocks}
              allPosts={allPosts}
              onNavigatePost={onNavigatePost}
              documentDirection={direction}
              justifyParagraphs={justifyParagraphs}
              vaultAssets={vaultAssets}
            />

            {fields.resources && (
              <div className="mt-12 pt-6 border-t border-[#E7E2D8] dark:border-[#2E2A27] font-sans-ui">
                <h3 className="text-xs font-mono-tabular uppercase tracking-wider text-[#78716C] mb-3">
                  Resources &amp; Archival References
                </h3>
                <ul className="space-y-1.5 text-xs text-[#57534E] dark:text-[#A8A29E]">
                  {String(fields.resources)
                    .split(/\n|·/)
                    .map((r) => r.trim())
                    .filter(Boolean)
                    .map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="font-mono-tabular text-[#9A3412]">[{idx + 1}]</span>
                        <span>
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
              </div>
            )}
          </div>
        )}

        {/* OBSIDIAN .MD RAW SOURCE MODE */}
        {editorMode === 'markdown' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-3">
              <div>
                <h3 className="text-sm font-semibold">Synchronized Obsidian Markdown (.md)</h3>
                <p className="text-xs text-[#78716C]">
                  Full YAML frontmatter (title, subtitle, type, subSubtitle, abstract, resources, tags) + Obsidian syntax.
                </p>
              </div>
              <button
                type="button"
                disabled={isLockedByOther}
                onClick={() => {
                  const resolvedAttachments = vaultAssets.map((a) => ({
                    originalPath: a.originalName,
                    basename: a.originalName,
                    url: a.publicUrl,
                    mediaAssetId: a.id,
                    sha256Hash: a.sha256Hash,
                    mimeType: a.mimeType,
                  }));
                  const parsed = parseObsidianMarkdown(rawMdDraft, title, resolvedAttachments);
                  setTitle(parsed.title);
                  setBlocks(parsed.blocks);
                  setDirection(parsed.direction);
                  setFields((prev) => {
                    const next = { ...prev };
                    for (const [k, v] of Object.entries(parsed.frontmatter)) {
                      if (k === 'title' || k === 'tags' || k === 'cover') continue;
                      if (!Array.isArray(v)) next[k] = v;
                    }
                    if (next.abstract) next.description = next.abstract;
                    return next;
                  });
                  if (parsed.tags.length > 0) {
                    setSelectedTags(parsed.tags);
                  }
                  setEditorMode('write');
                }}
                className="px-3.5 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12]"
              >
                Apply Markdown to Document Canvas
              </button>
            </div>
            <textarea
              rows={24}
              value={rawMdDraft}
              onChange={(e) => setRawMdDraft(e.target.value)}
              className="w-full p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917] font-mono-tabular text-xs leading-relaxed focus:outline-none focus:border-[#9A3412]"
            />
          </div>
        )}

        {/* LIVE LOCAL KNOWLEDGE GRAPH VIEW IN EDITOR */}
        <div className="mt-14 pt-8 border-t border-[#E7E2D8] dark:border-[#2E2A27]">
          <KnowledgeGraphView
            posts={allPosts.map((p) =>
              p.id === post.id
                ? {
                    ...p,
                    title,
                    fields,
                    tags: selectedTags,
                    contentBlocks: blocks,
                  }
                : p
            )}
            centerPostId={post.id}
            onNavigatePost={onNavigatePost}
            heightClass="h-[340px]"
          />
        </div>
      </div>

      {/* MINIO VAULT ASSET PICKER & BINARY UPLOAD MODAL (Images, Videos, Audio) */}
      {mediaModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setMediaModalOpen(false)}
        >
          <div
            className="w-full max-w-3xl rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210]">
              <div>
                <h3 className="text-base font-serif-display font-semibold">
                  {mediaModalTarget?.mode === 'new-media-group'
                    ? 'درج نگارخانه ۴بخشی (انتخاب ۲ تا ۶ تصویر یا ویدیو)'
                    : 'مخزن رسانه‌ای MinIO (تصاویر و ویدیوها · حذف تکرار با SHA-256)'}
                </h3>
                <p className="text-xs text-[#78716C]">
                  انتخاب فایل از مخزن یا بارگذاری مستقیم تصاویر و ویدیوهای مستندات تاریخی.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileUploadInputRef}
                  type="file"
                  accept="image/*,video/*,audio/*,.mp4,.webm,.mov,.m4v,.ogv,.mkv,.avi,.mp3,.wav,.ogg,.m4a,.pdf"
                  multiple
                  onChange={handleUploadNewMediaToMinio}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isUploadingMedia}
                  onClick={() => fileUploadInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isUploadingMedia ? 'در حال بارگذاری…' : 'بارگذاری تصویر / ویدیو'}</span>
                </button>
              </div>
            </div>

            <div className="p-6 max-h-[65vh] overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-3">
              {vaultAssets.map((asset) => {
                const isSelected = selectedForGroup.includes(asset.id);
                return (
                  <div
                    key={asset.id}
                    onClick={() => {
                      if (mediaModalTarget?.mode === 'new-media-group') {
                        setSelectedForGroup((prev) =>
                          isSelected ? prev.filter((id) => id !== asset.id) : [...prev, asset.id]
                        );
                      } else {
                        applySelectedVaultAsset(asset);
                      }
                    }}
                    className={`group relative rounded-md overflow-hidden border cursor-pointer transition-all ${
                      isSelected
                        ? 'border-[#9A3412] ring-2 ring-[#9A3412]'
                        : 'border-[#E7E2D8] dark:border-[#2E2A27] hover:border-[#9A3412]'
                    }`}
                  >
                    <div className="aspect-[4/3] bg-[#EBE6DF]">
                      <ImageWithFallback
                        src={asset.publicUrl}
                        alt={asset.originalName}
                        mimeType={asset.mimeType}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-2 bg-[#F4EFE6] dark:bg-[#141210]">
                      <div className="text-xs font-medium truncate">{asset.originalName}</div>
                      <div className="text-[10px] font-mono-tabular text-[#78716C] truncate">
                        {formatBytes(asset.sizeBytes)} · SHA256: {asset.sha256Hash.slice(0, 8)}…
                      </div>
                    </div>
                    {isSelected && (
                      <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-[#9A3412] text-white flex items-center justify-center">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between px-6 py-3.5 border-t border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210]">
              <span className="text-xs text-[#78716C]">
                {mediaModalTarget?.mode === 'new-media-group'
                  ? `${selectedForGroup.length} قلم انتخاب شد (برای مشاهده برچسب +N بیش از ۴ مورد انتخاب نمایید)`
                  : 'برای درج فوری در سند، روی هر قلم کلیک کنید'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMediaModalOpen(false)}
                  className="px-3 py-1.5 rounded text-xs text-[#78716C] hover:text-[#1C1917]"
                >
                  بستن
                </button>
                {mediaModalTarget?.mode === 'new-media-group' && (
                  <button
                    type="button"
                    disabled={selectedForGroup.length === 0}
                    onClick={createMediaGroupFromSelection}
                    className="px-4 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] disabled:opacity-40"
                  >
                    درج نگارخانه {selectedForGroup.length} موردی
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
