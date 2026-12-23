# Putting the game on the web

`npm run build` writes the whole site to `dist/`: static files, no server code, no keys, no accounts. Any web server will do. This page is about [Vercel](https://vercel.com), for which the repository is set up.

| File | What it settles |
|---|---|
| [vercel.json](../vercel.json) | Install and build commands, the folder to publish, caching, security headers |
| [.vercelignore](../.vercelignore) | What an upload with the Vercel CLI contains |
| [tools/stamp.ts](../tools/stamp.ts) | Names in the build, tags in the page's head |
| [tools/check-dist.mjs](../tools/check-dist.mjs) | The last step of the build: refuses an incomplete one, prints its size |
| [tools/preview-vercel.mjs](../tools/preview-vercel.mjs) | `npm run preview:vercel`: `dist/` on your own machine with Vercel's headers |

![From the repository to the player. A push is checked on GitHub and built on Vercel. Files with a mark of their contents in the name are kept by the browser for a year, the page itself is asked about on every visit. The browser loads the page, the hole, the title, then golfer and animals, and last the graph.](diagrams/delivery.nifdi.svg)

What this page says about Vercel was read in its documentation in December 2026; the addresses are at the end. The build was tried with `vercel build` 69.8, which needs no account, from exactly the files `.vercelignore` lets through, and with Node.js 22 and 26. The headers were tried on a local server that applies `vercel.json` to the letter. Nothing has been deployed yet, so what only a real deployment can show is on the list [below](#after-the-first-deployment).

## From GitHub

This is the way to go. Every push to `main` then becomes the public site, and every other branch and pull request gets a preview at an address of its own.

1. Bring the game to the branch `main` on GitHub, and look there that `vercel.json` is in the list of files. Vercel builds `main` the moment the repository is imported. If the game is still on another branch, there is nothing to build, and what goes public is an empty site.
2. Sign in to Vercel with the GitHub account that owns the repository. A new account is asked for a plan; the free one is called Hobby. Open [vercel.com/new](https://vercel.com/new) and import the repository. Vercel's GitHub app asks which repositories it may see; this one is enough.
3. Leave the root directory as it is and all other fields alone. `vercel.json` names the Vite preset, `npm ci`, `npm run build` and `dist`, and overrules what the form says.
4. No environment variables are needed. Deploy. Near its end the log has two lines from `check-dist`: number of files, holes and megabytes. If something is missing, the build stops there and says what; the site stays as it was.
5. Look at **Environment Variables** in the project's settings and see that **Enable access to System Environment Variables** is ticked. The build takes the site's address from there and puts it before the picture that a shared link shows. If it was not ticked, tick it and deploy again. Without it the game is the same, and a shared link has no picture.

`package.json` asks for Node.js 22 or later, for which Vercel takes its newest version, 26 at present.

Vercel builds without waiting for the tests on GitHub. To keep a fault from going public, let pull requests into `main` only when the jobs of [the workflow](../.github/workflows/ci.yml) have passed. A pull request from somebody else's copy of the repository gets its preview only after you allow it, on the pull request itself.

The free plan is for personal or non-commercial use only, say Vercel's terms.

If the repository is still private: on the free plan Vercel builds commits of a private repository only if their author is the owner of the Vercel account. A public repository has no such rule.

## With the CLI

```
npx vercel          # a preview
npx vercel --prod   # the public site
```

The first run asks for a login and for the project; its answers go to `.vercel/`, which stays out of Git.

**On the free plan this way is closed.** The CLI may upload at most 100 MB of source files there (1 GB on Pro), and a larger upload fails. With eighteen holes the upload is about 142 MB, and each hole more adds 4 to 8. The limit is written down for the CLI; for a repository on GitHub, which Vercel clones, the documentation names none. `--archive=tgz` is no way round it: the files are compressed already.

`.vercelignore` lets through only what the build reads. When the build needs a new file outside `public/` and `src/`, add it there. Tests, documents and the pipelines never leave the machine.

## After the first deployment

Open the address that ends in `.vercel.app` in a private window, so that nothing comes from an earlier visit. The addresses with a hash or a branch name in them ask for a Vercel login by default, and tell search engines to stay away.

- The title appears, a hole loads, a ball can be hit, there is sound after the first click.
- Play a hole, then load the page again: the field journal still knows it. So the graph engine runs and its store is on disk.
- The browser's console is empty. A line with "Content Security Policy" means that something new in the game needs a rule in `vercel.json`.
- `curl -sI` on `/` shows `cache-control: public, max-age=0, must-revalidate` and the policy; on a file under `/data/`, copied from the browser's network panel, `max-age=31536000, immutable`.
- `curl -sI -H 'Accept-Encoding: br'` on the `.wasm` file under `/assets/` shows `content-encoding: br` or `gzip`. It is 17 MB and must travel as about 5.
- `/holes/nothing.bin` answers 404 and not with the page.
- `/licenses.txt` is there.
- Paste the address into a chat: title, text and picture appear.
- Play a hole on a real phone, in Safari and in Firefox. The game was only ever tried in Chromium.

In a preview deployment Vercel adds its own toolbar, a script from vercel.live. The policy keeps it out, and the console says so. That is meant: the public site needs no script from elsewhere. Turn the toolbar off in the project's settings, or read [how to let it in](https://vercel.com/docs/vercel-toolbar/managing-toolbar).

## A domain of your own

**Settings**, **Domains**, **Add Existing** in the project; Vercel shows the DNS records to set and gets the certificate. Then deploy once more: the shared picture's address is written into the page during the build, and Vercel names the shortest production domain.

Decide this before people play. [Saves belong to an address](#where-the-saves-are).

## What is kept how long

| Files | In the browser | Why |
|---|---|---|
| `/`, `licenses.txt`, icons, manifest, `robots.txt`, `card.jpg`, licences of the typefaces | Asked about on every visit; the answer is "not changed" when nothing changed | They have fixed names. This is Vercel's default |
| `/assets/*`: program, styles, graph engine | One year, never asked about again | Vite writes a hash of the contents into each name |
| `/data/*`: holes, maps, models, textures, sound, typefaces, graph content | One year, never asked about again | `tools/stamp.ts` does the same for the files of `public/` |

A hole is about twenty files that must fit each other, and the program must fit them all. So the program carries a list of the exact names it was built with, `holes/midway/height.bin` being `data/holes/midway/height-bddd87ba.bin`. A page therefore only ever puts together files of one release. A visitor who comes back after a release fetches the page, the program (0.5 MB) and those files that changed.

A version in the query, `height.bin?v=2`, would look the same and is not safe. Vercel ignores the query of a static file. A page opened before a release would ask for the old version and be given the new bytes, and the browser would keep them under the old name for a year.

What happens to a page that was open while a release came out: it goes on, and finds everything that did not change. For a file that did change the host answers 404. Where a hole cannot be played without it, the game asks twice more, then says that a newer version has come out and offers to load the page again. What was played is kept. The program itself comes in parts, the maps, the sound and the graph among them, and every release renames most of them. A page that had not fetched one yet plays on without it, and says at the next hole that it is out of date.

Vercel sends the cache header with a 404 too, so a browser may remember for a year that an old name is gone. That would hurt after a rollback, when the old name is right again: the game would run without a map or without its journal. After a first failure the game therefore asks past the browser's memory, for data and for parts of the program.

Rolling back: **Instant Rollback** on the project's page. The free plan reaches back one deployment. After that, pushes no longer go live by themselves until a deployment is promoted again.

`cleanUrls` and `trailingSlash` are left alone: there is one page. There is no rewrite either. A missing file has to be an error, because a decoder given the start page in its place would fail in a way nobody understands.

## Security headers

| Header | Value | Reason |
|---|---|---|
| Content-Security-Policy | Everything from this address only. `'wasm-unsafe-eval'` for the graph engine and the decoder of the models, both WebAssembly; `blob:` for pictures inside the models, which three.js unpacks in memory | There is nothing to load from elsewhere, so nothing may be |
| | No inline styles or scripts, no `data:` | The game has none. An element with a `style` attribute in its markup would be ignored; setting `element.style` from the program is fine |
| | `frame-ancestors 'self'` | See below |
| X-Content-Type-Options | `nosniff` | |
| Referrer-Policy | `strict-origin-when-cross-origin` | The sources linked in the credits see which site a reader came from, not more |
| Permissions-Policy | Camera, microphone, location, motion sensors, screen capture, payment and USB are off | The game asks for none of them. It does not use fullscreen, wake lock or vibration either; those are left at the browser's default because a golf game may well want them one day |

Vercel adds `strict-transport-security` itself.

**Other sites may not show the game in a frame.** In a frame its saves are kept apart by the browser or not kept at all, its traffic is paid for by this project, and the notice that this is a work of fiction may be out of sight. To allow one site, write it after `'self'` in `frame-ancestors`. The packed build (`npm run build:packed`) is meant for frames and does not use these headers.

## Traffic

Vercel's free plan (Hobby) includes 100 GB of transfer and 1,000,000 requests a month. What a visitor fetches, in MB, measured in Chromium with an empty cache against `npm run preview:vercel`:

| A visitor who | Low or medium quality | High quality | Visitors a month within 100 GB |
|---|---|---|---|
| looks at the title | 18 | 26 | 3,900 to 5,700 |
| plays one hole | 27 | 34 | 2,900 to 3,800 |
| plays nine holes | 64 | 71 | 1,400 to 1,600 |
| plays 18 holes (reckoned) | about 116 | about 125 | 800 to 860 |

- The game chooses the quality by the device. Phones get low or medium, computers mostly medium or high.
- The title already brings the graph engine (4.6 MB), the program (0.4 MB), textures (4.4 or 12.3 MB) and the hole shown behind it (5.2 MB). Each further hole costs 4 to 9 MB with its models and sounds.
- The first three rows were measured when the course had nine holes. The row for 18 adds the files of holes 10 to 18 and what only they load: textures of rock walls, aspens and willows, needles of rock.
- Looking at the maps comes on top: up to 7 MB for all hole maps, up to 4 MB for the park map.
- A return visit costs under a kilobyte. After a release it costs the program and the files that changed.
- Requests are no concern: nine holes are about 220, so the transfer runs out first.
- How hard Vercel compresses is not documented. If it only used gzip, each first visit would cost about 1 MB more.

So the free plan carries a circle of friends, a talk or a small forum. It does not carry a day on the front page of a large site: 2,000 people who play nine holes fetch 130 to 140 GB. Vercel may then pause the account's projects, and visitors get an error page. In most cases one has to wait 30 days, and a paused project has to be resumed by hand. The **Usage** page of the dashboard shows where the month stands. The way out is the Pro plan, which charges for what goes over its credit, so set a spending limit there first.

The large parts, if it has to become less: the largest file of most holes is the photo of the country around it (`ring4.webp`, about 1.2 MB), then come light, ground and the photo of the hole itself, and the ground textures at high quality are 8 MB more than at medium.

## Where the saves are

Rounds, shots, the journal and the settings stay in the player's browser: the graph in the origin private file system, the rest in local storage. Nothing is sent anywhere. The browser keeps them for each address separately. So the `.vercel.app` address, a domain of your own, every preview and `localhost` each have their own record, and clearing the browser's data for the site erases it. **Settings**, "Your record", saves a copy to a file and loads it at another address.

A release does not touch them. The graph's fixed part, places, animals and links, is replaced when `public/graph/content.json` has a new version; what the player did stays.

## No offline play

There is a web manifest, so a phone can put the game on its home screen with its own icon. This was not tried on a real phone. There is no service worker. Without a network the game does not start, even if the browser still has the files.

## Sources

Vercel's documentation, read in December 2026:

- [Limits](https://vercel.com/docs/limits): 100 MB of source files with the CLI on the free plan, 1 GB on Pro; 15,000 files; no upper limit on the number of output files; 45 minutes and 64 GB of disk for a build; 100 deployments a day
- [Terms](https://vercel.com/legal/terms): the free plan "for your personal or non-commercial use"
- [Fair use](https://vercel.com/docs/limits/fair-use-guidelines) and the [free plan](https://vercel.com/docs/plans/hobby): 100 GB of transfer and 1,000,000 requests a month, and what happens beyond
- [vercel.json](https://vercel.com/docs/project-configuration/vercel-json): `headers`, `cleanUrls`, `trailingSlash`
- [Cache-Control](https://vercel.com/docs/caching/cache-control-headers), [CDN cache](https://vercel.com/docs/caching/cdn-cache) and [cache keys](https://vercel.com/docs/caching/cdn-cache/purge): defaults, and "query strings are ignored for static files"
- [Compression](https://vercel.com/docs/how-vercel-cdn-works/compression): which types; WebAssembly, JSON and JavaScript are, `.bin`, `.glb`, WebP and MP3 are not
- [System environment variables](https://vercel.com/docs/environment-variables/system-environment-variables): `VERCEL_PROJECT_PRODUCTION_URL`
- [.vercelignore](https://vercel.com/docs/deployments/vercel-ignore), [CLI deploy](https://vercel.com/docs/cli/deploy), [Git](https://vercel.com/docs/git), [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), [domains](https://vercel.com/docs/domains/working-with-domains/add-a-domain), [deployment protection](https://vercel.com/docs/deployment-protection), [response headers](https://vercel.com/docs/headers/response-headers), [Instant Rollback](https://vercel.com/docs/instant-rollback)

That a 404 carries the cache header is not in the documentation. It follows from the routes `vercel build` writes, and a public site on Vercel with such a rule answered that way.
