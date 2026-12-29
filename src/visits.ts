/**
 * Counting visits: Vercel Web Analytics, on a build that Vercel made and on no other (ADR 0088).
 *
 * The script comes from the site's own host and reports to it, so the policy in vercel.json needs no exception.
 * It sets no cookie and stores nothing. What it reports is the page, where the visitor came from, and the kind of
 * device and browser. Nothing of a round is in it: the game hands it nothing, and it has no access to the record.
 *
 * `/_vercel/insights/` exists only at the root of a Vercel deployment with Web Analytics switched on in the
 * project, which is why this one address begins with a slash, and why every other build leaves the script out.
 */
declare const __VISITS__: boolean | undefined;

/** Did Vercel make this build? Set by vite.config.ts. */
export const counted = typeof __VISITS__ !== 'undefined' && __VISITS__;

export const SCRIPT = '/_vercel/insights/script.js';

type Queue = ((...a: unknown[]) => void) | undefined;
interface Page {
  va?: Queue;
  vaq?: unknown[][];
  readonly navigator: { readonly onLine: boolean };
  readonly document: {
    querySelector(q: string): unknown;
    createElement(tag: 'script'): { src: string; defer: boolean };
    readonly head: { append(node: never): void };
  };
}

/** Ask the host for its counting script, once. It reports the visit itself. Returns whether it was asked for. */
export function count(page: Page = window as unknown as Page): boolean {
  // Without a network the request could only fail, and the page on the device is no new visit to the host.
  if (!page.navigator.onLine || page.document.querySelector(`script[src="${SCRIPT}"]`)) return false;
  // What is reported before the script has arrived waits here for it.
  page.va ??= (...a: unknown[]) => void (page.vaq ??= []).push(a);
  const script = page.document.createElement('script');
  script.src = SCRIPT;
  script.defer = true;
  page.document.head.append(script as never);
  return true;
}
