// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { request } from './client';

/**
 * The kind of model returned by the registry. Loaded automatically from the
 * backend model registry — the frontend never hardcodes which models exist.
 * - `text_generator`  — regular chat/completion models
 * - `image_generator` — image generation / editing models (e.g. gpt-image-2)
 * - `text_embedder`   — embedding models (not selectable in chat)
 */
export type ModelType = 'text_generator' | 'image_generator' | 'text_embedder';

export interface ModelInfo {
  key: string;
  name: string;
  /** Registry model type. Absent on legacy responses → treated as text. */
  model_type?: ModelType;
  engine?: string;
  comment?: string | null;
  context_window?: number;
  /**
   * Max prompt size the model accepts — the context-window ceiling the usage
   * meter measures against. grengin-api's /models reports this (not
   * `context_window`), so the meter falls back to it.
   */
  max_input_tokens?: number;
  max_output_tokens?: number;
  supports_streaming?: boolean;
  supports_tools?: boolean;
  supports_vision?: boolean;
  /**
   * Whether the model can take more than one image in a single message. Absent
   * on older/gateway responses → treated as "no limit" (today's behaviour); only
   * an explicit `false` caps a message at one image. (grengin-api /models.)
   */
  supports_multiple_images?: boolean;
  supports_pdf_native?: boolean;
  /**
   * Whether the model can read video attachments. Absent on older/gateway
   * responses → treated as "supported" (today's behaviour); only an explicit
   * `false` drops videos from the picker and blocks them on attach. Mirrors
   * `supports_vision` for images. (grengin-api /models.)
   */
  supports_video?: boolean;
  supports_web_search?: boolean;
  /** Max images an image model may return per request. A model property, not a user control. */
  max_images?: number | null;
  /** Per-image price for image models (server-side accounting; informational on FE). */
  price_per_image?: number | null;
  pricing?: {
    input: number;
    output: number;
  };
  /**
   * Catalog metadata (grengin-api 0.9.14). `specialty` is always present on a
   * 0.9.14 response (`general` when the catalog names none); the rest are
   * optional and simply hidden when absent. Gateway/plugin copies borrow these
   * from the matching catalog model; `default` applies only to a provider's own
   * engine, never to gateway copies.
   */
  specialty?: string;
  summary?: string;
  price_tier?: string;
  recommended?: boolean;
  default?: boolean;
  versions?: ModelInfo[];
}

export interface ProviderInfo {
  key: string;
  name: string;
  icon: string;
  icon_dark?: string;
  status?: string;
  models: ModelInfo[];
}

/** A specialty code with its English label (used when the webapp can't translate the code). */
export interface SpecialtyInfo {
  id: string;
  label: string;
  description?: string;
}

/** A price-tier code with its English label. */
export interface PriceTierInfo {
  id: string;
  label: string;
}

/**
 * Attachment limits the chat stream enforces (grengin-api 0.9.14). Read from
 * `GET /models` so the composer validates before sending.
 */
export interface GlobalAttachments {
  /** HTML `accept` tokens; a lone match-anything entry means leave the input unrestricted. */
  accepted_types: string[];
  max_file_size_bytes: number;
  max_files_per_message: number;
}

export interface ModelsResponse {
  providers: ProviderInfo[];
  /** Specialty catalog (codes + English labels) for codes the webapp can't translate. */
  specialties?: SpecialtyInfo[];
  /** Price-tier catalog (codes + English labels). */
  price_tiers?: PriceTierInfo[];
  /** Attachment limits enforced by the chat stream. */
  global_attachments?: GlobalAttachments;
}

/** Fallback attachment limits when the server doesn't send `global_attachments`. */
export const DEFAULT_GLOBAL_ATTACHMENTS: GlobalAttachments = {
  accepted_types: ['*/*'],
  max_file_size_bytes: 26214400, // 25 MiB
  max_files_per_message: 32,
};

/** True when the model generates images through the chat stream. */
export function isImageModel(model?: ModelInfo | null): boolean {
  return model?.model_type === 'image_generator';
}

/**
 * Engine key of the built-in Grengin engine (the workspace's Grengin AI
 * Credits gateway). A model whose registry `engine` is this is served *through
 * Grengin* rather than through a direct provider connection, so the chat avatar
 * badges it with the Grengin mark (see ChatMessage's `aiLogo`).
 */
export const GRENGIN_ENGINE_KEY = 'grengin';

/** True when the model is served through the built-in Grengin engine/gateway. */
export function isGrenginEngineModel(model?: ModelInfo | null): boolean {
  return model?.engine === GRENGIN_ENGINE_KEY;
}

