# Folio — Fluid Plate.js Document Editor Redesign (Notion + Obsidian Live Preview)

This plan redesigns the `/editor?id=...` authoring experience from a boxed form-block list into a seamless, borderless document canvas that combines **Notion's fluid block ergonomics** (`/` slash commands, hover left-gutter handles, floating selection toolbar, collapsible top page properties) with **Obsidian's Live Preview shortcuts** (real-time Markdown autoformatting, inline `[[WikiLink]]` autocomplete, Callouts, KaTeX, Mermaid, and 4-cell Media Grids).

## User Review & Critical Decisions

> [!IMPORTANT]
> The following interaction and layout decisions have been confirmed from your answers and govern the redesigned editor architecture.

- **Confirmed Decision 1 — Hybrid Notion Slash Commands + Obsidian Live Markdown Shortcuts**: Writers work on a continuous, borderless page where pressing `Enter`, `Backspace`, and `ArrowUp`/`ArrowDown` moves naturally between paragraphs, typing `/` opens a floating command menu, and typing Markdown prefixes (`# `, `## `, `> `, `- `, `[] `, `---`, ` ``` `, `$$`, `[[`) auto-transforms blocks on the fly.
- **Confirmed Decision 2 — Floating Selection Toolbar + Left Gutter Handle on Hover**: Formatting clutter is removed from the page; a compact floating toolbar appears when text is highlighted, and a subtle `+` / `⋮⋮` handle appears in the left margin only when hovering a block.
- **Confirmed Decision 3 — Notion-Style Collapsible Properties Header**: Dynamic admin-defined fields (`description`, `discipline`, `readingTime`, `issueDate`, `issueNumber`, etc.) and tags are housed in a clean, collapsible property table directly beneath the document title rather than a permanent side panel.

---

## 1. Overview & Core Concept

- **What It Does**: Replaces the boxed per-block card layout in `/editor?id=...` with a unified, distraction-free editorial writing page. Every paragraph, heading, callout, list, table, equation, and media grid sits directly on the warm alabaster paper canvas with natural typographic spacing.
- **Target Audience / Persona**: Writers, researchers, and editors accustomed to Notion, Obsidian, and Plate.js who expect uninterrupted keyboard flow without reaching for dropdowns or form inputs to write a paragraph.
- **Key Value**: Achieves true document-writing immersion while retaining all advanced Folio capabilities (soft lease concurrency locks, auto-save, 4-cell Media Groups with Lightbox, RTL/LTR per-block or document direction, paragraph justification, media alignment/resize, and bidirectional Obsidian `.md` synchronization).

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Continuous Document Writing & Keyboard Flow**:
   - Clicking anywhere on the document canvas places the caret into a borderless, auto-sizing typographic block that matches the exact font and rhythm of the published monograph (`Cormorant Garamond` for headings, `Source Serif 4` for body prose).
   - **Natural Enter / Backspace / Arrow Navigation**:
     - Pressing `Enter` in a paragraph or heading splits the text at the caret (or creates a new paragraph below) and immediately focuses the new line.
     - Pressing `Enter` inside a Bullet List or Checklist item creates the next list item automatically; pressing `Enter` on an empty list item exits the list into a standard paragraph.
     - Pressing `Backspace` at the start of a block merges it into the preceding block (or resets a Heading/Quote/Callout back to a plain paragraph first).
     - Pressing `ArrowUp` at the first line or `ArrowDown` at the last line of a block moves the caret smoothly to the adjacent block.
2. **Real-Time Markdown Autoformatting (Obsidian Live Preview Style)**:
   - Typing `# `, `## `, or `### ` at the start of a line immediately converts the block into `H1`, `H2`, or `H3`.
   - Typing `> ` converts the block into a Pull Quote; typing `> [!note]` or `!callout ` converts it into an interactive Obsidian Callout block.
   - Typing `- ` or `* ` starts a Bullet List; `1. ` starts a Numbered List; `[] ` or `[x] ` starts an interactive Task Checklist.
   - Typing `---` inserts a hairline section divider and creates a fresh paragraph below.
   - Typing `$$` opens an inline KaTeX equation block; typing ` ```mermaid ` opens a live Mermaid diagram block; typing ` ``` ` opens a syntax code block.
   - Unfocused prose blocks render formatted inline syntax (`**bold**`, `*italic*`, `` `code` ``, `[key:: value]`, and interactive `[[WikiLinks]]` with hover preview cards), and reveal their raw inline markdown smoothly when focused for editing.
3. **Floating `/` Slash Command Menu & `[[` WikiLink Autocomplete**:
   - Typing `/` on an empty line or after a space opens a floating, keyboard-navigable **Slash Command Popover** anchored to the active block.
   - Typing after `/` filters commands in real time (e.g. `/h2`, `/grid`, `/table`, `/callout`, `/math`, `/mermaid`, `/rtl`, `/justify`).
   - Typing `[[` anywhere in prose opens the floating **WikiLink Document Linker** popover with instant search across all vault monographs.
4. **Floating Selection Toolbar & Left Margin Hover Gutter**:
   - **Floating Selection Toolbar**: Highlighting any text range pops up a sleek floating bar above the selection with one-click toggles for **Bold (`Cmd+B`)**, **Italic (`Cmd+I`)**, **Inline Code (`Cmd+E`)**, **Insert `[[WikiLink]]`**, **Block Type (`P` / `H1` / `H2` / `H3` / `Quote` / `Callout`)**, **Justify**, and **LTR / RTL** direction.
   - **Left Hover Gutter (`+` & `⋮⋮`)**: Moving the pointer over any block reveals two quiet icons in the left margin (`-ml-14`):
     - `+`: Inserts a block below and opens the `/` Slash Command menu.
     - `⋮⋮`: Opens a compact block context menu to change block type, toggle block `LTR`/`RTL` direction, toggle paragraph justification, duplicate, move up/down, or delete.
5. **Notion-Style Collapsible Page Properties Header**:
   - Positioned directly below the cover image and document title inside the centered `max-w-3xl` column.
   - Displays a compact property grid for `Description` (default), `Discipline`, `Reading Time`, `Issue Date`, `Issue Number`, any custom admin-defined fields, and `#Tags`, plus document-level `LTR/RTL` and `Justify` defaults. Can be collapsed into a single summary strip while writing.

### Visual Identity & Theme

- **Canvas Architecture**: Centered `max-w-3xl` editorial sheet (`#FBF9F5` in Light / `#141210` in Dark) with generous horizontal margins so left-gutter `+` / `⋮⋮` handles sit cleanly outside the reading measure.
- **Inline Media & 4-Cell Media Groups**:
  - Single media figures render directly in the document flow with a subtle hover overlay bar for alignment (`Left`, `Center`, `Right`, `Full`) and interactive width resizing (`25%`–`100%`) plus an inline editable *figcaption*.
  - 4-Cell Media Groups render directly in the document flow with hover actions to add/remove plates from the MinIO vault or open the full-screen Lightbox with bottom media rail.

---

## 3. Technical Architecture & Component Mapping

```
┌───────────────────────────────────────────────────────────────────────────────┐
│                   REDESIGNED PLATE DOCUMENT STUDIO (/editor?id=)              │
├───────────────────────────────────────────────────────────────────────────────┤
│ Sticky Minimal Header: Back · Concurrency Lock Badge · Auto-Save · Publish    │
└───────────────────────────────────────┬───────────────────────────────────────┘
                                        │
                                        ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│                 CENTERED EDITORIAL PAGE CANVAS (max-w-3xl)                    │
│                                                                               │
│  ┌─────────────────────────────────────────────────────────────────────────┐  │
│  │ 1. Cover Banner (Hover to Change/Remove) + Seamless Display Serif Title │  │
│  ├─────────────────────────────────────────────────────────────────────────┤  │
│  │ 2. Notion-Style Collapsible Page Properties & Dynamic Fields Header     │  │
│  │    • Description, Discipline, Reading Time, Issue Date, Custom Fields   │  │
│  │    • Taxonomy Tags + Document Default Direction (LTR/RTL) & Justify     │  │
│  ├─────────────────────────────────────────────────────────────────────────┤  │
│  │ 3. Borderless Continuous Block Flow                                     │  │
│  │                                                                         │  │
│  │  [+] [⋮⋮]  Paragraph / Heading / Quote / Callout / List / Table /       │  │
│  │  (Hover)   Media Figure (Hover Resize/Align) / 4-Cell Media Grid        │  │
│  │                                                                         │  │
│  │    ├─► Floating Selection Toolbar (Bold, Italic, Code, [[Link]], Dir)   │  │
│  │    ├─► Floating `/` Slash Command Menu (Fuzzy Filter + Keyboard Nav)    │  │
│  │    └─► Floating `[[` WikiLink Autocomplete Menu                         │  │
│  └─────────────────────────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────────┘
```

### Interactive State & Handler Details

- **Auto-Resizing Borderless Block Inputs (`FluidBlockNode`)**:
  - Uses synchronized `textarea` / editable refs with zero border, zero background box, and automatic height calculation (`scrollHeight`) so multi-line paragraphs wrap naturally without internal scrollbars.
  - Tracks `focusedBlockId` and caret offset so when a block is unfocused, it renders rich inline Obsidian formatting (clickable `[[WikiLinks]]` with Hover Preview Cards, styled `code`, bold/italic), and when clicked, immediately focuses the editable text at that block.
- **Slash Command Engine (`SlashCommandPopover`)**:
  - Triggered when block text starts with `/` or ends with ` /` (or when clicking `+` in the left gutter).
  - Keyboard listener intercepts `ArrowDown`, `ArrowUp`, `Enter`, and `Escape` while the menu is open, applying the selected block transformation and stripping the `/query` token cleanly.
- **Markdown Autoformat Engine**:
  - Intercepts `onChange` in text blocks to match leading patterns (`^#{1,3}\s`, `^>\s`, `^[-*]\s`, `^\d+\.\s`, `^\[([ xX])?\]\s`, `^---$`, `^\$\$$`, `^```([a-z]*)$`) and converts the block type seamlessly while preserving caret focus.
