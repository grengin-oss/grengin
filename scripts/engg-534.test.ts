// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0
//
// ENGG-534: the chat composer limits web search and attachments to what the
// selected model supports. These cover the pure capability helpers the composer
// and Chat view build on; only an explicit `false` on a model blocks anything,
// so models that don't send the fields keep today's behaviour.
import assert from 'node:assert/strict';
import {
  isImageAttachment,
  isPdfAttachment,
  isVideoAttachment,
  modelAttachmentBlock,
  modelAllowsMultipleImages,
  modelMissesEarlierFiles,
  modelAcceptAttribute,
  type GlobalAttachments,
  type ModelInfo,
} from '../src/lib/api/models.js';

const png = { name: 'shot.png', type: 'image/png' };
const heic = { name: 'IMG_1.HEIC', type: '' }; // extension-only, upper-case
const pdf = { name: 'report.pdf', type: 'application/pdf' };
const pdfByExt = { name: 'report.PDF', type: '' };
const csv = { name: 'data.csv', type: 'text/csv' };
const mp4 = { name: 'clip.mp4', type: 'video/mp4' };
const mkv = { name: 'Movie.MKV', type: '' }; // extension-only, blank MIME, upper-case

// ── File-kind detection ──────────────────────────────────────────────────────
assert.equal(isImageAttachment(png), true);
assert.equal(isImageAttachment(heic), true);
assert.equal(isImageAttachment(pdf), false);
assert.equal(isImageAttachment(csv), false);
assert.equal(isPdfAttachment(pdf), true);
assert.equal(isPdfAttachment(pdfByExt), true);
assert.equal(isPdfAttachment(png), false);
assert.equal(isVideoAttachment(mp4), true);
assert.equal(isVideoAttachment(mkv), true); // blank MIME, matched by extension
assert.equal(isVideoAttachment(png), false);
assert.equal(isVideoAttachment(pdf), false);
assert.equal(isVideoAttachment(csv), false);

// ── modelAttachmentBlock: only an explicit `false` blocks ────────────────────
const noVision: ModelInfo = { key: 'm', name: 'M', supports_vision: false };
const noPdf: ModelInfo = { key: 'm', name: 'M', supports_pdf_native: false };
const noVideo: ModelInfo = { key: 'm', name: 'M', supports_video: false };
const full: ModelInfo = {
  key: 'm',
  name: 'M',
  supports_vision: true,
  supports_pdf_native: true,
  supports_multiple_images: true,
  supports_video: true,
};
const silent: ModelInfo = { key: 'm', name: 'M' }; // sends none of the fields

// No vision → images blocked, but other files (incl. PDFs, videos) are not.
assert.equal(modelAttachmentBlock(noVision, png), 'no_images');
assert.equal(modelAttachmentBlock(noVision, heic), 'no_images');
assert.equal(modelAttachmentBlock(noVision, pdf), null);
assert.equal(modelAttachmentBlock(noVision, csv), null);
assert.equal(modelAttachmentBlock(noVision, mp4), null);

// No PDF → PDFs blocked, images fine.
assert.equal(modelAttachmentBlock(noPdf, pdf), 'no_pdf');
assert.equal(modelAttachmentBlock(noPdf, pdfByExt), 'no_pdf');
assert.equal(modelAttachmentBlock(noPdf, png), null);

// No video → videos blocked, images/PDFs/docs fine.
assert.equal(modelAttachmentBlock(noVideo, mp4), 'no_video');
assert.equal(modelAttachmentBlock(noVideo, mkv), 'no_video');
assert.equal(modelAttachmentBlock(noVideo, png), null);
assert.equal(modelAttachmentBlock(noVideo, pdf), null);
assert.equal(modelAttachmentBlock(noVideo, csv), null);

// A fully-capable model and a model that sends no capability fields both allow
// everything (today's behaviour is preserved for silent models).
for (const file of [png, heic, pdf, csv, mp4, mkv]) {
  assert.equal(modelAttachmentBlock(full, file), null);
  assert.equal(modelAttachmentBlock(silent, file), null);
}
// A null/undefined model never blocks.
assert.equal(modelAttachmentBlock(undefined, png), null);
assert.equal(modelAttachmentBlock(null, pdf), null);

