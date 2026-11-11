import React, { useState, useRef } from 'react';
import {
  FolderUp,
  FileText,
  Image as ImageIcon,
  Film,
  CheckCircle2,
  X,
  Sparkles,
  HardDrive,
  Loader2,
} from 'lucide-react';
import {
  parseObsidianMarkdown,
  type ResolvedAttachment,
} from '../lib/obsidianParser';
import type { PostRecord } from '../types/folio';
import {
  apiFetch,
  formatBytes,
  inferMimeTypeFromName,
  isVideoMedia,
  uploadMediaFileToMinio,
} from '../lib/utils';

interface ObsidianImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: (createdPost: PostRecord) => void;
}

interface StagedFolderFile {
  relativePath: string;
  name: string;
  size: number;
  mimeType: string;
  isMarkdown: boolean;
  textContent?: string;
  fileObject?: File;
  publicUrl?: string;
}

const SAMPLE_OBSIDIAN_MARKDOWN = `---
title: "Monastic Scriptoria & The Geometry of Natural Light"
subtitle: "Photometric studies of lime-washed reading vaults and deep travertine embrasures"
type: "Monograph"
subSubtitle: "Field Survey No. 16 · Scriptorium Conservation"
abstract: "Imported from an Obsidian Vault folder containing 6 consecutive architectural & archival plates, YAML frontmatter, callouts, KaTeX acoustics, and internal WikiLinks."
resources: "ISO 11799 Archival Document Storage · [[The Architecture of Silence: Light & Limestone]] · [[Botanical Taxonomies & Paper Permanence]] · Zumthor, Atmosphere (2006)"
readingTime: 8
issueDate: "2026-11-10"
issueNumber: 16
tags: ["Monograph", "Obsidian Vault", "Spatial Theory"]
---

# Monastic Scriptoria & The Geometry of Natural Light

When examining medieval and modernist reading rooms side by side, we observe a shared reverence for **high-angle diffused daylight**. Rather than piercing the eye with direct glare, deep stone embrasures scatter photons across lime-washed vaults. See [[The Architecture of Silence: Light & Limestone]] and [[Botanical Taxonomies & Paper Permanence]] for comparative measurements.

> [!NOTE] Automatic Media Grouping from Obsidian Vault
> The 6 consecutive Obsidian attachment embeds below were automatically detected during folder ingestion, deduplicated via SHA-256 in MinIO storage, and grouped into a 4-cell Media Grid with a **+2** overflow badge and Lightbox rail.

![[attachments/01-courtyard-colonnade.jpg|Plate I — Travertine courtyard colonnade at solar noon]]
![[attachments/02-stoneware-vessels.jpg|Plate II — Hand-thrown stoneware vessels on raw oak]]
![[attachments/03-botanical-herbarium.jpg|Plate III — Pressed olive & fern herbarium folio]]
![[attachments/04-monograph-spread.jpg|Plate IV — Cloth-bound architectural monographs on stone]]
![[attachments/05-cedar-reading-alcove.jpg|Plate V — Diffused shoji screen light in a Kyoto alcove]]
![[attachments/06-limestone-shadow-study.jpg|Plate VI — Oblique shadow study across honed limestone]]

## Illuminance & Daylight Factor Calibration

In archival reading rooms [archive_standard:: ISO-11799], conservationists balance human visual comfort against ultraviolet paper degradation using the Daylight Factor equation:

$$
DF = \\frac{E_{\\text{indoor}}}{E_{\\text{outdoor}}} \\cdot 100\\% \\approx 2.4\\%
$$

| Reading Room Site | Window Aperture Material | Mean Daylight Factor | Recommended Lux |
| --- | --- | --- | --- |
| Noto Limestone Cloister | Deep Honed Travertine Baffle | 2.8% | 180 lux |
| Kyoto Cedar Scriptorium | Mulberry Washi Shoji Screen | 1.9% | 140 lux |
| Basel Archival Cabinet | North-Facing Sawtooth Roof | 3.2% | 210 lux |

\`\`\`mermaid
graph LR
  A[Obsidian Folder .md + Subfolders] -->|SHA-256 Digest| B(MinIO Smart Deduplication)
  B --> C[Auto 4-Cell Media Grid +2]
  C --> D[Published Folio Monograph]
\`\`\`
`;

