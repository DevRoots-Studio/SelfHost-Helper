/** The address of a file in `public/`, wherever the site is mounted (vite.config.ts). */
export const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`;

/** Whether this page is published under the main one, which it can then link back to. */
export const underMainPage = import.meta.env.BASE_URL !== "/";
