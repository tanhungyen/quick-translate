# Quick Translate checks

## Reproduce the Windows candidate build

Use the Node version in `.node-version` and the npm version in `package.json`. Run from a clean source copy with no local credentials. On Windows, the Tauri build uses the installed Rust MSVC toolchain. The commands below use the two project lockfiles.

```powershell
npm.cmd ci
npm.cmd run check
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
node scripts/chat-fixture.cjs
npm.cmd run desktop:build
```

Build the frontend before Rust tests because the Tauri macro embeds the files in `dist`. With a fully populated dependency cache, add `--offline --no-fund --no-audit` to `npm.cmd ci` and set `$env:CARGO_NET_OFFLINE = 'true'`. The default desktop output is `src-tauri/target/release/quick-translate.exe`. An explicit `CARGO_TARGET_DIR` relocates the target directory.

The local HTTP and HTTPS fixture requires OpenSSL. It creates a temporary certificate for the test process and runs only the ignored loopback test. The live Google metadata check remains opt-in. Do not run the entire ignored set for an offline release.

For the installer, run `npm.cmd run desktop:bundle`. See [Windows RC checks and rollback](WINDOWS_RC.md). Vitest uses up to four threads; the Node flag keeps jsdom storage independent of Node 26.

## History and privacy checks for 0.6.0

Use a separate WebView profile and synthetic data. Native repository tests use unique temporary directories and a separate Credential Manager test target.

1. Verify that a fresh profile creates no history database or history credential before opt-in. The legacy history flag must stay ineffective. Enable encrypted history and translate once in Text, Quick, Image and Screen. Open an old result or transfer a Quick result to main without creating another entry.
2. Exercise search, source and target language, input type, style, favorites and 20-entry pages. Export all filtered matches across pages only after readable-file confirmation. Cancel the native save dialog and check that no file appears.
3. Set and confirm a native history password. Lock, try to read or save, unlock with incorrect and correct passwords, then restart and confirm the store starts locked. Password text must never enter IPC or logs.
4. Test migration with 0, 1 and 30 exact synthetic items. Interrupt halfway through an SQLite transaction in a child process, reopen, compare the original byte-for-byte, migrate and verify every item. Repeat migration and verify no duplicates. Malformed or changed originals must survive. Delete the original only with separate confirmation.
5. Test all retention options with an injected clock, including boundary timestamps and favorites. Test individual, UTC date range and complete deletion. Encrypted migration backups must be removed when records are deleted.
6. Enable private mode before a request, during a pending result, then toggle it off. Verify zero new records from the private or revoked request, including after restart and across window changes. Test localStorage failure, vault failure, cancellation and late provider responses.

The release report distinguishes browser fixtures, native repository tests, Windows startup and manually exercised native dialogs.

## Performance checks retained from 0.5.6

1. In Text, Quick, Image and the main Screen workspace, open, close and reopen the time dialog after a successful translation. Check that the measured stages add up to the total. Verify the fallback when header timing is missing. Opening the dialog makes no request. Check small windows, both locales and scaled layouts.
2. With a simulated clock, exercise 20 Fast requests 90 seconds apart. Expect five metadata checks and 20 individual permits. Test expiry, changed keys, different routes, cancellation, failure and no renewal on a cache hit.
3. Run the local chat fixture. Expect 43 measured requests over 23 HTTPS connections, including fresh clients, a shared client and a new client after clearing the slot. Check the separate five HTTP and three HTTPS requests.
4. Compare the two packaged versions with the same synthetic English and Korean images, one warmup and 20 distinct measured reads per group. Record median and p95 from the screen action through local processing up to dispatch, excluding the simulated provider delay. Confirm the recognized text for every sample. Check separate workspaces, source changes, 60-second idle expiry, private mode, cancellation and failures.

## Provider recovery checks retained from 0.5.5

1. Use two isolated test profiles A and B. In Text, Quick, Image and the main Screen workspace make A time out or return HTTP 429. Check the countdown, decline B, then confirm it. Verify exactly one translation to B, unchanged default A, correct response origin, and zero automatic resends after expiry. Repeat with B failing and ensure the picker disables B and allows A.
2. Cancel A in flight, send to B, then finish A late. The new result must survive. Cancel during OCR or clipboard reading and verify zero translation requests. When retrying, check one clipboard read or one capture, unchanged recognized text and no image bytes. Changing the source language requires a fresh reading. Keep the original text collapsed by default.
3. Test the 12-second progress threshold and valid, missing, duplicate and malformed Retry-After values. Verify the actual local proxy returns 429 with an exposed header. Try custom replies containing a string, a text array, refusals, tools, mixed parts and a split synthetic credential. Check that diagnostics contain no payloads.
4. Verify the Quick window at 370 × 460 and 490 × 612, the main window at 960 × 680 and 1260 × 820, both languages, both themes and scaled layouts. Check a fresh portable ZIP extraction, matching executable hashes and the candidate version on two isolated launches. Record which checks used fixtures and which used the packaged Windows app.

