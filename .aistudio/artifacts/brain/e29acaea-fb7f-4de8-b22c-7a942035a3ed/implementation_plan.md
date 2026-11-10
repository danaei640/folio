# Folio — Self-Hosted Editorial Publishing & Obsidian Knowledge Studio

Folio is an air-gapped, self-hosted editorial publishing platform and collaborative document workspace that bridges Obsidian Vault workflows with a curated, magazine-grade reading experience. It pairs a high-density `base-mira` authoring and administration studio with a warm, Kinfolk-inspired publication view for readers.

## User Review & Critical Decisions

> [!IMPORTANT]
> The following architectural and product choices have been confirmed from your answers and are integrated into the system design below.

- **Confirmed Decision 1 — Hybrid Air-Gapped & Live Preview Runtime**: The live preview runs a self-contained SQLite/Prisma database and a local S3/MinIO-compatible content-addressed object store so every feature works immediately in the browser, while providing complete `pnpm` monorepo, Dockerfile, and `docker-compose.yml` (Next.js + PostgreSQL/Prisma + MinIO) configurations for air-gapped self-hosting.
- **Confirmed Decision 2 — Full Obsidian Vault & Syntax Compatibility**: The folder importer and Plate.js editor support YAML frontmatter mapping, Callout blocks (`> [!NOTE]`, `> [!WARNING]`, etc.), WikiLinks (`[[Document Title]]`) with hover preview cards and live `[[` autocomplete, embedded media (`![[image.jpg]]`), inline `#hashtags` and `[key:: value]` properties, KaTeX math equations (`$$...$$`), and Mermaid diagrams.
- **Confirmed Decision 3 — Soft Lease Concurrency Lock with Takeover**: Opening a post in `/editor?id=...` acquires a heartbeat-backed lease lock showing an editor-only badge (`User X is editing`). If another editor opens the same post, it defaults to safe read-only preview mode with an idle timer and an explicit **Force Takeover** action to prevent race conditions or stuck locks.
- **Confirmed Decision 4 — Warm Kinfolk Editorial Aesthetic**: The guest-facing `/posts` and `/posts/[id]` views follow an archival warm paper palette (`#FBF9F5` alabaster canvas, `#EBE6DF` warm limestone surfaces, `#1C1917` charcoal ink, `#9A3412` terracotta accents) paired with high-contrast serif display headings (`Cormorant Garamond`), book-grade serif body prose (`Source Serif 4`), and crisp sans/monospace UI metadata (`Plus Jakarta Sans` & `JetBrains Mono`).

---

## 1. Overview & Core Concept

- **What It Does**: Folio provides a three-tier role-based platform (**Guest**, **Editor**, **Admin**) where writers author rich documents or batch-import entire Obsidian folders (Markdown + nested media attachments), automatically deduplicate and group consecutive media into interactive 4-cell grids, manage dynamic custom metadata fields, and publish to an engaging reader storefront.
- **Target Audience / Persona**:
  - **Guest Readers**: Browse `/posts` with interactive field filters and read long-form documents at `/posts/[id]` with RTL/LTR support, paragraph alignment controls, WikiLink hover previews, and media lightboxes.
  - **Editors**: Log in via `/auth` to access `/editor`, manage drafts and published posts, import Obsidian folders, inspect deduplicated assets in `/editor/files`, and write with real-time auto-save and concurrency protection.
  - **Administrators**: Manage system accounts and roles in `/admin/users` (seeded with a default `admin` user) and define typed custom fields (`number`, `date`, `keyword`, `string`, with `description` pre-initialized) and tags in `/admin/fields`.
- **Key Value**: Eliminates the friction between local Markdown/Obsidian authoring and polished web publishing while maintaining strict air-gapped self-hostability, zero duplicate media storage via SHA-256 content addressing, and distinct visual ergonomics for writing vs. reading.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Authentication & Role-Based Entry (`/auth`)**:
   - Visitors can browse `/posts` and `/posts/[id]` without logging in.
   - Navigating to `/auth` presents a refined sign-in screen (with quick-fill credentials for the seeded Admin and Editor accounts in preview mode). Upon login, users are redirected to `/editor` with signed HTTP-only session tokens and RBAC route protection.
