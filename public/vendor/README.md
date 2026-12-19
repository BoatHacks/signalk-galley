# Vendored frontend dependencies

Pinned ESM builds, served as files and imported by relative path (no import
maps: Chromium 69). Bare import specifiers inside the files were rewritten to
relative paths; nothing else was changed.

| Directory | Package | Version | File(s) from the npm tarball | Licence |
|---|---|---|---|---|
| `preact/` | preact | 10.29.8 | `dist/preact.module.js`, `hooks/dist/hooks.module.js` | MIT |
| `htm/` | htm | 3.1.1 | `dist/htm.module.js` | Apache-2.0 |
| `signals/` | @preact/signals | 2.12.0 | `dist/signals.module.js` | MIT |
| `signals/` | @preact/signals-core | 1.15.0 | `dist/signals-core.module.js` | MIT |
| `bootstrap-icons/` | bootstrap-icons | 1.13.2 | `font/bootstrap-icons.min.css`, `font/fonts/bootstrap-icons.woff2`, `.woff` | MIT |

Each directory holds the package's `LICENSE` file. `signals/LICENSE` is the
one shipped with @preact/signals-core; @preact/signals carries the same MIT
text from the same authors.

`signals.module.js` calls `queueMicrotask`, which Chromium 69 lacks;
`public/js/polyfills.js` adds it.