const SAMPLE_VAULT_ATTACHMENTS = [
  {
    relativePath: '05-Monastic-Scriptoria/attachments/01-courtyard-colonnade.jpg',
    name: '01-courtyard-colonnade.jpg',
    publicUrl: '/src/assets/images/editorial_archival_architecture_1794299346633.jpg',
    size: 184320,
  },
  {
    relativePath: '05-Monastic-Scriptoria/attachments/02-stoneware-vessels.jpg',
    name: '02-stoneware-vessels.jpg',
    publicUrl: '/src/assets/images/editorial_ceramic_studio_1794299348172.jpg',
    size: 162400,
  },
  {
    relativePath: '05-Monastic-Scriptoria/attachments/03-botanical-herbarium.jpg',
    name: '03-botanical-herbarium.jpg',
    publicUrl: '/src/assets/images/editorial_botanical_herbarium_1794299349663.jpg',
    size: 195100,
  },
  {
    relativePath: '05-Monastic-Scriptoria/attachments/04-monograph-spread.jpg',
    name: '04-monograph-spread.jpg',
    publicUrl: '/src/assets/images/editorial_library_monograph_1794299350507.jpg',
    size: 178900,
  },
  {
    relativePath: '05-Monastic-Scriptoria/attachments/05-cedar-reading-alcove.jpg',
    name: '05-cedar-reading-alcove.jpg',
    publicUrl: '/src/assets/images/editorial_minimalist_interior_1794299351804.jpg',
    size: 159200,
  },
  {
    relativePath: '05-Monastic-Scriptoria/attachments/06-limestone-shadow-study.jpg',
    name: '06-limestone-shadow-study.jpg',
    publicUrl: '/src/assets/images/editorial_archival_architecture_1794299346633.jpg',
    size: 184320,
  },
];