// ── modelAllowsMultipleImages: false only when explicitly capped ─────────────
const oneImage: ModelInfo = { key: 'm', name: 'M', supports_multiple_images: false };
assert.equal(modelAllowsMultipleImages(oneImage), false);
assert.equal(modelAllowsMultipleImages(full), true);
assert.equal(modelAllowsMultipleImages(silent), true); // field absent → allowed
assert.equal(modelAllowsMultipleImages(undefined), true);

// ── modelMissesEarlierFiles: drives the conversation switch toast ────────────
assert.equal(modelMissesEarlierFiles(noVision, [pdf, csv]), false);
assert.equal(modelMissesEarlierFiles(noVision, [pdf, png]), true);
assert.equal(modelMissesEarlierFiles(noPdf, [png, pdf]), true);
assert.equal(modelMissesEarlierFiles(full, [png, pdf, csv]), false);
assert.equal(modelMissesEarlierFiles(silent, [png, pdf]), false);
assert.equal(modelMissesEarlierFiles(noVision, []), false);
assert.equal(modelMissesEarlierFiles(undefined, [png, pdf]), false);
assert.equal(modelMissesEarlierFiles(noVideo, [png, pdf, csv]), false);
assert.equal(modelMissesEarlierFiles(noVideo, [csv, mp4]), true);
assert.equal(modelMissesEarlierFiles(full, [png, pdf, csv, mp4]), false);

// ── Live /models catalog shapes (single-image + no-PDF, image-gen, deepseek) ─
const gpt61Sol: ModelInfo = {
  key: 'gpt-6.1-sol',
  name: 'GPT-6.1 Sol',
  supports_vision: true,
  supports_multiple_images: false,
  supports_pdf_native: false,
  supports_web_search: true,
};
assert.equal(modelAttachmentBlock(gpt61Sol, png), null);
assert.equal(modelAttachmentBlock(gpt61Sol, pdf), 'no_pdf');
assert.equal(modelAttachmentBlock(gpt61Sol, csv), null);
assert.equal(modelAllowsMultipleImages(gpt61Sol), false);
assert.equal(modelMissesEarlierFiles(gpt61Sol, [png, csv]), false);
assert.equal(modelMissesEarlierFiles(gpt61Sol, [png, pdf]), true);

const deepseekV4Pro: ModelInfo = {
  key: 'deepseek-v4-pro',
  name: 'DeepSeek V4 Pro',
  supports_vision: false,
  supports_multiple_images: false,
  supports_pdf_native: false,
  supports_web_search: false,
};
assert.equal(modelAttachmentBlock(deepseekV4Pro, png), 'no_images');
assert.equal(modelAttachmentBlock(deepseekV4Pro, pdf), 'no_pdf');
assert.equal(modelAttachmentBlock(deepseekV4Pro, csv), null);
assert.equal(modelMissesEarlierFiles(deepseekV4Pro, [csv]), false);
assert.equal(modelMissesEarlierFiles(deepseekV4Pro, [png]), true);
assert.equal(modelMissesEarlierFiles(deepseekV4Pro, [pdf]), true);

// ── modelAcceptAttribute: file picker narrows to what the model supports ─────
const limits: GlobalAttachments = {
  accepted_types: ['image/*', 'application/pdf', 'text/*', '.docx', '.xlsx', '.csv'],
  max_file_size_bytes: 26214400,
  max_files_per_message: 32,
};
const limitsOpen: GlobalAttachments = { ...limits, accepted_types: ['*/*'] };

// Fully-capable / silent models leave the whole global list in place.
assert.equal(
  modelAcceptAttribute(limits, full),
  'image/*,application/pdf,text/*,.docx,.xlsx,.csv',
);
assert.equal(
  modelAcceptAttribute(limits, silent),
  'image/*,application/pdf,text/*,.docx,.xlsx,.csv',
);
assert.equal(
  modelAcceptAttribute(limits, undefined),
  'image/*,application/pdf,text/*,.docx,.xlsx,.csv',
);

// No vision → image tokens dropped; PDF and documents stay.
assert.equal(
  modelAcceptAttribute(limits, noVision),
  'application/pdf,text/*,.docx,.xlsx,.csv',
);
// No native PDF → the pdf token is dropped; images stay.
assert.equal(
  modelAcceptAttribute(limits, noPdf),
  'image/*,text/*,.docx,.xlsx,.csv',
);
// Neither images nor PDFs (deepseekV4Pro) → both dropped.
assert.equal(
  modelAcceptAttribute(limits, deepseekV4Pro),
  'text/*,.docx,.xlsx,.csv',
);

