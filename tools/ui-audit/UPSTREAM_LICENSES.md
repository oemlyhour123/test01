# Vendored Offline UI Audit Tools — Upstream Licenses

These files are vendored byte-for-byte from commit-pinned local checkouts of two MIT-licensed
open-source projects. They are used exclusively as offline audit helpers by
`scripts/audit-ui.js`; none of them runs automatically and none of them contacts the network.

## Vendored files

| Local path | Upstream project | Upstream version | Upstream path | Bytes | SHA-256 |
| --- | --- | --- | --- | ---: | --- |
| `tools/ui-audit/detect.js` | [erkamyaman/unslop-anything](https://github.com/erkamyaman/unslop-anything) | `v4.0.0` | `skills/unslop-anything/scripts/detect.js` | 560,237 | `25b2b71583ccaf470699c92b08645a845ab5bbeff0f7059f5c0476f35e3633e7` |
| `tools/ui-audit/dom-probe.js` | [erkamyaman/unslop-anything](https://github.com/erkamyaman/unslop-anything) | `v4.0.0` | `skills/unslop-anything/scripts/dom-probe.js` | 10,771 | `05bab35e396ef1ab51b7eaa0b784175ba91d23e54246641386e9c6881418c31b` |
| `tools/ui-audit/validate-tokens.cjs` | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | `v2.15.0` | `.claude/skills/design-system/scripts/validate-tokens.cjs` | 5,942 | `65f03a29290b9029d8cc27537701f226de7bcffc303b3bc361648fadfa09b77d` |

The two `unslop-anything` scripts come from the same pinned checkout (`v4.0.0`). Copies were made
in binary mode so line endings and bytes are unchanged; `scripts/audit-ui.js` re-verifies all three
SHA-256 checksums on every run.

## Security policy

- **100% offline.** The audit scripts make zero network calls and perform zero telemetry.
- **Zero runtime dependencies.** `detect.js`, `dom-probe.js`, and `validate-tokens.cjs` execute
  under Node.js built-ins only (no `npm install`, no external packages).
- **Zero auto-running hooks.** Nothing is registered in editor/agent hook configs (no Claude Code
  hooks, no Cursor rules, no pre-commit hooks). The tools only run when explicitly invoked through
  `node`, `npm run audit:ui`, or `npm run audit:ui:live`.
- **Scoped by config.** `.unslop-anything/config.json` sets `ignorePaths` so even a standalone
  `node tools/ui-audit/detect.js . --platform web` run never scans vendored tools, Node scripts,
  SQL, or tests.

### Optional offline `impeccable` note

If an `impeccable` CLI is already installed locally, it can be pointed at the repository's root
`DESIGN.md` offline with:

```sh
IMPECCABLE_OFFLINE=1 IMPECCABLE_NO_UPDATE_CHECK=1 impeccable <subcommand>
```

Never run `impeccable login`, and never install its editor/agent auto-hooks. Phase D does not
require the `impeccable` CLI at all; `npm run audit:ui` is self-contained.

## License — unslop-anything (detect.js, dom-probe.js)

MIT License

Copyright (c) 2026 Erkam Yaman (https://github.com/erkamyaman)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## License — ui-ux-pro-max-skill (validate-tokens.cjs)

MIT License

Copyright (c) 2024 Next Level Builder

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
