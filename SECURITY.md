# Reporting a security issue

Please keep sensitive details out of public issues and pull requests. Use [GitHub's private reporting form](https://github.com/johnymontana/yellowstone-golf/security/advisories/new) if it is available. Otherwise, contact the [maintainer](https://github.com/johnymontana) privately using a contact method on their profile. If none is listed, open an issue that asks for a private channel, without describing the weakness.

Include the commit, the browser or Node.js version, whether you used the public site, the development server or a build of your own, and the shortest way to reproduce the problem. Remove credentials, personal information and unrelated logs.

What to know before you look:

- The game is static files. It has no server, no account and no key. Rounds and settings stay in the browser, and nothing of them is sent anywhere. A build made by Vercel loads Vercel's counting script from its own host (`src/visits.ts`), which reports the visit and nothing of the game; no other build has it.
- It reads two things that somebody else may have written: a copy of a record that the player loads in Settings, and what is stored for the site in the browser. Both are checked before use (`src/game/savefile.ts`, `src/game/saves.ts`, `src/graph/load.ts`). A copy that gets past those checks is worth a report.
- Statements in Cypher take values as parameters only. A place where text from a copy reaches a statement is worth a report too.
- The build scripts and the tools under `tools/` download survey data, textures and recordings from the addresses in their source, and are run by hand.

For ordinary faults in play, graphics or sound, see [Contributing](CONTRIBUTING.md).
