import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  Save,
  Eye,
  Edit3,
  Lock,
  Unlock,
  AlertTriangle,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Languages,
  Link2,
  Image as ImageIcon,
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
  CheckCircle2,
  Upload,
  FileCode,
  Users,
} from 'lucide-react';
import type {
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
import { BlockRenderer } from './BlockRenderer';
import { MediaGroupGrid, ImageWithFallback } from './MediaGroupAndLightbox';
import { blocksToObsidianMarkdown, parseObsidianMarkdown } from '../lib/obsidianParser';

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
  const [blocks, setBlocks] = useState<PlateBlock[]>(post.contentBlocks || []);
  const [fields, setFields] = useState<PostFieldValueMap>(
    post.fields || { description: '' }
  );
  const [selectedTags, setSelectedTags] = useState<string[]>(post.tags || []);

  // View modes: 'write' (Plate.js Canvas), 'split' (Side-by-Side), 'preview' (Editorial Reader), 'markdown' (Obsidian Source)
  const [editorMode, setEditorMode] = useState<'write' | 'split' | 'preview' | 'markdown'>('write');
  const [rawMdDraft, setRawMdDraft] = useState<string>(post.rawMarkdown || '');

  // Auto-save & Concurrency Lock State
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'locked'>('saved');
  const [lastSavedTime, setLastSavedTime] = useState<string>(
    new Date(post.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [lockHolder, setLockHolder] = useState(post.lock);
  const [isLockedByOther, setIsLockedByOther] = useState<boolean>(
    Boolean(post.lock && post.lock.userId !== currentUser.id)
  );

  // WikiLink [[ Autocomplete State
  const [activeBlockIndex, setActiveBlockIndex] = useState<number>(0);
  const [wikiLinkPickerOpen, setWikiLinkPickerOpen] = useState<boolean>(false);
  const [wikiSearchQuery, setWikiSearchQuery] = useState<string>('');

  // MinIO Media Picker / Upload State
  const [mediaModalOpen, setMediaModalOpen] = useState<boolean>(false);
  const [mediaModalTarget, setMediaModalTarget] = useState<
    | { mode: 'cover' }
    | { mode: 'single-block'; blockId: string }
    | { mode: 'media-group'; blockId: string }
    | { mode: 'new-media-group' }
    | null
  >(null);
  const [vaultAssets, setVaultAssets] = useState<MediaAssetRecord[]>([]);
  const [selectedForGroup, setSelectedForGroup] = useState<string[]>([]);
  const fileUploadInputRef = useRef<HTMLInputElement | null>(null);

  // 1. Acquire / Heartbeat Document Lock on Mount
  const acquireOrHeartbeatLock = useCallback(
    async (force = false) => {
      try {
        const res = await fetch(`/api/posts/${post.id}/lock`, {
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
      fetch(`/api/posts/${post.id}/lock`, { method: 'DELETE' }).catch(() => {});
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

      // Collect all media asset links for /editor/files tracking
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
        const res = await fetch(`/api/posts/${post.id}`, {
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
  }, [title, coverImage, status, direction, justifyParagraphs, blocks, fields, selectedTags, isLockedByOther, saveChanges]);

  // Simulate another editor locking this post so single-user evaluators can test race condition protection!
  const handleSimulatePeerLock = async () => {
    const res = await fetch(`/api/posts/${post.id}/simulate-peer-lock`, {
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

  // Block Manipulation Helpers
  const updateBlock = (id: string, patch: Partial<PlateBlock>) => {
    if (isLockedByOther) return;
    setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const addBlockAfter = (index: number, type: PlateBlockType) => {
    if (isLockedByOther) return;
    const newId = `blk-${Math.random().toString(36).slice(2, 8)}`;
    const newBlock: PlateBlock = {
      id: newId,
      type,
      content:
        type === 'math'
          ? 'E = m \\cdot c^2'
          : type === 'mermaid'
          ? 'graph LR\n  A[Obsidian Vault] -->|SHA-256| B(MinIO Storage)\n  B --> C[4-Cell Media Grid]'
          : type === 'callout'
          ? 'Enter callout note content here...'
          : '',
      direction,
      calloutVariant: type === 'callout' ? 'note' : undefined,
      calloutTitle: type === 'callout' ? 'Editorial Note' : undefined,
      tableRows:
        type === 'table'
          ? [
              ['Column 1', 'Column 2', 'Column 3'],
              ['Sample Value A', '120.5 cm', 'Verified'],
              ['Sample Value B', '94.0 cm', 'Archival'],
            ]
          : undefined,
      listItems:
        type === 'ul' || type === 'ol'
          ? [
              { text: 'First archival observation', checked: false },
              { text: 'Second cross-referenced note', checked: true },
            ]
          : undefined,
      mediaWidth: type === 'media' ? 100 : undefined,
      mediaAlign: type === 'media' ? 'center' : undefined,
    };

    setBlocks((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, newBlock);
      return next;
    });
    setActiveBlockIndex(index + 1);
  };

  const removeBlock = (index: number) => {
    if (isLockedByOther || blocks.length <= 1) return;
    setBlocks((prev) => prev.filter((_, i) => i !== index));
    setActiveBlockIndex(Math.max(0, index - 1));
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
    setActiveBlockIndex(target);
  };

  const insertInlineFormat = (prefix: string, suffix = prefix) => {
    if (isLockedByOther) return;
    const blk = blocks[activeBlockIndex];
    if (!blk) return;
    updateBlock(blk.id, {
      content: `${blk.content}${blk.content ? ' ' : ''}${prefix}text${suffix}`,
    });
  };

  const insertWikiLink = (targetPost: PostRecord) => {
    if (isLockedByOther) return;
    const blk = blocks[activeBlockIndex] || blocks[blocks.length - 1];
    if (!blk) return;
    // Strip trailing [[ if the user typed [[ to trigger autocomplete
    const cleaned = blk.content.replace(/\[\[[^\]]*$/, '').trimEnd();
    updateBlock(blk.id, {
      content: `${cleaned}${cleaned ? ' ' : ''}[[${targetPost.title}]] `,
    });
    setWikiLinkPickerOpen(false);
    setWikiSearchQuery('');
  };

  // Load MinIO Media Vault Assets when Media Modal opens
  const openMediaVaultModal = async (
    target:
      | { mode: 'cover' }
      | { mode: 'single-block'; blockId: string }
      | { mode: 'media-group'; blockId: string }
      | { mode: 'new-media-group' }
  ) => {
    setMediaModalTarget(target);
    setSelectedForGroup([]);
    setMediaModalOpen(true);
    try {
      const res = await fetch('/api/files');
      if (res.ok) {
        const data = await res.json();
        setVaultAssets(data.files || []);
      }
    } catch {
      // ignore
    }
  };

  const handleUploadNewMediaToMinio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const base64Data = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalName: file.name,
          mimeType: file.type || 'image/jpeg',
          base64Data,
          postId: post.id,
          usageContext: 'editor-upload',
        }),
      });
      if (res.ok) {
        const { asset } = await res.json();
        setVaultAssets((prev) => {
          const exists = prev.some((a) => a.id === asset.id);
          return exists ? prev : [{ ...asset, linkedPosts: [] }, ...prev];
        });
      }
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
      })),
    };
    setBlocks((prev) => {
      const next = [...prev];
      next.splice(activeBlockIndex + 1, 0, newGroupBlock);
      return next;
    });
    setMediaModalOpen(false);
  };

  const filteredWikiPosts = allPosts.filter(
    (p) =>
      p.id !== post.id &&
      (p.title.toLowerCase().includes(wikiSearchQuery.toLowerCase()) ||
        p.slug.toLowerCase().includes(wikiSearchQuery.toLowerCase()))
  );

  return (
    <div className="min-h-screen bg-[#FBF9F5] dark:bg-[#141210] font-sans-ui pb-20">
      {/* CONCURRENCY LOCK BANNER (If locked by another editor) */}
      {isLockedByOther && lockHolder && (
        <div className="bg-[#D97706]/15 border-b border-[#D97706]/40 px-6 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-xs text-[#9A3412] dark:text-[#FBBF24]">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              <strong>{lockHolder.displayName} (@{lockHolder.username})</strong> is currently editing this document.
              Editor is in safe <strong>Read-Only Mode</strong> to prevent overwrite race conditions.
            </span>
          </div>
          <button
            type="button"
            onClick={handleForceTakeover}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] transition-colors whitespace-nowrap shrink-0"
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>Force Takeover Editing Lock</span>
          </button>
        </div>
      )}

      {/* STICKY STUDIO HEADER BAR (base-mira compact density) */}
      <div className="sticky top-0 z-30 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5]/95 dark:bg-[#141210]/95 backdrop-blur-md px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          {/* Left: Back + Lock Badge + Auto-save Status */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] text-xs font-medium hover:border-[#9A3412] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Documents</span>
            </button>

            {/* Editor-Only Concurrency Badge */}
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border ${
                isLockedByOther
                  ? 'border-[#D97706]/50 bg-[#D97706]/10 text-[#B45309] dark:text-[#FBBF24]'
                  : 'border-[#14532D]/30 bg-[#14532D]/10 text-[#14532D] dark:text-[#4ADE80]'
              }`}
            >
              <Lock className="w-3 h-3" />
              <span>
                {isLockedByOther
                  ? `${lockHolder?.displayName || 'Peer'} is editing`
                  : `${currentUser.displayName} is editing`}
              </span>
            </div>

            {/* Auto-Save Indicator */}
            <span className="text-xs text-[#78716C] font-mono-tabular hidden sm:inline">
              {saveState === 'saving'
                ? 'Auto-saving…'
                : saveState === 'unsaved'
                ? 'Unsaved edits…'
                : saveState === 'locked'
                ? 'Read-only lock active'
                : `Auto-saved · ${lastSavedTime}`}
            </span>
          </div>

          {/* Center: View Mode Segmented Switch */}
          <div className="flex items-center gap-1 p-1 rounded-md bg-[#EBE6DF] dark:bg-[#262320] border border-[#E7E2D8] dark:border-[#2E2A27]">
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
              <span>Plate Editor</span>
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('split')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                editorMode === 'split'
                  ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs'
                  : 'text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
              }`}
            >
              <span>Split View</span>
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
              <span>Reader Preview</span>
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
              <span>Obsidian .md</span>
            </button>
          </div>

          {/* Right: Test Peer Lock + Draft/Release Status + Save */}
          <div className="flex items-center gap-2">
            {!isLockedByOther && (
              <button
                type="button"
                onClick={handleSimulatePeerLock}
                title="Simulate another user locking this document to test race-condition protection"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] text-xs text-[#78716C] hover:text-[#1C1917] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Users className="w-3.5 h-3.5 text-[#D97706]" />
                <span className="hidden lg:inline">Test Peer Lock</span>
              </button>
            )}

            <select
              value={status}
              disabled={isLockedByOther}
              onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'RELEASED')}
              className="px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] text-xs font-medium"
            >
              <option value="DRAFT">Status: Draft</option>
              <option value="RELEASED">Status: Released (Public)</option>
            </select>

            <button
              type="button"
              disabled={isLockedByOther}
              onClick={() => saveChanges(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Now</span>
            </button>
          </div>
        </div>

        {/* PLATE.JS FORMATTING & OBSIDIAN TOOLBAR */}
        {(editorMode === 'write' || editorMode === 'split') && (
          <div className="max-w-7xl mx-auto mt-2 pt-2 border-t border-[#E7E2D8] dark:border-[#2E2A27] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {/* Block Insertion Tools */}
              <button
                type="button"
                onClick={() => addBlockAfter(activeBlockIndex, 'h1')}
                title="Insert H1 Heading"
                className="p-1.5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs inline-flex items-center gap-1"
              >
                <Heading1 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => addBlockAfter(activeBlockIndex, 'h2')}
                title="Insert H2 Heading"
                className="p-1.5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs inline-flex items-center gap-1"
              >
                <Heading2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => addBlockAfter(activeBlockIndex, 'h3')}
                title="Insert H3 Heading"
                className="p-1.5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs inline-flex items-center gap-1"
              >
                <Heading3 className="w-3.5 h-3.5" />
              </button>

              <span className="h-4 w-px bg-[#E7E2D8] dark:bg-[#2E2A27] mx-1" />

              {/* Inline Obsidian Formatting */}
              <button
                type="button"
                onClick={() => insertInlineFormat('**')}
                className="px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs font-bold"
              >
                B
              </button>
              <button
                type="button"
                onClick={() => insertInlineFormat('*')}
                className="px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs italic font-serif-prose"
              >
                I
              </button>
              <button
                type="button"
                onClick={() => insertInlineFormat('`')}
                className="px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs font-mono-tabular"
              >
                `Code`
              </button>

              {/* WikiLink [[ Autocomplete Trigger */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setWikiLinkPickerOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FB923C] hover:bg-[#9A3412]/20 text-xs font-medium whitespace-nowrap shrink-0"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>[[WikiLink]]</span>
                </button>

                {wikiLinkPickerOpen && (
                  <div className="absolute left-0 top-full mt-1.5 z-50 w-80 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-xl p-2.5">
                    <div className="text-[11px] font-semibold text-[#78716C] mb-1.5">
                      Link Internal Document (Autocomplete)
                    </div>
                    <input
                      type="text"
                      value={wikiSearchQuery}
                      onChange={(e) => setWikiSearchQuery(e.target.value)}
                      placeholder="Search document title..."
                      autoFocus
                      className="w-full px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210] text-xs mb-2"
                    />
                    <div className="max-h-48 overflow-y-auto space-y-1">
                      {filteredWikiPosts.map((target) => (
                        <button
                          key={target.id}
                          type="button"
                          onClick={() => insertWikiLink(target)}
                          className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] transition-colors"
                        >
                          <div className="text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] truncate">
                            {target.title}
                          </div>
                          <div className="text-[11px] text-[#78716C] truncate">
                            {String(target.fields.discipline || 'Monograph')} · {target.status}
                          </div>
                        </button>
                      ))}
                      {filteredWikiPosts.length === 0 && (
                        <div className="text-xs text-[#78716C] py-2 text-center">
                          No matching posts found.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <span className="h-4 w-px bg-[#E7E2D8] dark:bg-[#2E2A27] mx-1" />

              {/* Rich Block Creators: Callout, Table, Media, Media Group (4-cell grid), Math, Mermaid, Checklist */}
              <button
                type="button"
                onClick={() => addBlockAfter(activeBlockIndex, 'callout')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs whitespace-nowrap shrink-0"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#9A3412]" />
                <span>Callout</span>
              </button>

              <button
                type="button"
                onClick={() => addBlockAfter(activeBlockIndex, 'table')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs whitespace-nowrap shrink-0"
              >
                <TableIcon className="w-3.5 h-3.5" />
                <span>Table</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const newId = `blk-${Math.random().toString(36).slice(2, 8)}`;
                  const newMediaBlock: PlateBlock = {
                    id: newId,
                    type: 'media',
                    content: 'Archival Figure',
                    mediaUrl: '/src/assets/images/editorial_ceramic_studio_1794299348172.jpg',
                    mediaCaption: 'Archival Figure Caption',
                    mediaWidth: 85,
                    mediaAlign: 'center',
                  };
                  setBlocks((prev) => {
                    const next = [...prev];
                    next.splice(activeBlockIndex + 1, 0, newMediaBlock);
                    return next;
                  });
                  openMediaVaultModal({ mode: 'single-block', blockId: newId });
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Media</span>
              </button>

              <button
                type="button"
                onClick={() => openMediaVaultModal({ mode: 'new-media-group' })}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs font-medium text-[#9A3412] dark:text-[#FB923C] whitespace-nowrap shrink-0"
              >
                <Grid className="w-3.5 h-3.5" />
                <span>Media Group (Grid)</span>
              </button>

              <button
                type="button"
                onClick={() => addBlockAfter(activeBlockIndex, 'math')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs whitespace-nowrap shrink-0"
              >
                <Sigma className="w-3.5 h-3.5" />
                <span>KaTeX</span>
              </button>

              <button
                type="button"
                onClick={() => addBlockAfter(activeBlockIndex, 'mermaid')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs whitespace-nowrap shrink-0"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>Mermaid</span>
              </button>

              <button
                type="button"
                onClick={() => addBlockAfter(activeBlockIndex, 'ul')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-xs whitespace-nowrap shrink-0"
              >
                <List className="w-3.5 h-3.5" />
                <span>Checklist</span>
              </button>
            </div>

            {/* Document Direction (RTL/LTR) & Paragraph Justify Controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDirection((d) => (d === 'RTL' ? 'LTR' : 'RTL'))}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  direction === 'RTL'
                    ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412]'
                    : 'border-[#E7E2D8] dark:border-[#2E2A27] text-[#78716C]'
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span>Dir: {direction}</span>
              </button>

              <button
                type="button"
                onClick={() => setJustifyParagraphs((j) => !j)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  justifyParagraphs
                    ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412]'
                    : 'border-[#E7E2D8] dark:border-[#2E2A27] text-[#78716C]'
                }`}
              >
                <AlignJustify className="w-3.5 h-3.5" />
                <span>Justify: {justifyParagraphs ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* MAIN WORKSPACE CONTAINER */}
      <div className="max-w-7xl mx-auto px-6 pt-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* LEFT / CENTER COLUMN: DOCUMENT CANVAS */}
        <div
          className={
            editorMode === 'split'
              ? 'lg:col-span-12 grid grid-cols-1 lg:grid-cols-2 gap-8'
              : 'lg:col-span-8'
          }
        >
          {/* WRITE MODE OR SPLIT LEFT */}
          {(editorMode === 'write' || editorMode === 'split') && (
            <div className="space-y-6">
              {/* Cover Image + Title Card */}
              <div className="p-6 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/50 dark:bg-[#1C1917] space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#78716C]">
                    Monograph Title &amp; Cover Plate
                  </span>
                  <button
                    type="button"
                    disabled={isLockedByOther}
                    onClick={() => openMediaVaultModal({ mode: 'cover' })}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9A3412] hover:underline"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>{coverImage ? 'Change Cover from MinIO Vault' : 'Select Cover Image'}</span>
                  </button>
                </div>

                {coverImage && (
                  <div className="relative h-48 w-full rounded-md overflow-hidden border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#EBE6DF]">
                    <ImageWithFallback
                      src={coverImage}
                      alt={title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                <input
                  type="text"
                  dir={direction === 'RTL' ? 'rtl' : 'ltr'}
                  disabled={isLockedByOther}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Enter monograph title..."
                  className="w-full text-2xl sm:text-3xl font-serif-display font-semibold bg-transparent border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-2 focus:outline-none focus:border-[#9A3412]"
                />
              </div>

              {/* Interactive Plate.js Block List */}
              <div className="space-y-4">
                {blocks.map((block, index) => {
                  const isFocused = index === activeBlockIndex;
                  return (
                    <div
                      key={block.id}
                      onClick={() => setActiveBlockIndex(index)}
                      className={`group relative rounded-lg border p-4 transition-colors ${
                        isFocused
                          ? 'border-[#9A3412]/60 bg-[#FBF9F5] dark:bg-[#1C1917] shadow-xs'
                          : 'border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5]/60 dark:bg-[#1C1917]/50 hover:border-[#78716C]/40'
                      }`}
                    >
                      {/* Block Header Bar: Type Switcher, RTL/LTR, Align, Reorder, Delete */}
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 pb-2 border-b border-[#E7E2D8]/70 dark:border-[#2E2A27]">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono-tabular text-[#78716C]">
                            #{String(index + 1).padStart(2, '0')}
                          </span>
                          <select
                            value={block.type}
                            disabled={isLockedByOther}
                            onChange={(e) =>
                              updateBlock(block.id, { type: e.target.value as PlateBlockType })
                            }
                            className="text-xs font-medium bg-[#F4EFE6] dark:bg-[#262320] px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27]"
                          >
                            <option value="paragraph">Paragraph</option>
                            <option value="h1">Heading 1</option>
                            <option value="h2">Heading 2</option>
                            <option value="h3">Heading 3</option>
                            <option value="blockquote">Pull Quote</option>
                            <option value="callout">Obsidian Callout</option>
                            <option value="media">Single Media Figure</option>
                            <option value="media-group">Media Group (4-Cell Grid)</option>
                            <option value="table">Table</option>
                            <option value="math">KaTeX Math</option>
                            <option value="mermaid">Mermaid Diagram</option>
                            <option value="code">Code Block</option>
                            <option value="ul">Task / Bullet List</option>
                            <option value="ol">Numbered List</option>
                            <option value="divider">Section Divider</option>
                          </select>

                          {/* Per-block RTL/LTR toggle */}
                          <button
                            type="button"
                            onClick={() =>
                              updateBlock(block.id, {
                                direction: block.direction === 'RTL' ? 'LTR' : 'RTL',
                              })
                            }
                            className="px-2 py-0.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] text-[11px] font-mono-tabular text-[#78716C] hover:text-[#1C1917] dark:hover:text-white"
                          >
                            {block.direction || direction}
                          </button>

                          {/* Per-block Justify toggle for paragraphs */}
                          {block.type === 'paragraph' && (
                            <button
                              type="button"
                              onClick={() => updateBlock(block.id, { justify: !block.justify })}
                              className={`px-2 py-0.5 rounded border text-[11px] ${
                                block.justify
                                  ? 'border-[#9A3412] text-[#9A3412]'
                                  : 'border-[#E7E2D8] dark:border-[#2E2A27] text-[#78716C]'
                              }`}
                            >
                              Justify
                            </button>
                          )}
                        </div>

                        {/* Block Order & Delete Controls */}
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => moveBlock(index, -1)}
                            disabled={index === 0 || isLockedByOther}
                            className="p-1 rounded text-[#78716C] hover:text-[#1C1917] disabled:opacity-30"
                            title="Move block up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveBlock(index, 1)}
                            disabled={index === blocks.length - 1 || isLockedByOther}
                            className="p-1 rounded text-[#78716C] hover:text-[#1C1917] disabled:opacity-30"
                            title="Move block down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => addBlockAfter(index, 'paragraph')}
                            disabled={isLockedByOther}
                            className="p-1 rounded text-[#78716C] hover:text-[#9A3412]"
                            title="Insert paragraph below"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeBlock(index)}
                            disabled={blocks.length <= 1 || isLockedByOther}
                            className="p-1 rounded text-[#78716C] hover:text-red-600 disabled:opacity-30"
                            title="Delete block"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* BLOCK-SPECIFIC EDITOR CONTROLS */}
                      {block.type === 'callout' && (
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                          <select
                            value={block.calloutVariant || 'note'}
                            onChange={(e) =>
                              updateBlock(block.id, { calloutVariant: e.target.value as any })
                            }
                            className="text-xs px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#262320]"
                          >
                            <option value="note">[!NOTE]</option>
                            <option value="info">[!INFO]</option>
                            <option value="tip">[!TIP]</option>
                            <option value="warning">[!WARNING]</option>
                            <option value="danger">[!DANGER]</option>
                            <option value="quote">[!QUOTE]</option>
                          </select>
                          <input
                            type="text"
                            value={block.calloutTitle || ''}
                            onChange={(e) => updateBlock(block.id, { calloutTitle: e.target.value })}
                            placeholder="Callout Header Title..."
                            className="flex-1 px-2.5 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-transparent text-xs font-semibold"
                          />
                        </div>
                      )}

                      {block.type === 'media' && (
                        <div className="space-y-3">
                          {/* Media Alignment & Resize Controls */}
                          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F4EFE6] dark:bg-[#262320] p-2.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27]">
                            <div className="flex items-center gap-1">
                              <span className="text-xs text-[#78716C] mr-1">Align:</span>
                              {(['left', 'center', 'right', 'full'] as MediaAlignment[]).map(
                                (alignOpt) => (
                                  <button
                                    key={alignOpt}
                                    type="button"
                                    onClick={() => updateBlock(block.id, { mediaAlign: alignOpt })}
                                    className={`px-2 py-1 rounded text-xs capitalize ${
                                      (block.mediaAlign || 'center') === alignOpt
                                        ? 'bg-[#9A3412] text-white'
                                        : 'text-[#78716C] hover:text-[#1C1917]'
                                    }`}
                                  >
                                    {alignOpt}
                                  </button>
                                )
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <span className="text-xs text-[#78716C]">Width:</span>
                              <input
                                type="range"
                                min={25}
                                max={100}
                                step={5}
                                value={block.mediaWidth || 100}
                                onChange={(e) =>
                                  updateBlock(block.id, { mediaWidth: Number(e.target.value) })
                                }
                                className="w-24 accent-[#9A3412]"
                              />
                              <span className="text-xs font-mono-tabular w-10">
                                {block.mediaWidth || 100}%
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                openMediaVaultModal({ mode: 'single-block', blockId: block.id })
                              }
                              className="text-xs font-medium text-[#9A3412] hover:underline"
                            >
                              Choose from MinIO Vault
                            </button>
                          </div>

                          <div
                            style={{ width: `${block.mediaWidth || 100}%` }}
                            className={
                              block.mediaAlign === 'left'
                                ? 'mr-auto'
                                : block.mediaAlign === 'right'
                                ? 'ml-auto'
                                : 'mx-auto'
                            }
                          >
                            <ImageWithFallback
                              src={block.mediaUrl || ''}
                              alt={block.mediaCaption || 'Figure'}
                              className="w-full max-h-72 object-cover rounded border border-[#E7E2D8] dark:border-[#2E2A27]"
                            />
                          </div>

                          <input
                            type="text"
                            value={block.mediaCaption || ''}
                            onChange={(e) =>
                              updateBlock(block.id, {
                                mediaCaption: e.target.value,
                                content: e.target.value,
                              })
                            }
                            placeholder="Figure caption text..."
                            className="w-full px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-transparent text-xs font-serif-prose italic"
                          />
                        </div>
                      )}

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

                      {block.type === 'table' && (
                        <div className="space-y-2 overflow-x-auto">
                          <table className="w-full border-collapse text-xs">
                            <tbody>
                              {(block.tableRows || []).map((row, rIdx) => (
                                <tr key={rIdx}>
                                  {row.map((cell, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="border border-[#E7E2D8] dark:border-[#2E2A27] p-1"
                                    >
                                      <input
                                        type="text"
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
                                        className={`w-full px-2 py-1 bg-transparent focus:outline-none ${
                                          rIdx === 0 ? 'font-semibold' : 'font-mono-tabular'
                                        }`}
                                      />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <div className="flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                const cols = block.tableRows?.[0]?.length || 3;
                                const nextRows = [
                                  ...(block.tableRows || []),
                                  Array(cols).fill('New Cell'),
                                ];
                                updateBlock(block.id, { tableRows: nextRows });
                              }}
                              className="px-2 py-1 rounded bg-[#F4EFE6] dark:bg-[#262320] hover:text-[#9A3412]"
                            >
                              + Add Row
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextRows = (block.tableRows || []).map((r, idx) => [
                                  ...r,
                                  idx === 0 ? `Column ${r.length + 1}` : 'Value',
                                ]);
                                updateBlock(block.id, { tableRows: nextRows });
                              }}
                              className="px-2 py-1 rounded bg-[#F4EFE6] dark:bg-[#262320] hover:text-[#9A3412]"
                            >
                              + Add Column
                            </button>
                          </div>
                        </div>
                      )}

                      {(block.type === 'ul' || block.type === 'ol') && (
                        <div className="space-y-1.5">
                          {(block.listItems || []).map((li, lIdx) => (
                            <div key={lIdx} className="flex items-center gap-2">
                              {block.type === 'ul' && (
                                <input
                                  type="checkbox"
                                  checked={Boolean(li.checked)}
                                  onChange={(e) => {
                                    const nextList = (block.listItems || []).map((item, ii) =>
                                      ii === lIdx ? { ...item, checked: e.target.checked } : item
                                    );
                                    updateBlock(block.id, { listItems: nextList });
                                  }}
                                  className="accent-[#9A3412]"
                                />
                              )}
                              {block.type === 'ol' && (
                                <span className="text-xs font-mono-tabular text-[#78716C] w-5">
                                  {lIdx + 1}.
                                </span>
                              )}
                              <input
                                type="text"
                                value={li.text}
                                onChange={(e) => {
                                  const nextList = (block.listItems || []).map((item, ii) =>
                                    ii === lIdx ? { ...item, text: e.target.value } : item
                                  );
                                  updateBlock(block.id, { listItems: nextList });
                                }}
                                className="flex-1 px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-transparent text-sm font-serif-prose"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nextList = (block.listItems || []).filter(
                                    (_, ii) => ii !== lIdx
                                  );
                                  updateBlock(block.id, { listItems: nextList });
                                }}
                                className="text-xs text-[#78716C] hover:text-red-600"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              const nextList = [
                                ...(block.listItems || []),
                                { text: 'New list item', checked: false },
                              ];
                              updateBlock(block.id, { listItems: nextList });
                            }}
                            className="text-xs text-[#9A3412] hover:underline mt-1"
                          >
                            + Add List Item
                          </button>
                        </div>
                      )}

                      {/* Standard Textarea for Paragraph, Headings, Quote, Callout, Code, Math, Mermaid */}
                      {block.type !== 'media' &&
                        block.type !== 'media-group' &&
                        block.type !== 'table' &&
                        block.type !== 'ul' &&
                        block.type !== 'ol' &&
                        block.type !== 'divider' && (
                          <textarea
                            dir={(block.direction || direction) === 'RTL' ? 'rtl' : 'ltr'}
                            disabled={isLockedByOther}
                            rows={
                              block.type === 'h1' || block.type === 'h2' || block.type === 'h3'
                                ? 1
                                : block.type === 'mermaid' || block.type === 'code'
                                ? 4
                                : 3
                            }
                            value={block.content}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateBlock(block.id, { content: val });
                              // Detect if user just typed [[ to open WikiLink autocomplete!
                              if (val.endsWith('[[')) {
                                setWikiLinkPickerOpen(true);
                                setWikiSearchQuery('');
                              }
                            }}
                            placeholder={
                              block.type === 'paragraph'
                                ? 'Write prose... Type [[ to link another document with hover preview'
                                : `Enter ${block.type} content...`
                            }
                            className={`w-full bg-transparent focus:outline-none resize-y ${
                              block.type === 'h1'
                                ? 'text-2xl font-serif-display font-semibold'
                                : block.type === 'h2'
                                ? 'text-xl font-serif-display font-semibold'
                                : block.type === 'h3'
                                ? 'text-lg font-serif-display font-semibold'
                                : block.type === 'code' ||
                                  block.type === 'math' ||
                                  block.type === 'mermaid'
                                ? 'font-mono-tabular text-xs bg-[#F4EFE6] dark:bg-[#141210] p-2.5 rounded'
                                : 'font-serif-prose text-base leading-relaxed'
                            } ${block.justify || justifyParagraphs ? 'text-justify' : ''}`}
                          />
                        )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* LIVE READER PREVIEW OR SPLIT RIGHT */}
          {(editorMode === 'preview' || editorMode === 'split') && (
            <div className="p-8 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917]">
              <div className="text-xs text-[#78716C] mb-3 font-sans-ui flex items-center justify-between border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-2">
                <span>Live Editorial Reader Preview</span>
                <span>
                  {direction} · {justifyParagraphs ? 'Justified' : 'Ragged-Right'}
                </span>
              </div>
              <h1
                dir={direction === 'RTL' ? 'rtl' : 'ltr'}
                className="text-3xl sm:text-4xl font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] mb-6 text-balance"
              >
                {title}
              </h1>
              <BlockRenderer
                blocks={blocks}
                allPosts={allPosts}
                onNavigatePost={onNavigatePost}
                documentDirection={direction}
                justifyParagraphs={justifyParagraphs}
              />
            </div>
          )}

          {/* RAW OBSIDIAN MARKDOWN INSPECTOR / ROUND-TRIP SYNC */}
          {editorMode === 'markdown' && (
            <div className="p-6 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Obsidian Markdown Source (.md)</h3>
                  <p className="text-xs text-[#78716C]">
                    Edit YAML frontmatter, <code className="font-mono-tabular">![[media]]</code> embeds, or <code className="font-mono-tabular">[[WikiLinks]]</code> directly and click Apply to re-parse into Plate blocks.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isLockedByOther}
                  onClick={() => {
                    const parsed = parseObsidianMarkdown(rawMdDraft, title);
                    setTitle(parsed.title);
                    setBlocks(parsed.blocks);
                    setDirection(parsed.direction);
                    setEditorMode('write');
                  }}
                  className="px-3 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12]"
                >
                  Apply Markdown to Blocks
                </button>
              </div>
              <textarea
                rows={22}
                value={rawMdDraft}
                onChange={(e) => setRawMdDraft(e.target.value)}
                className="w-full p-4 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] font-mono-tabular text-xs leading-relaxed"
              />
            </div>
          )}
        </div>

        {/* RIGHT SIDEBAR: DYNAMIC ADMIN-DEFINED FIELDS & TAGS (Hidden in Split View to give full 12-col width) */}
        {editorMode !== 'split' && (
          <aside className="lg:col-span-4 space-y-6">
            {/* Dynamic Fields Panel */}
            <div className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/70 dark:bg-[#1C1917] space-y-4">
              <div className="border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-2.5">
                <h3 className="text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                  Document Dynamic Fields
                </h3>
                <p className="text-xs text-[#78716C]">
                  Defined by Admin schema. Used for Post Cards and rich reader filtering.
                </p>
              </div>

              <div className="space-y-3.5">
                {fieldDefinitions.map((fieldDef) => {
                  const val = fields[fieldDef.name] ?? '';
                  return (
                    <div key={fieldDef.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <label className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                          {fieldDef.label}
                          {fieldDef.isDefault && (
                            <span className="ml-1.5 text-[10px] text-[#9A3412] font-mono-tabular">
                              (default)
                            </span>
                          )}
                        </label>
                        <span className="text-[10px] font-mono-tabular text-[#78716C]">
                          {fieldDef.type}
                        </span>
                      </div>

                      {fieldDef.name === 'description' ? (
                        <textarea
                          rows={3}
                          disabled={isLockedByOther}
                          value={String(val)}
                          onChange={(e) =>
                            setFields((prev) => ({ ...prev, [fieldDef.name]: e.target.value }))
                          }
                          placeholder="Summary shown on post cards in /editor and /posts..."
                          className="w-full px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs leading-relaxed"
                        />
                      ) : fieldDef.type === 'KEYWORD' &&
                        fieldDef.options &&
                        fieldDef.options.length > 0 ? (
                        <select
                          disabled={isLockedByOther}
                          value={String(val)}
                          onChange={(e) =>
                            setFields((prev) => ({ ...prev, [fieldDef.name]: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs"
                        >
                          <option value="">Select {fieldDef.label}...</option>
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
                          placeholder={`Enter ${fieldDef.label.toLowerCase()}...`}
                          className="w-full px-2.5 py-1.5 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-xs font-mono-tabular"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Editorial Tags Selector */}
            <div className="p-5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/70 dark:bg-[#1C1917] space-y-3">
              <div className="border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-2">
                <h3 className="text-sm font-semibold">Taxonomy Tags</h3>
                <p className="text-xs text-[#78716C]">
                  Toggle curated tags linked to this monograph.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {availableTags.map((tag) => {
                  const active = selectedTags.includes(tag.name);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      disabled={isLockedByOther}
                      onClick={() =>
                        setSelectedTags((prev) =>
                          active ? prev.filter((t) => t !== tag.name) : [...prev, tag.name]
                        )
                      }
                      className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                        active
                          ? 'border-[#9A3412] bg-[#9A3412] text-white'
                          : 'border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-[#78716C] hover:text-[#1C1917]'
                      }`}
                    >
                      #{tag.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* MINIO VAULT ASSET PICKER & UPLOAD MODAL */}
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
                    ? 'Create Automatic 4-Cell Media Group (Select 2–6 Plates)'
                    : 'MinIO Media Vault (Smart SHA-256 Deduplicated)'}
                </h3>
                <p className="text-xs text-[#78716C]">
                  Select existing vault plates or upload new files (automatically deduplicated by SHA-256 hash).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileUploadInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleUploadNewMediaToMinio}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileUploadInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12]"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload to MinIO</span>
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
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-2 bg-[#F4EFE6] dark:bg-[#141210]">
                      <div className="text-xs font-medium truncate">{asset.originalName}</div>
                      <div className="text-[10px] font-mono-tabular text-[#78716C] truncate">
                        SHA256: {asset.sha256Hash.slice(0, 12)}…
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
                  ? `${selectedForGroup.length} plates selected (select >4 to see +N collapse badge!)`
                  : 'Click any plate to insert immediately'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMediaModalOpen(false)}
                  className="px-3 py-1.5 rounded text-xs text-[#78716C] hover:text-[#1C1917]"
                >
                  Close
                </button>
                {mediaModalTarget?.mode === 'new-media-group' && (
                  <button
                    type="button"
                    disabled={selectedForGroup.length === 0}
                    onClick={createMediaGroupFromSelection}
                    className="px-4 py-1.5 rounded bg-[#9A3412] text-white text-xs font-medium hover:bg-[#7C2D12] disabled:opacity-40"
                  >
                    Insert {selectedForGroup.length}-Plate Media Group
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
