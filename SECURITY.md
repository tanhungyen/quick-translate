# Security

**v0.6.0** · [Custom connections and data flow](CHAT_SETUP.md). Text, style and glossary are sent only to the selected Chat Completions endpoint on explicit translation. Each optional key is stored in Windows Credential Manager, scoped to the connection and base URL. HTTP is limited to keyless loopback for custom services.

## One-time selection and response validation

Each alternative requires confirmation before a new request. The native layer checks the saved profile ID and revision. Quick rechecks the profile before sending and has no Gemini credential-management permission. The screen popup delegates actions to the main window. Retry uses in-memory text, and a changed permanent destination invalidates the retained screen capture. Cancellation discards late responses and cannot recall a request already sent.

The custom transport retains one client for a matching profile ID, configuration revision, credential revision and base URL. The pool allows up to two idle connections per host with a 60-second idle timeout. Authorization is set per request. Changing the profile or credential invalidates reuse. The client disables redirects, system proxies and automatic retries.

The custom adapter accepts a string or ordered text parts, checks the combined result for credential disclosure, and rejects refusals, truncated output, tool calls, mixed media, blank text, null characters and oversized results. A single numeric Retry-After of 1 to 86,400 seconds can be displayed on HTTP 429 or 503. The timer never initiates a retry. Proxy rate limiting preserves HTTP 429 and exposes Retry-After to the client.

## Threat model

The app assumes the desktop machine may contain sensitive text and images. The main threats are accidental secret exposure, untrusted translation content trying to change the provider instruction, oversized uploads, path/file abuse and logs retaining user content.

## Secrets

The managed proxy keeps its Gemini key in the server process environment. Personal BYOK keys stay in Windows Credential Manager. Never put either in `VITE_*`, SQLite, browser storage, source control, screenshots or the frontend bundle. Keep managed proxy tokens scoped, revocable and in the OS keychain.

## Windows key handling in 0.3.0-alpha.1

The setup guide reuses the same Windows dialogs and IPC permissions as Settings. A confirmed save or replacement takes effect immediately. Closing setup discards preference edits only. Removal requires a separate visit to Settings and confirmation in Windows. A new WebView profile can still see an existing credential under the same Windows account.

Setup never submits editor text for testing. The direct test uses the native metadata action and the proxy test uses an abortable health check with no body, cookies or personal key. Choosing a provider, inspecting the style and glossary, completing setup or selecting Mock triggers no online test. The guide never stores a credential, mask, test result or draft. Treat custom instructions and glossary pairs as potentially sensitive when sharing the screen.

- The local main WebView can request a status check or native save, replace and delete dialogs through the application command `gemini_key`. The [permission](src-tauri/permissions/gemini-key.toml) applies to the main window. The CSP allows the two application IPC routes for credential management and Gemini requests. There is no direct web origin for Gemini.
- Rust validates the complete request against two fields and fixed values. Callers cannot choose a vault target, pass a key, change the dialog wording or confirm deletion over IPC. Rust returns only local status, the masked suffix, an outcome or an allowlisted error. The UI rejects extra fields, unexpected outcomes and malformed masks.
- The native password field starts empty, including for replacements. Input is bounded to 16–256 ASCII letters, digits, periods, underscores or hyphens. Format checks do not authenticate the key. The dialog clears its edit and undo buffer on exit. Rust uses `zeroize` for its sensitive buffers and clears the returned credential blob before `CredFree`. This cannot guarantee erasure of all copies held by the OS, clipboard tools or crash dumps.
- Rust targets only `com.quicktranslate.desktop/Gemini/ApiKey` as a generic, local-machine persistent credential for the current Windows account. It never lists credentials. A single write replaces the old key without first deleting it. Read-back compares all bytes. Deletion requires a separate native confirmation, initially focused on Cancel, followed by a check for absence.
- A session-local mutex coordinates this app's instances. Rust checks the Windows last-written timestamp again before a change. A different program writing concurrently is outside this lock. Windows Credential Manager is an account-level protection. Other software with the same user privileges may access the entry. Protect the Windows account and revoke any exposed key at the provider.