/** Embedding models are never selectable in the chat composer. */
export function isSelectableChatModel(model?: ModelInfo | null): boolean {
  return !!model && model.model_type !== 'text_embedder';
}

/**
 * Look up a model across all providers by its key (or display name), returning
 * the model together with its provider. Used to resolve capabilities (e.g. is
 * the currently-selected model an image generator?). A supplied provider key
 * scopes the lookup so shared model names cannot switch providers on refresh.
 */
export function findModel(
  providers: ProviderInfo[],
  modelKeyOrName?: string | null,
  providerKey?: string | null,
): { provider: ProviderInfo; model: ModelInfo } | undefined {
  if (!modelKeyOrName) return undefined;
  for (const provider of providers) {
    if (providerKey && provider.key !== providerKey) continue;
    const model = provider.models.find(
      (m) => m.key === modelKeyOrName || m.name === modelKeyOrName,
    );
    if (model) return { provider, model };
  }
  return undefined;
}

// Speech Recognition API types
export interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: (event: SpeechRecognitionEvent) => void;
  onerror: (event: SpeechRecognitionErrorEvent) => void;
  onend: () => void;
  onstart: () => void;
}

export interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}

export interface SpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

export interface SpeechRecognitionResultList {
  length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}

export interface SpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

export interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

/** The HTML `accept` value for the file input, or undefined to leave it unrestricted. */
export function attachmentAcceptAttribute(limits: GlobalAttachments): string | undefined {
  const types = limits.accepted_types ?? [];
  if (types.length === 0 || types.some((t) => t === '*/*' || t === '*')) return undefined;
  return types.join(',');
}

/** Why an attachment is rejected, or null when it is acceptable. */
export type AttachmentRejection = 'too_big' | 'unsupported_type';

/**
 * Does a file match one of the HTML `accept` tokens? Tokens may be a MIME type
 * (`image/png`), a subtype wildcard (`image/*`), the match-anything token, or a
 * filename extension (`.pdf`).
 */
export function isAcceptedFileType(
  file: { name: string; type: string },
  acceptedTypes: string[],
): boolean {
  if (!acceptedTypes || acceptedTypes.length === 0) return true;
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return acceptedTypes.some((raw) => {
    const token = raw.trim().toLowerCase();
    if (!token || token === '*/*' || token === '*') return true;
    if (token.startsWith('.')) return name.endsWith(token);
    if (token.endsWith('/*')) return mime.startsWith(token.slice(0, -1)); // e.g. "image/"
    return mime === token;
  });
}

/** Image MIME types the composer recognises as attachable images. */
const IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'image/bmp',
  'image/tiff',
  'image/heic',
  'image/heif',
  'image/avif',
];

/** Image filename extensions the composer recognises as attachable images. */
const IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.tiff',
  '.tif',
  '.heic',
  '.heif',
  '.avif',
];

/** Does the file look like an image (by MIME type or extension)? */
export function isImageAttachment(file: { name: string; type: string }): boolean {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return IMAGE_MIME_TYPES.includes(type) || IMAGE_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/** Video MIME types the composer recognises as attachable videos. */
const VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
  'video/x-msvideo',
  'video/x-matroska',
  'video/mpeg',
  'video/3gpp',
  'video/3gpp2',
  'video/x-ms-wmv',
  'video/x-flv',
];

/** Video filename extensions the composer recognises as attachable videos. */
const VIDEO_EXTENSIONS = [
  '.mp4',
  '.m4v',
  '.webm',
  '.ogv',
  '.mov',
  '.avi',
  '.mkv',
  '.mpeg',
  '.mpg',
  '.3gp',
  '.wmv',
  '.flv',
];

/**
 * Does the file look like a video (by MIME type or extension)? Browsers leave
 * the MIME blank for some containers (e.g. `.mkv`), so the extension list backs
 * up the type check — mirrors {@link isImageAttachment}.
 */
export function isVideoAttachment(file: { name: string; type: string }): boolean {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return (
    type.startsWith('video/') ||
    VIDEO_MIME_TYPES.includes(type) ||
    VIDEO_EXTENSIONS.some((ext) => name.endsWith(ext))
  );
}

/** Does the file look like a PDF (by MIME type or `.pdf` extension)? */
export function isPdfAttachment(file: { name: string; type: string }): boolean {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return type === 'application/pdf' || name.endsWith('.pdf');
}