## What the tests cover

- [Model settings](src/ModelSettings.test.tsx) and [catalog](src/domain/geminiModels.test.ts) cover independent routing, compatibility, validation receipts, stale responses, concurrent saves, storage errors, accessibility and source correction.
- [First-run guide](src/SetupGuide.test.tsx) covers bilingual setup, interrupted sessions, explicit offline entry, custom defaults, review and cancellation, storage failures, status-only checks, foreground changes, safe errors and stale replies. The preview tests verify exactly which style and term fields appear locally.

- [Orchestration](src/application/translationOrchestrator.test.ts) exercises routing, snapshots, isolated editors, separate image input, selection mismatches, abort and late replies.
- [Providers](src/provider.test.ts) exercises the offline simulator, proxy readiness, request limits, validated responses and Gemini Direct with an injected in-memory port. The tests replace browser network calls.
- [React](src/App.test.tsx) covers user actions, refresh, cancellation, browser guidance for direct translation, local image preview, preferences, glossary limits and legacy records.
- [Gemini UI](src/GeminiConnection.test.tsx) and [native bridge](src/infrastructure/geminiNative.test.ts) check explicit consent through actions, both UI languages, current status, cancellation, rejection of malformed replies and preservation of previous results. They use fake IPC and no live service.
- [Rust protocol](src-tauri/src/gemini/tests.rs) and [jobs](src-tauri/src/gemini/jobs.rs) validate actions, text limits, model identity, output structure, error codes and single-use preflight. A separate ignored test makes a single real metadata request with a deliberately invalid synthetic value. It never reads the vault or generates content.
- [Key settings](src/GeminiKeyPanel.test.tsx) cover native actions, pending and cancelled operations, fresh reads, safe errors, incompatible replies, browser fallback and language changes. The fake bridge uses masked suffixes only.
- [Storage](src/storage.test.ts) covers allowlisted preferences, cross-window events and deletion of legacy rows without creating a new archive.
- [Screen workflow](src/application/useScreen.test.tsx), [translation](src/application/translateRegion.test.ts) and [capture IPC](src/infrastructure/screen.test.ts) cover cancellation before OCR, conflicting shortcuts, changed settings, result transfer, text-only payloads and malformed captures. Rust tests cover rectangle selection, resizing and movement in physical pixels and the popup permission list.
- [Proxy readiness](server/health.test.mjs) starts temporary Fastify processes on loopback with controlled configuration. A 30-second startup deadline allows for the cold SDK import. The HTTP check still has a 3-second deadline. [SDK tests](server/translation.test.mjs) intercept network calls, inspect metadata and generation requests, and exercise invalid responses, cancellation and key filtering.
- [Desktop](src-tauri/src/main.rs) checks version agreement, the WebView profile, local resource policy and capabilities.
- [Credential lifecycle](src-tauri/src/credentials/tests.rs) uses a memory store to check IPC limits, cancelled or failed changes, stale state and read-back. [Windows tests](src-tauri/src/credentials/windows.rs) use a unique test-only credential, reopen it, replace it and verify deletion. Run these in a Windows session with Credential Manager available.

## Editor and Fast BYOK checks for 02.08

1. Upgrade an isolated alpha.6 profile to alpha.7. Verify the original model record, settings, terms and history remain byte-identical. Check that no new record is written on launch. Save a new model selection under the v2 key and round-trip through alpha.6. Verify both records remain intact.
2. On the delivery EXE use an isolated profile for an offline Mock translation and a restart. Keep BYOK tests in the separate Windows fixture. In the fixture open **Settings → Gemini BYOK → Choose models**, change a draft, press Esc and confirm the original is unchanged.
3. In the fixture check identical assignments with a single metadata GET. Select distinct models, reject the second or third, then cancel a pending request with the button and with Esc. Require no partial write and no generation. Hold the model write lock to simulate contention, release it and retry. Confirm focus returns to the trigger. Reopen in both languages and themes.
4. Confirm each text mode uses the expected model. On a repeat Fast request with a valid metadata cache, expect only POST. Check cache expiry, key revision changes and invalidation after failure. A transient preflight read failure can retry once. Check that a failed POST is sent only once. Neither setup nor validation should permit generation. Test a wrong model, mode, ID, key revision and repeated POST. Exercise warnings with an unknown code and a missing message. Ensure failed refresh keeps the last valid result.
5. Simulate an uncertain source with a warning and with a language code. Check that the source selector gains focus, the draft stays intact, and only an explicit translation resubmits. Change only the Image or inactive model and confirm the text result remains. Confirm no image upload or new history.
6. Exercise two directory pages with escaped tokens, duplicates, untrusted names and incompatible methods. Reject page loops, invalid metadata, an oversized response, an unlisted ID, a failed second page and a key replacement between pages. Test cancellation at the socket. Refresh again with an empty list, preserving all selections. Confirm auto-refresh requires opt-in and only runs when the dialog opens.
7. Cancel the sample confirmation before sending. For each text mode check exactly one metadata request and one fixed sample on confirmation, no user draft or glossary, no saved selection and no translation permit. Test refusal, quota, unsupported input, an incorrect greeting and cancellation. Exercise selection, saving and real routing against loopback after restarting with an empty native cache.

