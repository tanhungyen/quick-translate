# Quick Translate — Implementation Plan

> [Kế hoạch phát triển tiếp từ bản 0.1.0](DEVELOPMENT_ROADMAP.md) ghi lại các phần còn thiếu, thứ tự bàn giao và tiêu chí nghiệm thu. Phần bên dưới là kế hoạch ban đầu.

## Architecture

Quick Translate is a small workspace monorepo:

- `src/`: React + TypeScript presentation layer, state orchestration, i18n and provider adapters.
- `server/`: Fastify proxy with Zod request validation, rate limiting, redacted structured logs and Google Gen AI SDK integration.
- `src-tauri/`: Tauri 2 desktop shell. OS-specific capture, tray and keychain adapters remain isolated behind the desktop boundary.
- `docs/`: security, privacy, architecture and Gemini configuration notes.

The frontend is provider-agnostic. `MockTranslationProvider` is always available for local development; `ProxyTranslationProvider` is the production seam. Gemini secrets are server-side configuration or an OS-vault integration point, never frontend settings or localStorage.

## Milestones

1. Foundation: Vite, strict TypeScript, Tauri shell, tokens, responsive layout, i18n, theme and tests.
2. Translation core: request/result domain types, mock provider, language selection, Fast/Quality modes and result actions.
3. Gemini integration: Fastify proxy, server-side SDK, validation, rate limits, timeout/error boundary and auth seam.
4. Styles and glossary: twelve built-ins, custom CRUD, duplicate/delete, local persistence and glossary terms.
5. Image translation: validation, drag/drop, file preview and multimodal proxy endpoint.
6. Screen translation: desktop screen-capture permission UX and global shortcut surface.
7. Privacy/history: local history controls, Private Mode, clear/delete actions and no-content logging policy.
8. Hardening: CSP, prompt-injection resistant provider prompt, request limits and sanitized errors.
9. Packaging: Tauri metadata is present; installer signing and icons are release work.

## Feature inventory

Text translation, auto-detect source, target language, 12 styles, custom style builder, glossary, Fast/Quality mode, mock mode, history, Private Mode, copy, image upload preview, screen-capture permission guidance, Vietnamese/English UI, light/dark theme and proxy API are implemented in this slice.

## Technical risks

- Native capture, global shortcuts, tray behavior and keychain APIs need OS-specific verification in a signed Tauri build.
- Gemini model names and quotas change; all model choices are environment-configurable and should be checked at release time.
- The browser fallback intentionally uses Mock Mode. Desktop BYOK should call a native keychain-backed command before enabling direct Gemini requests.
- SQLite and encrypted history need a native storage adapter before shipping a production installer.

## Security strategy

- No API key or bearer token is bundled in the frontend.
- Proxy accepts bounded, schema-validated requests, applies rate limits and emits only request metadata.
- User content is isolated between explicit `CONTENT START/END` markers and treated as untrusted data.
- CSP limits script and connection origins; upload MIME and size are validated client and server side.
- Local history is opt-in and Private Mode suppresses writes. The current browser MVP uses localStorage; production desktop should replace it with encrypted SQLite + OS keychain.

## Testing strategy

Vitest + Testing Library cover the visible translation, image navigation and locale switch. The proxy is build/typechecked separately. Before release, add native integration tests for keychain, encrypted storage, tray, screen capture and global shortcut, then Playwright/Tauri E2E for onboarding and failure states.
