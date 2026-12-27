/** Entry of the service worker. tools/stamp.ts builds it to sw.js, beside the page: it can only speak for what lies below it. */
import { attend, type Release, type Scope } from './worker.ts';

declare const __RELEASE__: Release;

attend(self as unknown as Scope, __RELEASE__);