## Image translation checks for 0.5.4

Run with a new WebView profile and the isolated fixture. Check PNG, JPEG with EXIF orientation, WebP, corrupt bytes, an oversized file, a dimension bomb header, and two files with the same name. Paste from the navigation button with Ctrl+V, use Paste, drop a file and choose a file. Verify that adding an image only previews it. One click on **Translate now** should run local OCR and send only the extracted text and translation options. Check that image data, filename, path and metadata stay local. With a custom service, only the selected image is translated. Check the explicit batch count for the proxy. Cancel during OCR, verify no request, then check empty text, provider failure and retry with cached text. Verify that the original is collapsed and that there is no fee confirmation dialog.

## Windows screen translation checks for 04.01

1. Start the EXE with an isolated WebView profile and select Mock. In a separate app, display two synthetic lines at least 100 pixels apart. Press **Ctrl+Shift+Q**, drag around one line and press **Enter**. Confirm that only this line appears in the preview and OCR result. The translation must carry the Mock label.
2. Copy the translation and paste it into the test app. Open the floating result in the main window and confirm the same preview and text carry over. Repeat from the **Screen** page with **Main window** selected. Press Esc during a new selection and verify that the previous result remains. Verify Esc also closes the popup when it has focus.
3. Use a second test instance with the same key to check the Windows conflict message. In the first instance, assign a different shortcut and verify the previous key stops opening the overlay. Disable the shortcut and reopen the first instance to check that the choice persists. The Screen page button must remain usable with the shortcut off.
4. Repeat with one and two monitors at 100%, 125% and 150%, including a secondary display left of the primary display. Check crossing the seam, negative coordinates, a rectangle that touches the display edge, resizing, moving and a display change during selection. Record the combinations actually tested. Use synthetic content on each active screen during testing.
5. To verify HTTP payloads, use a controlled test provider. Expect zero requests before Enter or after Esc. After Enter and successful OCR, inspect the text request and check that it contains the extracted text and translation options. It must contain no image, filenames, screen coordinates or pixels outside the rectangle. Timeouts must remain visible and retry must require an explicit action.

## First-run checks for 02.05

1. Start with a new WebView profile. Expect the Vietnamese guide, no editor text and no preference writes. Change to English with the arrow keys, select a provider, close before finishing and reopen. Verify that setup starts again. With networking disabled choose **Try Mock now**, translate **hello** to Vietnamese and confirm the simulated label and empty history. Reopen into the editor.
2. In the isolated Windows fixture, select BYOK. Cancel the blank dialog, then save synthetic input and verify the masked status. Require zero network activity until **Test connection**. Check one metadata GET, no POST, cancellation, rejected credentials, explicit retry and no implicit switch to Mock. Verify that saving a key survives dismissal. Confirm removal in Settings and absence at the end. Check that a native provider timeout on Image preserves extracted OCR and offers an explicit retry through the selected Fast model, without re-running OCR or automatically repeating a translation POST.
3. Test Managed Proxy against a controlled local service. Selection sends nothing. Each explicit check makes one GET to **/health** with no translation body or personal key. Cover missing configuration, authorization required, invalid response, connection loss, success and abort. Confirm stale results disappear when leaving the step.
4. Select a target, a built-in or custom style and inspect the data before finishing. Check that notes, credentials and editor drafts stay out of the preview. Verify the 100-pair list and long instructions are keyboard-scrollable. Check both languages and themes at 960 × 680 and 1260 × 820. Go back and change providers without losing the target or style.
5. In the same isolated profile, upgrade from alpha.4. Expect no automatic guide, no change to valid preferences or old history. Open **Settings → Setup guide**, edit and close with Esc. Check focus, draft, previous result and unsaved preferences. Test a competing change in another window. On storage refusal, verify a visible warning and usable session.

## Windows smoke checklist