/** Does an HTML `accept` token (MIME, `type/*`, or `.ext`) name an image kind? */
function isImageAcceptToken(token: string): boolean {
  if (token === 'image/*') return true;
  if (token.startsWith('.')) return IMAGE_EXTENSIONS.includes(token);
  return IMAGE_MIME_TYPES.includes(token);
}

/** Does an HTML `accept` token name a PDF kind? */
function isPdfAcceptToken(token: string): boolean {
  return token === 'application/pdf' || token === '.pdf';
}

/** Does an HTML `accept` token (MIME, `type/*`, or `.ext`) name a video kind? */
function isVideoAcceptToken(token: string): boolean {
  if (token === 'video/*') return true;
  if (token.startsWith('.')) return VIDEO_EXTENSIONS.includes(token);
  return token.startsWith('video/') || VIDEO_MIME_TYPES.includes(token);
}

/** `image/*` is the one image token added to the picker for vision models. */
const IMAGE_ACCEPT_TOKENS = ['image/*'];

/** The PDF tokens added to the picker for models with native PDF support. */
const PDF_ACCEPT_TOKENS = ['application/pdf', '.pdf'];

/** `video/*` is the one video token added to the picker for video-capable models. */
const VIDEO_ACCEPT_TOKENS = ['video/*'];

/**
 * The non-image, non-PDF, non-video file kinds the composer supports, used to
 * build the picker's `accept` list when the backend leaves the global list
 * unrestricted (the match-anything token). The HTML `accept` attribute is an
 * allowlist — it can't say "anything except images" — so to reflect model
 * capabilities we list the document, data, audio and code types here and add
 * image/PDF/video tokens only when the model supports them. Kept broad so
 * narrowing hides only what the model
 * can't read; anything missing can still be drag-dropped (that path validates
 * against the unrestricted global list, not this one).
 */
const DEFAULT_DOCUMENT_ACCEPT_TOKENS = [
  'text/*',
  'audio/*',
  // Documents & rich text
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
  '.odp',
  '.rtf',
  // Data & markup
  '.csv',
  '.tsv',
  '.json',
  '.xml',
  '.yaml',
  '.yml',
  '.md',
  '.markdown',
  '.log',
  '.html',
  '.css',
  // Code
  '.js',
  '.ts',
  '.jsx',
  '.tsx',
  '.py',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.rs',
  '.go',
  '.php',
  '.rb',
  '.swift',
  '.kt',
  '.scala',
  '.r',
  '.sql',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.bat',
];

/**
 * The HTML `accept` value for the file input, narrowed to what the selected
 * model can actually read (ENGG-534). Image tokens are dropped when the model
 * can't see images (`supports_vision: false`), PDF tokens when it can't read
 * PDFs (`supports_pdf_native: false`), and video tokens when it can't read
 * videos (`supports_video: false`), so the OS file picker only offers files the
 * model supports.
 *
 * - An explicit global `accepted_types` list is filtered down by capability.
 * - An unrestricted, match-anything global list can't be filtered — `accept`
 *   is an allowlist, not a denylist — so when the model restricts
 *   something we fall back to a curated set ({@link DEFAULT_DOCUMENT_ACCEPT_TOKENS})
 *   plus image/PDF/video tokens only where supported; when the model restricts
 *   nothing the picker is left fully unrestricted (today's behaviour).
 *
 * The post-selection {@link modelAttachmentBlock} check still guards anything
 * that reaches the composer by other means (drag-and-drop, paste). A model that
 * doesn't send the capability fields keeps everything unrestricted.
 */
export function modelAcceptAttribute(
  limits: GlobalAttachments,
  model?: ModelInfo | null,
): string | undefined {
  const noImages = model?.supports_vision === false;
  const noPdf = model?.supports_pdf_native === false;
  const noVideo = model?.supports_video === false;
  const types = limits.accepted_types ?? [];
  const unrestricted =
    types.length === 0 || types.some((t) => t === '*/*' || t === '*');

  if (unrestricted) {
    // Nothing to narrow → keep the picker fully unrestricted.
    if (!noImages && !noPdf && !noVideo) return undefined;
    // Build a capability-aware allowlist from the curated default set.
    const tokens = [
      ...DEFAULT_DOCUMENT_ACCEPT_TOKENS,
      ...(noImages ? [] : IMAGE_ACCEPT_TOKENS),
      ...(noPdf ? [] : PDF_ACCEPT_TOKENS),
      ...(noVideo ? [] : VIDEO_ACCEPT_TOKENS),
    ];
    return tokens.join(',');
  }

  // Explicit global list → filter it down by capability.
  if (!noImages && !noPdf && !noVideo) return attachmentAcceptAttribute(limits);
  const narrowed = types.filter((raw) => {
    const token = raw.trim().toLowerCase();
    if (noImages && isImageAcceptToken(token)) return false;
    if (noPdf && isPdfAcceptToken(token)) return false;
    if (noVideo && isVideoAcceptToken(token)) return false;
    return true;
  });
  // Everything was image/PDF/video and the model takes none → nothing left to
  // enumerate; leave the picker unrestricted rather than block all files.
  if (narrowed.length === 0) return undefined;
  return narrowed.join(',');
}

