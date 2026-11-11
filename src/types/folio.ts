export type UserRole = 'ADMIN' | 'EDITOR';

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export type FieldValueType = 'STRING' | 'NUMBER' | 'DATE' | 'KEYWORD';

export interface FieldDefinition {
  id: string;
  name: string;        // e.g. "subtitle", "type", "subSubtitle", "abstract", "resources"
  label: string;       // e.g. "Subtitle", "Type (Tag-Based)", "Abstract", "Issue Date", "Discipline"
  type: FieldValueType;
  isDefault: boolean;  // true for "description"
  isRequired: boolean;
  options?: string[];  // optional suggested keywords
  createdAt: string;
}

export interface TagRecord {
  id: string;
  name: string;
  slug: string;
  color: string;
  postCount?: number;
}

export type BlockAlignment = 'left' | 'center' | 'right' | 'justify';
export type MediaAlignment = 'left' | 'center' | 'right' | 'full';
export type TextDirection = 'LTR' | 'RTL' | 'AUTO';

export interface MediaGroupItem {
  id: string;
  mediaAssetId?: string;
  url: string;
  caption: string;
  alt: string;
  mimeType?: string;
  originalName?: string;
  sha256Hash?: string;
}

export type CalloutVariant =
  | 'note'
  | 'info'
  | 'tip'
  | 'success'
  | 'warning'
  | 'danger'
  | 'quote'
  | 'example'
  | 'bug';

export type PlateBlockType =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'blockquote'
  | 'callout'
  | 'code'
  | 'math'
  | 'mermaid'
  | 'media'
  | 'media-group'
  | 'table'
  | 'ul'
  | 'ol'
  | 'divider';

export interface PlateBlock {
  id: string;
  type: PlateBlockType;
  content: string; // Rich inline markdown / text with [[WikiLinks]], **bold**, *italic*, `code`, #tags, [key:: val]
  direction?: TextDirection;
  align?: BlockAlignment;
  justify?: boolean;
  // For callout blocks
  calloutVariant?: CalloutVariant;
  calloutTitle?: string;
  // For single media blocks
  mediaUrl?: string;
  mediaCaption?: string;
  mediaAlt?: string;
  mediaWidth?: number; // percentage 25 - 100
  mediaAlign?: MediaAlignment;
  mediaAssetId?: string;
  // For media-group blocks (auto-grouped consecutive media items, max 4 visible cells + +N badge)
  mediaItems?: MediaGroupItem[];
  // For table blocks
  tableRows?: string[][];
  // For list blocks
  listItems?: { text: string; checked?: boolean }[];
  // For code blocks
  language?: string;
}

export interface PostFieldValueMap {
  [fieldName: string]: string | number | null;
}

export interface DocumentLockInfo {
  postId: string;
  userId: string;
  username: string;
  displayName: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface PostRecord {
  id: string;
  slug: string;
  title: string;
  coverImage: string | null;
  status: 'DRAFT' | 'RELEASED';
  direction: TextDirection;
  justifyParagraphs: boolean;
  contentBlocks: PlateBlock[];
  rawMarkdown: string;
  obsidianFolder?: string | null;
  authorId: string;
  authorName: string;
  authorUsername: string;
  fields: PostFieldValueMap; // includes fields.description by default
  tags: string[];            // array of tag names
  lock: DocumentLockInfo | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface MediaAssetRecord {
  id: string;
  sha256Hash: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  publicUrl: string;
  uploadedBy: string;
  createdAt: string;
  linkedPosts: {
    postId: string;
    postTitle: string;
    postSlug: string;
    usageContext: string;
  }[];
}

export interface AuditLogRecord {
  id: string;
  username: string;
  action: string;
  details: string;
  createdAt: string;
}