2. **Editor Workspace & Obsidian Folder Import (`/editor` & `/editor?id=...`)**:
   - **Document Hub (`/editor`)**: Displays post cards showing Cover Image, Title, `description` field value, dynamic field values, publication status (`Draft` / `Released`), and real-time active editor lock badges (`User X is editing`). Editors can filter posts by any dynamic field, create a new document, or trigger **Import Obsidian Folder**.
   - **Obsidian Folder Ingestion**: Editors select a local folder (or load a sample multi-file Obsidian vault bundle). The parser extracts `.md` files and all nested attachments, computes SHA-256 hashes to deduplicate uploads into the MinIO/S3 bucket, rewrites relative paths and `![[embeds]]`, maps YAML frontmatter to dynamic fields, groups consecutive media attachments into 4-cell Media Grids, and creates linked Post + File records.
   - **Plate.js Authoring Canvas (`/editor?id=...`)**: Features a sticky formatting toolbar, `/` slash command menu, `[[` WikiLink autocomplete popover, RTL/LTR direction toggle per block or document, justify/alignment controls, resizable media blocks, interactive tables, Obsidian callouts, KaTeX math, Mermaid diagrams, dynamic custom field inputs, and debounced auto-save with lease heartbeat.
3. **Deduplicated Media Asset Library (`/editor/files`)**:
   - Displays all uploaded and Obsidian-imported attachments stored in MinIO/S3, showing SHA-256 content hashes, MIME types, file sizes, deduplication reference counts, and clickable links to every post referencing each file.
4. **Admin Governance (`/admin/users` & `/admin/fields`)**:
   - **User Management (`/admin/users`)**: Create, edit, suspend, or update roles (`admin`, `editor`) and passwords with strict Zod validation and audit timestamps.
   - **Dynamic Fields & Tags Schema (`/admin/fields`)**: Define custom post fields with a label name and value type (`string`, `number`, `date`, `keyword`), with `description` (`string`) seeded by default, plus curated publication tags.
5. **Guest Editorial Publication (`/posts` & `/posts/[id]`)**:
   - **Magazine Index (`/posts`)**: Designed for high reader engagement and conversion—featuring a 3-tier editorial hierarchy (Lead Story marquee, Secondary Featured essays, and an interactive Field Filter Bar supporting dynamic `keyword`, `string`, `number` range, and `date` filtering).
   - **Document Reader (`/posts/[id]`)**: Distraction-free reading canvas with reading progress bar, reader typography controls (RTL/LTR direction switch and paragraph justification toggle), interactive WikiLinks with rich Hover Preview Cards, and automatic **4-Cell Media Grids** that collapse `>4` items with a `+N` overlay badge and open a full-screen **Lightbox** with caption text and a bottom thumbnail media rail.

### Visual Identity & Theme

- **Aesthetic Direction**: Dual-posture architecture tailored to user intent:
  - **Guest Reader (`/posts`, `/posts/[id]`)**: *Warm Kinfolk Editorial* — calm, tactile archival paper aesthetic with generous whitespace, hairline stone dividers, and refined serif typography.
  - **Editor & Admin Studio (`/editor`, `/editor/files`, `/admin/*`)**: *Shadcn `base-mira` Workspace* — compact, high-density functional ergonomics built on Base UI primitives with crisp borders, tabular numerals, and warm stone neutrals.
- **Color Palette & Mood**:
  - `--background`: `#FBF9F5` (Archival Alabaster Paper in Light) / `#141210` (Warm Obsidian Ink in Dark)
  - `--surface` / `--card`: `#F4EFE6` (Warm Limestone) / `#1C1917` (Dark Stone Surface)
  - `--foreground`: `#1C1917` (Deep Charcoal Ink) / `#F5F2EB` (Warm Parchment Text)
  - `--muted-foreground`: `#78716C` (Warm Stone Gray)
  - `--primary` / `--accent`: `#9A3412` (Curatorial Terracotta) with `#14532D` (Forest Ink for active/published states) and `#D97706` (Amber for active editor lock badges)
  - `--border`: `#E7E2D8` (1px Delicate Hairline Stone Divider)
- **Typography & Hierarchy**:
  - **Display & Article Headlines**: `Cormorant Garamond` (SemiBold 600, `clamp(2.25rem, 4vw, 3.5rem)`, `text-wrap: balance`).
  - **Editorial Body Prose**: `Source Serif 4` (Regular 400 & Italic, `17px`, line-height `1.8`, measure `68ch` max-width for effortless reading).
  - **Studio UI, Controls & Metadata**: `Plus Jakarta Sans` (Regular 400 & SemiBold 600) paired with `JetBrains Mono` (`tabular-nums`) for timestamps, SHA-256 hashes, file sizes, and numeric field filters.
  - **Zero-Pill Metadata Discipline**: Static post metadata (publication dates, reading time, author, category keywords) renders as quiet unboxed inline text separated by `·`, reserving button enclosures strictly for interactive filter controls.
