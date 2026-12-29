/** Only allow redirects back into this app, never to another site or back to the login pages. */
export const safeReturn = (url: string | null | undefined) =>
  url && url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\") && !/^\/(login|register|welcome)/.test(url) ? url : "/";
