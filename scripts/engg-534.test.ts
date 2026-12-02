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

// ── File-kind detection ──────────────────────────────────────────────────────
assert.equal(isImageAttachment(png), true);
assert.equal(isImageAttachment(heic), true);
assert.equal(isImageAttachment(pdf), false);
assert.equal(isImageAttachment(csv), false);
assert.equal(isPdfAttachment(pdf), true);
assert.equal(isPdfAttachment(pdfByExt), true);
assert.equal(isPdfAttachment(png), false);

// ── modelAttachmentBlock: only an explicit `false` blocks ────────────────────
const noVision: ModelInfo = { key: 'm', name: 'M', supports_vision: false };
const noPdf: ModelInfo = { key: 'm', name: 'M', supports_pdf_native: false };
const full: ModelInfo = {
  key: 'm',
  name: 'M',
  supports_vision: true,
  supports_pdf_native: true,
  supports_multiple_images: true,
};
const silent: ModelInfo = { key: 'm', name: 'M' }; // sends none of the fields

// No vision → images blocked, but other files (incl. PDFs) are not.
assert.equal(modelAttachmentBlock(noVision, png), 'no_images');
assert.equal(modelAttachmentBlock(noVision, heic), 'no_images');
assert.equal(modelAttachmentBlock(noVision, pdf), null);
assert.equal(modelAttachmentBlock(noVision, csv), null);

// No PDF → PDFs blocked, images fine.
assert.equal(modelAttachmentBlock(noPdf, pdf), 'no_pdf');
assert.equal(modelAttachmentBlock(noPdf, pdfByExt), 'no_pdf');
assert.equal(modelAttachmentBlock(noPdf, png), null);

// A fully-capable model and a model that sends no capability fields both allow
// everything (today's behaviour is preserved for silent models).
for (const file of [png, heic, pdf, csv]) {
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

// An unrestricted global list can't be enumerated into a narrower set → stays
// unrestricted (the post-selection block still guards it).
assert.equal(modelAcceptAttribute(limitsOpen, noVision), undefined);

// A global list that is only images + PDFs, with a model that takes neither →
// nothing left to offer, so leave the picker unrestricted rather than block all.
const imagesPdfOnly: GlobalAttachments = {
  ...limits,
  accepted_types: ['image/*', 'application/pdf', '.png', '.pdf'],
};
assert.equal(modelAcceptAttribute(imagesPdfOnly, deepseekV4Pro), undefined);

console.log('engg-534.test.ts: all assertions passed');