## Direct Gemini transport

- The [Gemini permission](src-tauri/permissions/gemini-request.toml) applies only to the local main window. Rust checks the label, action, exact fields, size, nesting, language, mode, style and glossary. The list action takes only an action and request ID. A sample takes a route as well. The native component creates the entire sample payload. The UI asks for confirmation before a sample. A sample never creates a general translation permit.
- [Model discovery](src-tauri/src/gemini/discovery.rs) accepts only constrained Gemini IDs with generation support. A dynamic ID must be in the complete native directory for the current credential revision before individual metadata requests can run. This also applies to reloaded preferences. The three packaged IDs retain direct metadata checks. Additional image choices require documented image support. Validation accepts exactly three compatible assignments and stops at the first failure. No IPC fields for a URL, page token, file, image, TLS option, header or key are accepted.
- Rust reads the fixed vault entry before each request and checks its Windows last-written timestamp before accepting a successful response. A successful translation preflight permits one POST with the same ID, model, mode and credential revision for 15 seconds. Neither an individual settings test nor a three-model check grants this permit. This prevents accidental reuse across attempts. Fast preflight may reuse positive metadata in process memory for five minutes from the original successful check, bound to the model, mode and credential revision. A hit does not extend this deadline. Failed generation or cancellation drops it. Metadata preflight can retry one GET after 750 ms on a connection error, service error or rate-limit response. Generation requires a fresh permit for each attempt. The UI process remains trusted to initiate requests. An IPC ID does not establish human consent.
- [The HTTP client](src-tauri/src/gemini/transport.rs) uses HTTPS, Rustls and WebPKI roots. It targets only the model directory, metadata and generation paths on `generativelanguage.googleapis.com`. It sets a sensitive `x-goog-api-key` header. Redirects and system proxies are disabled. The application controls metadata retries explicitly. A metadata check has a separate 15-second budget. On a connection, service or rate-limit failure or local check timeout, preflight can retry that metadata GET once after 750 ms. A failed generation POST is never automatically repeated. HTTP 408 or 504 is identified separately so the UI can offer a user-initiated retry with its saved Fast model. The release has no switch for changing the endpoint or certificate roots.
- Time limits are 10 seconds to connect, 15 seconds for a directory or model check and 120 seconds for text generation. Direct image generation has a separate 60-second limit. JSON response limits are 512 KiB per directory page, 64 KiB for model information or error details and 1 MiB for translation. Rust validates model identity and capabilities, completion status and structured output before returning data. The UI validates the request ID, target language and output fields again. The directory has at most ten pages of 100 entries and 256 distinct candidate IDs. The native client rejects repeated tokens and incomplete operations. It retains only IDs, retrieval time and the credential revision for reuse within 15 minutes.
- Rust rejects the complete current key in the outgoing JSON body or in returned translation or warning strings. This is a limited guard against accidental copying. It cannot detect transformed or unrelated secrets. The transport library, operating system or crash reports may hold transient copies. Keep keys out of text, styles and glossary entries.

## Model and response validation

The three BYOK IDs are an independent local preference. Treat stored values as untrusted. Reject unsupported selections without silently substituting another model. Only commit matching verified choices, compare against the previous state and apply the write as a single record. Web Locks serialize cooperating writers when available. In contexts without that API a simultaneous change between the read and write remains possible.

The proxy enforces its own model configuration. Text requests reject model overrides and unrelated fields. The [shared contract](server/src/translation.json) puts instructions in a system message, with editor text, style and glossary in a separate JSON value. Both paths require a single complete candidate and validate target, translation and warning codes. Thought parts are omitted. A warning is rendered as plain text. A structured response does not guarantee translation accuracy or instruction adherence.

