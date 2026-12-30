// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import type { ProjectCategory } from '../../types/project';

export interface CategoryColors {
  bg: string;
  text: string;
  border: string;
}

const tint = (category: ProjectCategory): CategoryColors => ({
  bg: `var(--cat-${category}-bg)`,
  text: `var(--cat-${category}-text)`,
  border: `var(--cat-${category}-border)`,
});

/** Category tints. The values live in app.css, so they follow light/dark mode. */
export const categoryColors: Record<ProjectCategory, CategoryColors> = {
  research: tint('research'),
  planning: tint('planning'),
  code: tint('code'),
  meetings: tint('meetings'),
  onboarding: tint('onboarding'),
  brainstorms: tint('brainstorms'),
  writing: tint('writing'),
  design: tint('design'),
};
