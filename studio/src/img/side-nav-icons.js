import { html } from 'lit';

/** Double chevron pointing left, shown on the side nav toggle while the nav is expanded. */
export const doubleChevronLeftIcon = html`
    <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
    >
        <path d="M10 5l-5 5 5 5" />
        <path d="M16 5l-5 5 5 5" />
    </svg>
`;

/** Double chevron pointing right, shown on the side nav toggle while the nav is collapsed. */
export const doubleChevronRightIcon = html`
    <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
    >
        <path d="M4 5l5 5-5 5" />
        <path d="M10 5l5 5-5 5" />
    </svg>
`;

/** Masks side nav icon: a checker square. */
export const masksIcon = html`
    <svg
        slot="icon"
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="currentColor"
        stroke="currentColor"
        stroke-width="1.5"
        role="img"
        aria-label="Masks"
    >
        <rect x="2.75" y="2.75" width="14.5" height="14.5" rx="2" fill="none" />
        <rect x="3" y="3" width="7" height="7" />
        <rect x="10" y="10" width="7" height="7" />
    </svg>
`;

/** Surface baselines side nav icon: an image with a lightning bolt. */
export const surfaceBaselinesIcon = html`
    <svg
        slot="icon"
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        role="img"
        aria-label="Surface baselines"
    >
        <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" />
        <path d="M3 14l4-4 3 3" />
        <path d="M11.5 6.5l-2 3h3l-2 3" />
    </svg>
`;