Use an isolated test profile with synthetic data. Preserve the original 0.1.0 artifacts and the 0.1.1, alpha.2, alpha.3, alpha.4, alpha.5 and alpha.6 builds. A new WebView2 profile does not isolate Windows Credential Manager. For write tests, use a separate test account or a separate source copy with a unique test target and an HTTPS loopback endpoint that trusts only a temporary test CA. Never install that CA system-wide or ship the fixture build. Verify that the test entry is absent before starting. Never replace a personal credential.

1. Start in Mock mode offline. Check that the editor is empty, the result is labeled simulated, and a new translation creates no history item.
2. Switch to Gemini BYOK. Without a key or outside Windows, direct translation must be disabled with localized guidance. Preview a local image. Neither operation should send a request.
3. Use a controlled proxy fixture. Check that a failed health probe sends no source content. Verify one GET followed by one POST for a valid request. Check the target language, style, mode and glossary payload.
4. Refresh a successful translation. Cancel during the check and during the POST. Confirm that the last result stays available, a late response cannot replace it and editing the source clears it.
5. Use two same-origin pages with the same storage partition. Verify settings synchronize, input and results remain local, and switching the provider invalidates pending work. Test both locales at 960 × 680 and 1260 × 820.
6. Reopen a synthetic 0.1.0 history row. No request should be made until the user asks for translation. Check that the archive is unchanged except after explicit deletion.

## BYOK checks on Windows

1. Select Gemini BYOK in Settings. Expect a local check only. In a browser preview, expect Windows guidance and no credential controls. On the release EXE use only status checks and closing an empty dialog, with no writes.
2. In the isolated write fixture, confirm the password field starts empty. Reject an empty, short, oversized, non-ASCII or space-containing value. Cancel and verify absence. Try a second instance during entry and check the busy state.
3. Save synthetic data, check the four-character suffix and restart. The key must remain present. Typing text enables Translate in the desktop app but causes no request. Switch languages, cancel replacement, then replace and restart. Verify the new suffix.
4. Open deletion, check that Cancel is the default, cancel and refresh. Confirm deletion separately, restart and verify absence. Check that no test credential remains.
5. Check for unexpected external requests, JavaScript errors, CSP warnings and new history or credential data in browser storage. Check the compact layout and both themes. Use only empty dialogs or synthetic masked states in screenshots.

## Direct connection checks for 02.04

1. Use the isolated HTTPS fixture. Check zero traffic on launch, key management, provider selection, focus and editing. Verify the access header against the synthetic value without printing it. Reject any unexpected host, redirect or path. Test a mismatched CA.
2. **Test connection** makes one model metadata GET without a body. Require a matching name and generation method. Reject an invalid key, denied permission, quota, rate limit, missing model, service outage, reset, invalid content type, wrong model and oversized content. Cancel and time out separately.
3. **Translate now** checks metadata again. Require exactly one subsequent POST after a successful check and none after a rejection. Verify the two thinking levels, structured output schema, separate instructions, request logging preference, omitted notes and settings. Test blocked, truncated, oversized, malformed, wrong-language-code and key-echo replies. Verify cancellation and both deadlines at the socket.
4. Use a second instance to replace the fixture key while waiting for a POST and remove it while waiting for a GET. Neither response may be accepted. Retain the previous translation. Reopen after deletion and verify the test entry is absent.
5. For an optional real negative check, run only the command below. It requires direct network access. Normal test runs skip it.

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --locked gemini::tests::google_rejects_synthetic_metadata_check -- --ignored --exact --nocapture
```

For positive verification, the owner can use the [Windows guide](GEMINI_SETUP.md) with a valid authorized key and a non-sensitive sentence. Use a clean style and glossary. Record only sanitized outcomes, version, mode and timing. Report live access, translation quality and simulated outcomes separately. Never infer live translation quality from a model lookup or fixture response.

## v0.7.0

Thêm kiểm thử documents, terminology, libraryTransfer, DocumentJob, DocumentView và TerminologyPanel. Bộ mẫu phải bao gồm 100% mốc thời gian và định danh SRT/VTT, HTML tags, Markdown fence nhiều độ dài, code chưa đóng, tiếng Việt, BOM/CRLF, file lỗi, giới hạn, xung đột thuật ngữ và roundtrip CSV/JSON. Kiểm thử điều phối phải xác minh hủy và phản hồi muộn, không gửi lại đoạn xong, retry riêng đoạn lỗi, dừng ở lỗi hạn mức và giới hạn kiểm tra nghĩa. Browser fixture sử dụng dữ liệu mẫu và IPC mô phỏng, native test kiểm tra schema và quyền, không thay cho thao tác bấm Save As trên Windows.