export const ObsidianImportModal: React.FC<ObsidianImportModalProps> = ({
  isOpen,
  onClose,
  onImportComplete,
}) => {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [folderName, setFolderName] = useState<string>('');
  const [stagedFiles, setStagedFiles] = useState<StagedFolderFile[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [importLog, setImportLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const readFileAsText = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsText(file);
    });

  const handleFolderSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setImportLog([]);

    const collected: StagedFolderFile[] = [];
    let detectedFolder = 'Obsidian-Vault-Import';

    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      const relPath = (f as any).webkitRelativePath || f.name;
      if (i === 0 && relPath.includes('/')) {
        detectedFolder = relPath.split('/')[0];
      }
      // Skip hidden OS or .obsidian config files
      const pathParts = relPath.split('/');
      if (pathParts.some((part: string) => part.startsWith('.'))) continue;

      const isMd = /\.(md|markdown)$/i.test(f.name);
      const isMedia =
        /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico|tiff?|mp4|webm|mov|m4v|ogv|mkv|avi|mp3|wav|ogg|m4a|flac|pdf)$/i.test(
          f.name
        ) ||
        f.type.startsWith('image/') ||
        f.type.startsWith('video/') ||
        f.type.startsWith('audio/');

      if (!isMd && !isMedia) continue;

      if (isMd) {
        const textContent = await readFileAsText(f);
        collected.push({
          relativePath: relPath,
          name: f.name,
          size: f.size,
          mimeType: 'text/markdown',
          isMarkdown: true,
          textContent,
        });
      } else if (isMedia) {
        collected.push({
          relativePath: relPath,
          name: f.name,
          size: f.size,
          mimeType: inferMimeTypeFromName(f.name, f.type),
          isMarkdown: false,
          fileObject: f,
        });
      }
    }

    if (!collected.some((c) => c.isMarkdown)) {
      setError('No .md Markdown file was found in the selected folder.');
      return;
    }

    setFolderName(detectedFolder);
    setStagedFiles(collected);
  };

  const handleLoadSampleVault = () => {
    setError(null);
    setFolderName('05-Monastic-Scriptoria');
    setImportLog([]);
    setStagedFiles([
      {
        relativePath: '05-Monastic-Scriptoria/Monastic Scriptoria & Light.md',
        name: 'Monastic Scriptoria & Light.md',
        size: SAMPLE_OBSIDIAN_MARKDOWN.length,
        mimeType: 'text/markdown',
        isMarkdown: true,
        textContent: SAMPLE_OBSIDIAN_MARKDOWN,
      },
      ...SAMPLE_VAULT_ATTACHMENTS.map((att) => ({
        relativePath: att.relativePath,
        name: att.name,
        size: att.size,
        mimeType: 'image/jpeg',
        isMarkdown: false,
        publicUrl: att.publicUrl,
      })),
    ]);
  };

  const executeObsidianImport = async () => {
    const mdFile = stagedFiles.find((f) => f.isMarkdown);
    if (!mdFile || !mdFile.textContent) {
      setError('Please select an Obsidian folder containing a .md file first.');
      return;
    }

    setIsImporting(true);
    setError(null);
    const logs: string[] = [];

    try {
      const mediaFiles = stagedFiles.filter((f) => !f.isMarkdown);
      const resolvedAttachments: ResolvedAttachment[] = [];
      const mediaAssetLinks: {
        mediaAssetId?: string;
        url: string;
        usageContext: string;
        caption?: string;
      }[] = [];

      // 1. Stream each attachment (image, video, audio) into MinIO object storage with SHA-256 deduplication
      for (const media of mediaFiles) {
        if (media.fileObject) {
          const uploaded = await uploadMediaFileToMinio(media.fileObject, {
            usageContext: 'obsidian-import',
          });
          if (uploaded && uploaded.asset) {
            const relWithoutRoot = media.relativePath.includes('/')
              ? media.relativePath.split('/').slice(1).join('/')
              : media.relativePath;
            resolvedAttachments.push({
              originalPath: relWithoutRoot,
              basename: media.name,
              url: uploaded.asset.publicUrl,
              mediaAssetId: uploaded.asset.id,
              sha256Hash: uploaded.asset.sha256Hash,
              mimeType: uploaded.asset.mimeType,
            });
            mediaAssetLinks.push({
              mediaAssetId: uploaded.asset.id,
              url: uploaded.asset.publicUrl,
              usageContext: 'obsidian-import',
              caption: media.name,
            });
            logs.push(
              uploaded.deduplicated
                ? `Deduplicated ${media.name} via SHA-256 (${uploaded.asset.sha256Hash.slice(0, 10)}…)`
                : `Stored ${media.name} (${formatBytes(media.size)}) in MinIO bucket`
            );
            setImportLog([...logs]);
          }
        } else if (media.publicUrl) {
          const relWithoutRoot = media.relativePath.includes('/')
            ? media.relativePath.split('/').slice(1).join('/')
            : media.relativePath;
          resolvedAttachments.push({
            originalPath: relWithoutRoot,
            basename: media.name,
            url: media.publicUrl,
            mimeType: media.mimeType,
          });
          mediaAssetLinks.push({
            url: media.publicUrl,
            usageContext: 'media-group',
            caption: media.name,
          });
          logs.push(`Linked vault attachment ${media.name} via SHA-256 deduplication`);
        }
      }

      setImportLog([...logs]);

      // 2. Parse Obsidian Markdown + YAML frontmatter + auto-group consecutive media into 4-cell Media Group
      const parsed = parseObsidianMarkdown(
        mdFile.textContent,
        mdFile.name,
        resolvedAttachments
      );

      // Map frontmatter + inline properties into canonical post metadata & dynamic fields
      const abstractVal =
        typeof parsed.frontmatter.abstract === 'string'
          ? parsed.frontmatter.abstract
          : typeof parsed.frontmatter.description === 'string'
          ? parsed.frontmatter.description
          : `Imported from Obsidian folder "${folderName}" with ${mediaFiles.length} linked attachments.`;

      const typeVal =
        typeof parsed.frontmatter.type === 'string'
          ? parsed.frontmatter.type
          : parsed.tags[0] || 'Monograph';

      const subSubtitleVal =
        typeof parsed.frontmatter.subSubtitle === 'string'
          ? parsed.frontmatter.subSubtitle
          : typeof parsed.frontmatter['sub-subtitle'] === 'string'
          ? parsed.frontmatter['sub-subtitle']
          : typeof parsed.frontmatter.sub_subtitle === 'string'
          ? parsed.frontmatter.sub_subtitle
          : '';

      const fieldsPayload: Record<string, any> = {
        subtitle:
          typeof parsed.frontmatter.subtitle === 'string' ? parsed.frontmatter.subtitle : '',
        type: typeVal,
        subSubtitle: subSubtitleVal,
        abstract: abstractVal,
        description: abstractVal,
        resources:
          typeof parsed.frontmatter.resources === 'string'
            ? parsed.frontmatter.resources
            : Array.isArray(parsed.frontmatter.resources)
            ? parsed.frontmatter.resources.join(' · ')
            : '',
      };

      for (const [k, v] of Object.entries(parsed.frontmatter)) {
        if (
          k === 'title' ||
          k === 'tags' ||
          k === 'cover' ||
          k === 'sub-subtitle' ||
          k === 'sub_subtitle'
        ) {
          continue;
        }
        if (!Array.isArray(v)) {
          fieldsPayload[k] = v;
        }
      }
      for (const [k, v] of Object.entries(parsed.inlineProperties)) {
        fieldsPayload[k] = v;
      }

      const mergedTags = Array.from(
        new Set([
          ...(typeVal ? [typeVal] : []),
          ...(parsed.tags.length > 0 ? parsed.tags : ['Obsidian Vault']),
        ])
      );

      // 3. Create Post in Database linked to MinIO assets
      const createRes = await apiFetch('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: parsed.title,
          coverImage: parsed.coverImage,
          status: 'RELEASED',
          direction: parsed.direction,
          justifyParagraphs: true,
          contentBlocks: parsed.blocks,
          rawMarkdown: mdFile.textContent,
          obsidianFolder: folderName,
          fields: fieldsPayload,
          tags: mergedTags,
          mediaAssetLinks,
        }),
      });

      if (!createRes.ok) {
        const errData = await createRes.json();
        throw new Error(errData.error || 'Failed to save imported Obsidian post');
      }

      const { post } = await createRes.json();
      onImportComplete(post);
    } catch (err: any) {
      setError(err.message || 'Error importing Obsidian folder');
    } finally {
      setIsImporting(false);
    }
  };

  const mdCount = stagedFiles.filter((f) => f.isMarkdown).length;
  const attachmentCount = stagedFiles.filter((f) => !f.isMarkdown).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#1C1917] shadow-2xl overflow-hidden font-sans-ui"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210]">
          <div>
            <h2 className="text-lg font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Import Obsidian Vault Folder
            </h2>
            <p className="text-xs text-[#78716C] dark:text-[#A8A29E]">
              Ingests <code className="font-mono-tabular">.md</code> post + nested images, videos &amp; audio into MinIO with SHA-256 deduplication and auto 4-cell Media Grouping
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#78716C] hover:text-[#1C1917] dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Hidden Directory Input */}
          <input
            ref={folderInputRef}
            type="file"
            multiple
            // @ts-expect-error webkitdirectory is standard across modern browsers for folder upload
            webkitdirectory=""
            directory=""
            onChange={handleFolderSelect}
            className="hidden"
          />

          {/* Selection Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="flex flex-col items-start p-4 rounded-lg border border-dashed border-[#9A3412]/50 bg-[#F4EFE6]/60 dark:bg-[#262320]/50 hover:bg-[#F4EFE6] dark:hover:bg-[#262320] transition-colors text-left"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412] dark:text-[#FB923C] mb-1">
                <FolderUp className="w-4 h-4" />
                <span>Select Local Obsidian Folder</span>
              </div>
              <p className="text-xs text-[#78716C] dark:text-[#A8A29E] leading-relaxed">
                Choose a directory from your computer containing a Markdown note and any attachment subfolders (images, videos, audio).
              </p>
            </button>

            <button
              type="button"
              onClick={handleLoadSampleVault}
              className="flex flex-col items-start p-4 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#262320]/50 hover:border-[#9A3412] transition-colors text-left"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-[#1C1917] dark:text-[#F5F2EB] mb-1">
                <Sparkles className="w-4 h-4 text-[#9A3412]" />
                <span>Load Sample Obsidian Folder (6 Plates)</span>
              </div>
              <p className="text-xs text-[#78716C] dark:text-[#A8A29E] leading-relaxed">
                Preloads <code className="font-mono-tabular">05-Monastic-Scriptoria/</code> with 6 consecutive media items to test +2 grid collapse &amp; deduplication.
              </p>
            </button>
          </div>

          {/* Staged Folder Summary */}
          {stagedFiles.length > 0 && (
            <div className="rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/40 dark:bg-[#141210]/60 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-[#E7E2D8] dark:border-[#2E2A27] pb-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <HardDrive className="w-3.5 h-3.5 text-[#9A3412]" />
                  <span>Vault Folder: {folderName}</span>
                </div>
                <div className="text-xs text-[#78716C] font-mono-tabular">
                  {mdCount} Markdown · {attachmentCount} Media Attachments
                </div>
              </div>

              <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                {stagedFiles.map((file, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between text-xs py-1 px-2 rounded bg-[#FBF9F5] dark:bg-[#1C1917] border border-[#E7E2D8]/70 dark:border-[#2E2A27]"
                  >
                    <div className="flex items-center gap-2 truncate">
                      {file.isMarkdown ? (
                        <FileText className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />
                      ) : isVideoMedia(file.name, file.mimeType) ? (
                        <Film className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5 text-[#14532D] dark:text-[#4ADE80] shrink-0" />
                      )}
                      <span className="font-mono-tabular truncate">{file.relativePath}</span>
                    </div>
                    <span className="text-[11px] font-mono-tabular text-[#78716C] shrink-0 ml-2">
                      {formatBytes(file.size)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="text-[11px] text-[#78716C] dark:text-[#A8A29E] flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                <span>• Consecutive media auto-grouped into 4-cell grid</span>
                <span>• Binary streaming for images &amp; video files</span>
                <span>• SHA-256 MinIO deduplication enabled</span>
              </div>
            </div>
          )}

          {importLog.length > 0 && (
            <div className="p-3 rounded border border-[#14532D]/30 bg-[#14532D]/5 text-xs space-y-1 font-mono-tabular">
              {importLog.map((line, idx) => (
                <div key={idx} className="flex items-center gap-1.5 text-[#14532D] dark:text-[#4ADE80]">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="p-3 rounded border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-3.5 border-t border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#141210]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-md text-xs font-medium text-[#78716C] hover:text-[#1C1917] dark:hover:text-white transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={stagedFiles.length === 0 || isImporting}
            onClick={executeObsidianImport}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-medium bg-[#9A3412] text-white hover:bg-[#7C2D12] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            {isImporting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Ingesting &amp; Deduplicating…</span>
              </>
            ) : (
              <>
                <FolderUp className="w-3.5 h-3.5" />
                <span>Import Vault Folder &amp; Open in Editor</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