// ── Unrestricted global list (`*/*`, the real backend) ──────────────────────
// A fully-capable / silent / unknown model restricts nothing → picker stays
// fully unrestricted (undefined), matching today's behaviour.
assert.equal(modelAcceptAttribute(limitsOpen, full), undefined);
assert.equal(modelAcceptAttribute(limitsOpen, silent), undefined);
assert.equal(modelAcceptAttribute(limitsOpen, undefined), undefined);

// A model that restricts something gets the curated allowlist instead, with
// image/PDF tokens added only where supported. `accept` is an allowlist, so
// this is how the picker reflects capabilities when the global list is `*/*`.
const openNoVision = modelAcceptAttribute(limitsOpen, noVision); // vision:false, pdf:unset
assert.ok(openNoVision, 'a vision-less model under `*/*` gets a curated list');
assert.ok(openNoVision!.includes('text/*'), 'documents stay available');
assert.ok(!openNoVision!.split(',').includes('image/*'), 'images are hidden');
assert.ok(openNoVision!.includes('application/pdf'), 'PDF stays (pdf not restricted)');

const openNoPdf = modelAcceptAttribute(limitsOpen, noPdf); // pdf:false, vision:unset
assert.ok(openNoPdf!.split(',').includes('image/*'), 'images stay (vision not restricted)');
assert.ok(!openNoPdf!.includes('application/pdf'), 'PDF is hidden');
assert.ok(openNoPdf!.includes('text/*'), 'documents stay available');

// Neither images nor PDFs (deepseekV4Pro) → curated documents only.
const openNeither = modelAcceptAttribute(limitsOpen, deepseekV4Pro);
assert.ok(!openNeither!.split(',').includes('image/*'), 'images hidden');
assert.ok(!openNeither!.includes('application/pdf'), 'PDF hidden');
assert.ok(openNeither!.includes('.docx') && openNeither!.includes('text/*'), 'docs kept');

// A global list that is only images + PDFs, with a model that takes neither →
// nothing left to offer, so leave the picker unrestricted rather than block all.
const imagesPdfOnly: GlobalAttachments = {
  ...limits,
  accepted_types: ['image/*', 'application/pdf', '.png', '.pdf'],
};
assert.equal(modelAcceptAttribute(imagesPdfOnly, deepseekV4Pro), undefined);

// ── Video capability narrows the picker like images/PDFs ─────────────────────
const limitsWithVideo: GlobalAttachments = {
  ...limits,
  accepted_types: ['image/*', 'video/*', 'application/pdf', 'text/*', '.mp4', '.csv'],
};
// Video-capable (full) / silent models keep the whole explicit list.
assert.equal(
  modelAcceptAttribute(limitsWithVideo, full),
  'image/*,video/*,application/pdf,text/*,.mp4,.csv',
);
assert.equal(
  modelAcceptAttribute(limitsWithVideo, silent),
  'image/*,video/*,application/pdf,text/*,.mp4,.csv',
);
// No video → both the `video/*` wildcard and the `.mp4` extension are dropped;
// everything else stays.
assert.equal(
  modelAcceptAttribute(limitsWithVideo, noVideo),
  'image/*,application/pdf,text/*,.csv',
);

// Unrestricted global list: a video-less model gets the curated allowlist with
// `video/*` hidden, while images/PDFs stay (vision/pdf not restricted here).
const openNoVideo = modelAcceptAttribute(limitsOpen, noVideo);
assert.ok(openNoVideo, 'a video-less model under `*/*` gets a curated list');
assert.ok(!openNoVideo!.split(',').includes('video/*'), 'videos are hidden');
assert.ok(openNoVideo!.split(',').includes('image/*'), 'images stay (vision not restricted)');
assert.ok(openNoVideo!.includes('application/pdf'), 'PDF stays (pdf not restricted)');
assert.ok(openNoVideo!.includes('text/*'), 'documents stay available');

// A fully-capable model under `*/*` still restricts nothing → video stays
// offered and the picker is left fully unrestricted.
assert.equal(modelAcceptAttribute(limitsOpen, full), undefined);

console.log('engg-534.test.ts: all assertions passed');