- **Interactive Feedback & Motion**:
  - Compositor-only transitions (`transform`, `opacity` under `180ms` with `cubic-bezier(0.16, 1, 0.3, 1)`).
  - Subtle hover elevation on media grid cells, immediate WikiLink hover card previews (`150ms` intent delay), smooth Lightbox rail scrubbing, and unobtrusive auto-save indicator in the editor header (`Saved · 2s ago`).

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Content-Addressed MinIO/S3 Deduplication (`SHA-256`)**
  - *Chosen Approach*: Before storing any uploaded or Obsidian-imported attachment, compute its SHA-256 digest. If an object with that digest already exists in the MinIO/S3 store, reuse the existing `MediaAsset` record and link it to the post via a join relation rather than duplicating bytes.
  - *Why*: Importing multiple Obsidian folders often shares attachments or pasted assets; content addressing guarantees zero duplicate storage and enables accurate "Used in N posts" tracking on `/editor/files`.
  - *Alternatives Considered*: Filename-based deduplication, which fails when two different images share a generic name like `Pasted image 1.png`.
- **Decision 2 — Automatic Consecutive Media Grid Grouping (`Max 4 Cells + +N Collapse`)**
  - *Chosen Approach*: During Obsidian folder import (and via an editor command), consecutive media embeds (`![[img1.png]]`, `![[img2.png]]`, ...) are automatically AST-grouped into a `media-group` block. The renderer displays up to 4 cells in a balanced responsive grid (`1`, `2x1`, `1+2`, or `2x2`), overlaying `+N more` on the 4th cell when 5 or more items exist. Clicking any cell opens the Lightbox at that index with full captions and a bottom media rail.
  - *Why*: Preserves clean reading rhythm in long essays instead of stacking dozens of tall vertical images, while keeping every attachment accessible in one click.
  - *Alternatives Considered*: Manual gallery creation only, which adds tedious post-import work for editors migrating Obsidian notes.
- **Decision 3 — Soft Lease Document Locking with Idle Expiry**
  - *Chosen Approach*: When an editor opens `/editor?id=...`, the client acquires a 45-second lease lock renewed every 15 seconds via heartbeat. The `/editor` dashboard and document header display `User X is editing` in real time. If a second editor opens the document, it loads in Read-Only mode with a banner showing the active editor and a **Take Over Editing** button (or auto-unlocks if the first editor closes the tab or goes idle).
  - *Why*: Prevents silent overwrite race conditions between editors while ensuring a crashed browser tab never permanently locks a post.
  - *Alternatives Considered*: Hard permanent locks (which require admin intervention if a user closes their laptop) or CRDTs (which add unnecessary infrastructure complexity for an air-gapped setup).

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```
┌───────────────────────────────────────────────────────────────────────────────────┐
│                        CLIENT PRESENTATION & WORKSPACE LAYER                      │
├───────────────────────────┬─────────────────────────────┬─────────────────────────┤
│   Guest Publication UI    │     Editor Studio UI        │    Admin Console UI     │
│  (/posts & /posts/[id])   │ (/editor & /editor/files)   │ (/admin/users & fields) │
│                           │                             │                         │
│ • 3-Tier Editorial Index  │ • Plate.js Rich Editor      │ • User RBAC Manager     │
│ • Dynamic Field FilterBar │ • Obsidian Folder Importer  │ • Dynamic Field Schema  │
│ • RTL/LTR & Justify Bar   │ • Auto-Save & Lock Badge    │   Builder (4 Types)     │
│ • 4-Cell Media Grid +     │ • WikiLink [[ Autocomplete  │ • Tag Taxonomy Manager  │
│   Lightbox w/ Media Rail  │ • Media Resize & Alignment  │ • Security Audit Log    │
│ • WikiLink Hover Preview  │ • Deduplicated Files Table  │                         │
└─────────────┬─────────────┴──────────────┬──────────────┴────────────┬────────────┘
              │                            │                           │
              ▼                            ▼                           ▼
┌───────────────────────────────────────────────────────────────────────────────────┐
│                     BUILT-IN API & AAA SECURITY MIDDLEWARE                        │
│ • Session & RBAC Guard (Guest / Editor / Admin)  • Zod Request/Schema Validation  │
│ • Document Lock Heartbeat & Takeover Service     • Obsidian AST & Frontmatter     │
└─────────────────────────────┬───────────────────────────────────┬─────────────────┘
                              │                                   │
                              ▼                                   ▼
┌───────────────────────────────────────────┐ ┌─────────────────────────────────────┐
│     RELATIONAL DATA STORE (Prisma ORM)    │ │   OBJECT STORAGE (MinIO / S3 API)   │
│ • Users & Sessions (PBKDF2/Bcrypt Hashes) │ │ • SHA-256 Content-Addressed Blobs   │
│ • Posts (JSON AST, Markdown, RTL, Status) │ │ • Smart Deduplication Engine        │
│ • FieldDefinitions & PostFieldValues      │ │ • Presigned / Streamed Asset Proxy  │
│ • MediaAssets & PostMediaLinks            │ │ • Air-Gapped Local Volume Persistence│
│ • DocumentLocks (Holder, Heartbeat, Lease)│ └─────────────────────────────────────┘
└───────────────────────────────────────────┘
```