## Image boundary

Image and Screen keep separate OCR sessions. They release the worker on source or privacy changes, read errors, cancellation or 60 seconds of inactivity. Private reads release the worker on completion. Timing data for a result consists of durations and reuse indicators. Only matching request diagnostics can contribute network phases.

The worker accepts PNG, JPEG and static WebP within byte and pixel caps. It applies EXIF orientation and makes a new JPEG for preview. Image and Screen use bundled OCR and the text translation interface, including retries. Filenames, paths and image bytes stay local in these workflows. The separate native image operation and image proxy endpoint still enforce JPEG bounds and payload limits.

## Content and logs

The proxy redacts authorization, source content and image data. It has no switch to enable content logging. Use only request IDs, safe outcome codes and timing for diagnostics. Direct mode drops provider messages and passes fixed error codes to the UI. It sets `store: false` on generation requests. This request setting does not establish a guarantee about retention by Google. Avoid logging prompts, HTTP headers or bodies, credentials, input and results.

## Current boundary

The browser stores allowlisted settings, styles and glossary entries in localStorage. Legacy history remains readable and deletable. New plaintext history writes are blocked. The local credential command never sends data to Google. BYOK sends requests only on list refresh, connection test, model check, confirmed sample or translation. Refresh can also run on dialog open when enabled by the user. Automated positive tests use a separate build with an isolated vault target and a loopback HTTPS service. A live negative test is opt-in and uses an intentionally invalid synthetic value.

## Encrypted history

History is disabled until explicit opt-in. The native implementation uses rusqlite with bundled SQLite and RustCrypto XChaCha20-Poly1305. The full record is authenticated using its ID as additional data and an independent random 24-byte nonce per write. A separate random 32-byte key is stored in Windows Credential Manager at `com.quicktranslate.desktop/History/MasterKey/v1`. Key buffers use zeroize. Vault failure stops storage operations and exposes only a fixed error code.

`history_request` validates exact fields, bounded payloads, input values and window labels. Main can manage the store. Quick can only obtain and consume a one-use recording permit. Screen-result has no history permission. Reads and exports require an unlocked store. A restart drops every permit and locks a password-protected history.

The optional password is an application access lock. Its native dialog never returns the secret over IPC. Argon2id derives a verification key. An authenticated verifier is encrypted under the vault key in SQLite. This does not establish a separate security boundary against someone controlling the signed-in Windows account, its process memory or Credential Manager. The app does not claim full-disk encryption. SQLite IDs, timestamps and non-content preferences remain metadata.

Migration keeps an encrypted source backup, verifies every record and commits atomically. It never removes localStorage automatically. Deletion and retention clear migration backups as well as selected records. Export paths come only from the OS Save As dialog. Exported JSON is intentionally readable, outside application retention, and can contain all matches across pages.

## Reporting

Do not publish a suspected vulnerability or secret. Remove the secret, rotate it, preserve minimal reproduction details, and report privately to the project owner.

## Xuất tệp và thư viện v0.7.0

Quyền file_request chỉ ở cửa sổ main, không cấp cho quick, screen-result hoặc remote. Không có API đọc hoặc ghi đường dẫn tùy ý từ frontend. Chọn đích qua Save As, xác nhận ghi đè bằng Windows và kiểm tra phần mở rộng. Nội dung tối đa 16 MB. Tệp nhập tối đa 4 MB, chỉ UTF-8, không đọc nội dung nhị phân. JSON nhập có schema và giới hạn danh sách. Không dùng eval hoặc render HTML từ tệp. CSV xuất escape các ô có thể bị bảng tính diễn giải thành công thức.

Dấu giữ chỗ và đối chiếu nội dung giúp phát hiện thay đổi cấu trúc, không chứng minh nghĩa bản dịch đúng. Kiểm tra nghĩa bằng mô hình là tùy chọn, có thể sai và có thể tính phí.
