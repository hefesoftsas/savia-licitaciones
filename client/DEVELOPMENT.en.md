> [中文](./开发说明.md) | [English](./DEVELOPMENT.en.md) | [Español](./DEVELOPMENT.es.md)

# Web client development

See [AGENTS.en.md](../AGENTS.en.md) for repository rules, [MONOREPO.md](../MONOREPO.md) for commands, and [DEPENDENCY_POLICY.md](../DEPENDENCY_POLICY.md) for dependency installation.

## Local development

Run from the repository root with Node 22.13 or later and pnpm 11.24.0.

```sh
node scripts/install-dependencies.mjs
pnpm run dev:web
```

Open `http://127.0.0.1:8788`. The development server connects Vite on port 5174 to the local API on port 8789.

## Structure

| Location | Responsibility |
| --- | --- |
| `index.html` and `src/features/web/entry.tsx` | React entry point that mounts `WebApp` and loads `src/styles.css` |
| `src/features/web/` | Web application views, navigation, and API calls |
| `src/shared/` | UI, types, utilities, and prompts shared across features |
| `electron/services/`, `electron/shared/`, `electron/utils/`, and `electron/resources/` | CommonJS modules and resources used by the runner |
| [Web API](../web-api/README.md), [runner](../runner/README.md), and [connector](../connector/README.md) | HTTP and persistence, background jobs, and the local installer, respectively |

Keep view-specific code in its feature. Use the primitives in `src/shared/ui/primitives/`, the toast provider in `src/shared/ui/ToastProvider`, and `AppDialog` for confirmations. The interface defaults to Spanish and supports English. Long content scrolls within the page.

## State and jobs

- The web API persists state and documents in D1 and R2. The runner and connector manage their local workspaces. Limit `localStorage` to interface preferences.
- Long-running jobs execute in the runner. Fetch the latest job state from the API when a view reopens. Unmounting a view can cancel pending reads while the job continues.
- Technical proposal nodes have stable UUIDs. Calculate display numbers from tree order. Apply content invalidation in the persistence layer using the save reason defined in [AGENTS.en.md](../AGENTS.en.md).
- Pass `allowRawHtml={false}` to `MarkdownRenderer` for AI-generated content and other untrusted sources. The runner renders proposal Mermaid illustrations locally.
- Read and write files in CommonJS modules with explicit UTF-8 encoding and support Windows paths containing non-ASCII characters. See the [Open XML guide](../openxmlhelper/DEVELOPMENT.en.md) when changing Word helper protocols.

## Verification

```sh
pnpm --filter savia-licitaciones run build
pnpm run test:web-assets
```

The first command checks TypeScript and builds with Vite. The build writes assets to `web-api/dist/`. Run the client tests when its behavior changes. For web API or CommonJS changes, follow the corresponding checks in [AGENTS.en.md](../AGENTS.en.md).