### Data Model & State

- **`User`**: `id`, `username` (unique), `displayName`, `passwordHash`, `role` (`ADMIN` | `EDITOR`), `isActive`, `createdAt`. Seeded automatically with the initial `admin` user (and a sample `editor` user).
- **`FieldDefinition`**: `id`, `name` (unique label, e.g., `description`, `readingTime`, `issueNumber`, `publishedDate`, `topic`), `type` (`STRING` | `NUMBER` | `DATE` | `KEYWORD`), `isRequired`, `isDefault` (`description` seeded as default).
- **`Post`**: `id`, `slug`, `title`, `coverImageId`, `contentBlocks` (structured Plate/Obsidian AST supporting text alignment, RTL/LTR direction, media width/alignment, tables, callouts, math, Mermaid, and media-groups), `rawMarkdown`, `status` (`DRAFT` | `RELEASED`), `direction` (`LTR` | `RTL` | `AUTO`), `justifyParagraphs` (`boolean`), `authorId`, `updatedAt`, `publishedAt`.
- **`PostFieldValue`**: `id`, `postId`, `fieldDefinitionId`, `stringValue`, `numberValue`, `dateValue`, `keywordValue` — indexed for fast multi-field filtering on both `/editor` and `/posts`.
- **`MediaAsset`**: `id`, `sha256Hash` (unique index for smart deduplication), `originalName`, `mimeType`, `sizeBytes`, `storageKey` (MinIO bucket key), `width`, `height`, `createdAt`.
- **`PostMediaLink`**: Many-to-many link between `Post` and `MediaAsset` with `usageContext` (`cover` | `attachment` | `media-group`), enabling `/editor/files` to show exact post associations.
- **`DocumentLock`**: `postId` (unique), `userId`, `username`, `acquiredAt`, `expiresAt` (rolling 45s lease).

### Interactive Component & State Mapping

- **Obsidian Folder Importer (`ObsidianImportModal`)**:
  - Uses `<input type="file" webkitdirectory multiple />` plus drag-and-drop directory traversal (`webkitGetAsEntry`) and one-click sample Obsidian folder presets.
  - Parses YAML frontmatter into `PostFieldValue` entries (creating or matching `FieldDefinition` items), resolves `![[attachment]]` and standard Markdown image syntax against uploaded files in any subfolder, groups consecutive media items into `MediaGroupBlock` nodes (max 4 visible cells + `+N` badge), uploads deduplicated binaries to MinIO/S3, and navigates directly to the imported post.
- **Plate.js Editor & Toolbar (`PlateEditorCanvas`)**:
  - Toolbar & slash commands for Headings (`H1`–`H3`), Bold/Italic/Strikethrough/Code, Callouts (`Info`, `Warning`, `Tip`, `Note`), Tables (insert/add row/add col/delete), Media alignment (`left`, `center`, `right`, `full`) and width slider (`25%`–`100%`), Paragraph Justify toggle, Document/Block `LTR`/`RTL` toggle, KaTeX Math block, and Mermaid diagram block.
  - Typing `[[` opens a floating query menu searching all existing posts by title/slug; selecting one inserts a `wikilink` node that renders an interactive Hover Preview Card (showing cover, title, `description`, and key fields) in both preview and reader views.
- **Dynamic Field Filter Engine (`/posts` & `/editor`)**:
  - Automatically generates filter controls based on the admin-defined `FieldDefinition` schema: segmented keyword buttons for `KEYWORD` fields, search inputs for `STRING` fields, min/max sliders/inputs for `NUMBER` fields, and date range selectors for `DATE` fields.
- **Self-Hosted Monorepo & Docker Packaging**:
  - Includes root `pnpm-workspace.yaml`, `docker-compose.yml` (provisioning `minio`, `postgres`, and the `web` app with air-gapped healthchecks and bucket auto-initialization), `prisma/schema.prisma` with seed script, and downloadable deployment configuration directly accessible from the Admin panel.
