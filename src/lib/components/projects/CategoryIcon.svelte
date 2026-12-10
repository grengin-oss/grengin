<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Line-art category icons matching the Grengin "Projects" Figma mock. The four
  categories shown in the mock (design, writing, planning, brainstorms) use the
  exact exported paths; the rest use icons drawn in the same stroke style so the
  whole set reads as one family. Colour follows `currentColor`, so the tile that
  wraps the icon sets the hue.
-->
<script lang="ts">
  import type { ProjectCategory } from "../../types/project";

  let { category, size = 22 }: { category: ProjectCategory; size?: number } =
    $props();
</script>

{#if category === "design"}
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
    <path d="M11 2.75C9.91659 2.75 8.8438 2.96339 7.84286 3.37799C6.84193 3.7926 5.93245 4.40029 5.16637 5.16637C4.40029 5.93245 3.7926 6.84193 3.37799 7.84286C2.96339 8.8438 2.75 9.91659 2.75 11C2.75 12.0834 2.96339 13.1562 3.37799 14.1571C3.7926 15.1581 4.40029 16.0675 5.16637 16.8336C5.93245 17.5997 6.84193 18.2074 7.84286 18.622C8.8438 19.0366 9.91659 19.25 11 19.25C12.0083 19.25 12.65 18.5167 12.65 17.6917C12.65 17.2333 12.4667 16.8667 12.1917 16.5917C11.9167 16.3167 11.7333 15.95 11.7333 15.4917C11.7333 14.6667 12.4667 13.9333 13.2917 13.9333H15.5833C16.5558 13.9333 17.4884 13.547 18.1761 12.8594C18.8637 12.1718 19.25 11.2391 19.25 10.2667C19.25 6.23333 15.5833 2.75 11 2.75Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
    <path d="M7.42813 10.0833C7.42813 10.3871 7.18188 10.6333 6.87812 10.6333C6.57437 10.6333 6.32812 10.3871 6.32812 10.0833C6.32812 9.77957 6.57437 9.53333 6.87812 9.53333C7.18188 9.53333 7.42813 9.77957 7.42813 10.0833Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
    <path d="M9.71719 6.87501C9.71719 7.17877 9.47094 7.42501 9.16719 7.42501C8.86343 7.42501 8.61719 7.17877 8.61719 6.87501C8.61719 6.57126 8.86343 6.32501 9.16719 6.32501C9.47094 6.32501 9.71719 6.57126 9.71719 6.87501Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
    <path d="M13.8422 6.87501C13.8422 7.17877 13.5959 7.42501 13.2922 7.42501C12.9884 7.42501 12.7422 7.17877 12.7422 6.87501C12.7422 6.57126 12.9884 6.32501 13.2922 6.32501C13.5959 6.32501 13.8422 6.57126 13.8422 6.87501Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{:else if category === "writing"}
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
    <path d="M3.66406 18.3333L7.33073 17.4167L17.4141 7.33334C17.7787 6.96866 17.9836 6.47406 17.9836 5.95834C17.9836 5.44261 17.7787 4.94801 17.4141 4.58334C17.0494 4.21866 16.5548 4.01379 16.0391 4.01379C15.5233 4.01379 15.0287 4.21866 14.6641 4.58334L4.58073 14.6667L3.66406 18.3333Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
    <path d="M12.8359 6.41669L15.5859 9.16669" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{:else if category === "planning"}
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
    <path d="M7.33333 3.66669H14.6667C15.6792 3.66669 16.5 4.4875 16.5 5.50002V17.4167C16.5 18.4292 15.6792 19.25 14.6667 19.25H7.33333C6.32081 19.25 5.5 18.4292 5.5 17.4167V5.50002C5.5 4.4875 6.32081 3.66669 7.33333 3.66669Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
    <path d="M8.25 11H13.75M8.25 14.6667H11.9167M8.25 3.66669H13.75V6.41669H8.25V3.66669Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{:else if category === "brainstorms"}
  <svg width={size} height={size} viewBox="0 0 19 19" fill="none" aria-hidden="true">
    <path d="M7.12344 14.25H11.8734M7.91511 16.625H11.0818M9.49844 2.37497C8.48748 2.36865 7.50087 2.68505 6.68214 3.27815C5.86341 3.87125 5.25527 4.7101 4.94618 5.67268C4.6371 6.63525 4.6432 7.67134 4.96359 8.63021C5.28398 9.58908 5.90196 10.4207 6.72761 11.0041C7.20261 11.4 7.51928 11.9541 7.51928 12.6666H11.4776C11.4776 11.9541 11.7943 11.4 12.2693 11.0041C13.0949 10.4207 13.7129 9.58908 14.0333 8.63021C14.3537 7.67134 14.3598 6.63525 14.0507 5.67268C13.7416 4.7101 13.1335 3.87125 12.3147 3.27815C11.496 2.68505 10.5094 2.36865 9.49844 2.37497Z" stroke-width="1.425" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{:else if category === "research"}
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
    <path d="M9.625 16.0417C13.1228 16.0417 15.9583 13.2061 15.9583 9.70835C15.9583 6.21055 13.1228 3.37502 9.625 3.37502C6.1272 3.37502 3.29167 6.21055 3.29167 9.70835C3.29167 13.2061 6.1272 16.0417 9.625 16.0417Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
    <path d="M18.7083 18.7917L14.1042 14.1875" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{:else if category === "code"}
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
    <path d="M7.33333 7.33331L3.66667 11L7.33333 14.6666M14.6667 7.33331L18.3333 11L14.6667 14.6666M12.8333 4.58331L9.16667 17.4166" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{:else if category === "meetings"}
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
    <path d="M5.5 5.49998H16.5C17.3284 5.49998 18 6.17155 18 6.99998V16.5C18 17.3284 17.3284 18 16.5 18H5.5C4.67157 18 4 17.3284 4 16.5V6.99998C4 6.17155 4.67157 5.49998 5.5 5.49998Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
    <path d="M4 9.16665H18M7.33333 3.66665V5.49998M14.6667 3.66665V5.49998" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{:else if category === "onboarding"}
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
    <path d="M5.5 7.33331H16.5C17.3284 7.33331 18 8.00489 18 8.83331V15.8333C18 16.6617 17.3284 17.3333 16.5 17.3333H5.5C4.67157 17.3333 4 16.6617 4 15.8333V8.83331C4 8.00489 4.67157 7.33331 5.5 7.33331Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
    <path d="M14.6667 17.3333V5.83331C14.6667 5.4355 14.5086 5.05396 14.2273 4.77266C13.946 4.49135 13.5645 4.33331 13.1667 4.33331H8.83333C8.43552 4.33331 8.05398 4.49135 7.77268 4.77266C7.49137 5.05396 7.33333 5.4355 7.33333 5.83331V17.3333" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{:else}
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
    <path d="M3.66667 5.49998C3.66667 4.4875 4.4875 3.66665 5.5 3.66665H8.68142C9.11153 3.66665 9.52883 3.81789 9.85992 4.09407L11.1401 5.15923C11.4712 5.43541 11.8885 5.58665 12.3186 5.58665H16.5C17.5125 5.58665 18.3333 6.4075 18.3333 7.41998V16.5C18.3333 17.5125 17.5125 18.3333 16.5 18.3333H5.5C4.4875 18.3333 3.66667 17.5125 3.66667 16.5V5.49998Z" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor"/>
  </svg>
{/if}