/**
 * Why the selected model can't accept a file, or null when it can. Only an
 * explicit `false` on the model's capability field blocks the file; absent
 * fields keep today's behaviour (the attachment is allowed). `no_images` covers
 * a model that can't see images at all (`supports_vision: false`); `no_pdf`
 * covers a model that can't read PDFs (`supports_pdf_native: false`);
 * `no_video` covers a model that can't read videos (`supports_video: false`).
 * The one-image-per-message cap (`supports_multiple_images: false`) is a count
 * constraint handled separately — see {@link modelAllowsMultipleImages}.
 */
export type ModelAttachmentBlock = 'no_images' | 'no_pdf' | 'no_video';

export function modelAttachmentBlock(
  model: ModelInfo | undefined | null,
  file: { name: string; type: string },
): ModelAttachmentBlock | null {
  if (!model) return null;
  if (model.supports_vision === false && isImageAttachment(file)) return 'no_images';
  if (model.supports_pdf_native === false && isPdfAttachment(file)) return 'no_pdf';
  if (model.supports_video === false && isVideoAttachment(file)) return 'no_video';
  return null;
}

/**
 * Whether the model may hold more than one image in a single message. True
 * unless the model explicitly sets `supports_multiple_images: false`, so models
 * that don't send the field keep today's behaviour.
 */
export function modelAllowsMultipleImages(model: ModelInfo | undefined | null): boolean {
  return !(model != null && model.supports_multiple_images === false);
}

/**
 * Given the files already carried by earlier messages in a conversation, does
 * the model fail to support any of them? Used to warn (a soft toast) when the
 * user switches to a model that can't read images/PDFs already in the thread.
 */
export function modelMissesEarlierFiles(
  model: ModelInfo | undefined | null,
  files: Array<{ name: string; type: string }>,
): boolean {
  if (!model) return false;
  return files.some((file) => modelAttachmentBlock(model, file) !== null);
}

/** Validate one file against the global attachment limits (size + type). */
export function validateAttachment(
  file: { name: string; type: string; size: number },
  limits: GlobalAttachments,
): AttachmentRejection | null {
  if (file.size > limits.max_file_size_bytes) return 'too_big';
  if (!isAcceptedFileType(file, limits.accepted_types)) return 'unsupported_type';
  return null;
}

/** Read `global_attachments` from a models response, falling back to defaults. */
export function resolveGlobalAttachments(res?: Partial<ModelsResponse> | null): GlobalAttachments {
  const g = res?.global_attachments;
  if (!g) return { ...DEFAULT_GLOBAL_ATTACHMENTS };
  return {
    accepted_types:
      Array.isArray(g.accepted_types) && g.accepted_types.length > 0
        ? g.accepted_types
        : DEFAULT_GLOBAL_ATTACHMENTS.accepted_types,
    max_file_size_bytes:
      typeof g.max_file_size_bytes === 'number' && g.max_file_size_bytes > 0
        ? g.max_file_size_bytes
        : DEFAULT_GLOBAL_ATTACHMENTS.max_file_size_bytes,
    max_files_per_message:
      typeof g.max_files_per_message === 'number' && g.max_files_per_message > 0
        ? g.max_files_per_message
        : DEFAULT_GLOBAL_ATTACHMENTS.max_files_per_message,
  };
}

/**
 * The catalog's default model for a provider (0.9.14 `default` flag), or
 * undefined when none is marked. If more than one is marked, the first wins.
 */
export function defaultModelForProvider(provider: ProviderInfo): ModelInfo | undefined {
  return provider.models.find((m) => m.default === true && isSelectableChatModel(m));
}

/**
 * Fetch available models and providers. Pass the UI `locale` (e.g. `ja`,
 * `fr-CA`) so the backend resolves model `summary` strings into that language
 * (grengin-api 0.9.14); summaries fall back fr-CA → fr → en server-side.
 */
export async function getModels(locale?: string): Promise<ModelsResponse> {
  const query = locale && locale.trim() ? `?locale=${encodeURIComponent(locale.trim())}` : '';
  return request<ModelsResponse>(`/models${query}`);
}
