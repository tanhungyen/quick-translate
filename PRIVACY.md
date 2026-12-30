# Privacy in Quick Translate 0.6.0

See [Custom connections and data flow](CHAT_SETUP.md). Each optional key is stored in Windows Credential Manager, scoped to the connection and base URL. HTTP is limited to keyless loopback for custom services.

## Timing and reuse

Selecting a translation time displays in-memory durations for that result. Opening the dialog sends nothing. The timing breakdown contains no translated text, images, keys or destinations. The app does not write these measurements to translation history.

Image and Screen use separate local OCR workers. Each new image is read again. In normal mode, the worker can stay in memory for up to 60 seconds of inactivity after a successful read. Switching source language or privacy mode closes it. A failed or cancelled read releases its worker. Private mode closes the worker after each read. Recognized text may remain available with the active result for copying or retrying.

Fast Gemini BYOK can reuse a successful model check for five minutes. A custom service can reuse a network connection for the same profile, configuration, credential revision and destination. Credentials are checked separately for every request. Neither optimization stores a translation for future requests.

## Trying a different service

After a failed or cancelled translation, **Try another service** lets you review the destination before sharing text, translation options, style and glossary pairs with that service once. Closing the picker or declining the confirmation sends nothing to the alternative. Your default stays unchanged. The first service may already have received the earlier request. The countdown is informational and never sends a request.

Quick uses the current draft without another clipboard read. Image and Screen can reuse recognized text for the same source language. Their images, previews and filenames stay on the device. Open a floating Screen result in the main window to use the picker. The main window can check the local Gemini credential status when listing alternatives. Quick cannot request credential management.

## First use and upgrades

The guide appears on a new local profile. Existing settings, styles, glossary or history open the editor directly. Reopen the guide under **Settings → Setup guide**. The guide keeps edits in memory until you select **Finish setup** or **Try Mock now**. The app stores your interface language, provider, target and style with your existing preferences. If storage is unavailable, your choices apply to the current session only. Key changes confirmed in Windows take effect immediately and survive closing setup.

Selecting a provider never tests its network connection automatically. In setup, testing Managed Proxy sends a GET to its health endpoint without text or a personal key. Testing Gemini uses the metadata request described below. You can inspect the style name, instructions, formatting preference and all glossary pairs locally before translating. The preview excludes editor drafts, glossary notes, credentials and past translations. Switching providers or leaving the connection step cancels an outstanding check.

## Model choices and language detection

**Choose models** opens a draft. **Refresh model list** asks Google for model metadata with your key over HTTPS. **Refresh when this dialog opens** is optional and off by default. This switch is stored immediately in `qt.refreshGeminiModels`. The app does not request the directory on startup. Rust retains a filtered list in the process for up to 15 minutes of reuse with the same credential revision. The app may request the directory again when you check or use a new model after restart, expiry or a key change. The downloaded list and page tokens are never saved in browser storage.

**Check models** or **Check and save** requests information for each distinct selection, up to three. These checks send no draft, image, style or glossary. **Try sample → Send sample** requests one translation of “Hello!” from English into Vietnamese using a fixed style and empty glossary. This can incur charges. The native component inspects the answer and returns only a success receipt or a fixed error. The sample is separate from your editor and history. Cancelling cannot recall an existing request.

The three model IDs are saved together as `qt.geminiModels.v2`. When absent, the app reads the earlier `qt.geminiModels` value. Returning to alpha.6 uses the earlier record. The managed proxy never receives these selections. Public pricing labels are a dated reference. No billing account or quota is queried.

When detection is uncertain, the app shows a warning and keeps your draft. Selecting a source language changes the local preference. Only a new **Translate now** request sends it with the text.

## Translation and local data

- Mock mode operates locally. Each result is labeled as a simulation.
- Managed Proxy checks service readiness when you request a translation. If the check passes, the app sends your text, language choices, translation mode, style instructions and glossary pairs to the configured proxy. The proxy may pass them to Gemini. Glossary notes and unrelated settings stay local. Canceling a request cannot recall data already sent.
- Gemini BYOK uses a Windows password dialog. Only the native component handles the full key. When you select BYOK in setup, open BYOK settings or the BYOK editor, or return focus to the window, the app can read its own entry in Windows Credential Manager. The interface receives local status and a mask showing the last four characters. Neither the key nor its mask is saved in browser preferences or history. **Check locally** sends nothing to Google.
- **Test connection** sends the key to Google in an HTTPS header to request model information. It sends no draft, style or glossary. A positive response confirms that the model is listed for this request. Translation access, quality and remaining quota still need separate verification.
- **Translate now** validates the current credential before sending the current text, source and target languages, style name, instructions, formatting preference and all glossary pairs to Google for generation. Mode selects the model and thinking level. Local IDs, notes, settings and history are omitted. A failed preflight withholds the text. Translation may incur charges. Direct mode sets `store: false` on generation requests. Check the Google terms and project settings that apply to your account before sending sensitive material.
- Cancel stops local waiting and discards late results. Google may have received data or started processing before cancellation or a timeout. Manual retries may incur additional charges. Generation retries require a new user action. A temporary metadata failure can trigger one additional GET. The Image-page model retry reuses local OCR text and remains an explicit user action.
- The key belongs to the current Windows account on this PC. It survives closing the app, changing providers, clearing history and switching back to an earlier build. Select **Settings → Gemini BYOK → Delete key** and confirm in Windows to remove it locally. Deleting the local copy does not revoke the key at Google. If you paste a key, Windows or a separate clipboard manager may retain the clipboard contents.
- The Image page reads pixels on this device using bundled OCR models. After you select **Translate**, only the extracted text and the standard language, style and glossary fields go to the selected translation provider. Select **Read** to extract text locally when a translation provider is unavailable. The image, filename, path, original metadata and OCR models stay local. The queue, extracted text and results stay in memory and clear when you leave the Image page.
- The Screen page and its shortcut open an interactive selector. Capture happens only when you confirm a valid rectangle with **Enter**. Pressing **Esc** before confirmation sends nothing and preserves any earlier result. Windows reads only the confirmed rectangle. The app keeps the crop and preview in memory for OCR and display and does not add them to files or history. After confirmation, only recognized text and the usual translation options go to the selected provider. Mock keeps the entire flow on the device. Closing the floating result or clearing the result in the main window discards the retained crop. Copying deliberately writes text to your Windows clipboard.
- The app keeps preferences, styles and glossary entries in localStorage. Windows using the same storage partition can observe changes to these preferences. The app keeps up to five recent language codes in regular mode. Private mode hides that list and skips writing to it. Explicit favorites are local preferences. Draft text and new results remain in the editor's memory.
- New encrypted history is off by default. Enable it explicitly under History. The old `qt.settings.historyEnabled` field cannot opt an upgrade into saving. History stores original or OCR text, translation, languages, input type, style name, timestamp, favorite state, warnings and total translation time. Source images, filenames, style instructions, glossary contents, API keys and network timing breakdowns are excluded.
- SQLite `history-v1.sqlite3` is held in the Windows local application data directory for `com.quicktranslate.desktop`. Content is encrypted per record. IDs, timestamps, database size and non-content preferences remain visible as metadata. A distinct random master key is held in Windows Credential Manager. A failed key lookup stops saving without a plaintext fallback.
- Retention defaults to indefinite. Choose 1, 7, 30 or 90 days to delete expired entries, including favorites, when the store is next used in regular mode. Deletion removes matching records and encrypted migration backups. External exports, Windows backups, clipboard history and storage-device snapshots remain outside application control.
- Private mode stops new history records and invalidates permits already issued to pending translations. A durable non-content revision prevents saving those results after private mode is turned off or another window resumes. A restarted process cannot reuse an earlier permit. Explicit user exports of existing history remain possible and produce readable JSON in the selected location.
- A local history password is optional. The native Windows dialog receives it, Argon2id verifies it, and it is never returned to JavaScript. Locking stops reading and new history writes. A password-protected history starts locked after restart. This is an application access lock. The signed-in Windows account retains access to its Credential Manager key.
- The legacy `qt.history` archive remains untouched until an explicit action. Migration stores an encrypted source backup and entries in one SQLite transaction, reads back each item and checks the fingerprint and count. Invalid data or interruption preserves the source. Repeating a completed migration does not duplicate entries. A separate confirmation is required to delete the old archive.
- Exports require confirmation that JSON is readable and a native Save As selection. Export uses the active filters across all pages. Exported files are outside application retention and must be managed separately.
- The app contains no telemetry. Private mode does not block a translation you explicitly request. Avoid placing secrets in styles or glossary terms.

## Tài liệu và thuật ngữ từ v0.7.0

Tài liệu nhập và bản dịch từng đoạn chỉ ở trong bộ nhớ phiên, không tự lưu vào kho lịch sử. Mỗi yêu cầu gửi đoạn hiện tại, ngữ cảnh đã nhập và tối đa 100 ký tự ở đoạn trước/sau. Tên tệp, đường dẫn và ghi chú thuật ngữ không nằm trong payload. Khối mã Markdown được giữ cục bộ. Các dấu giữ chỗ thay thế mã, số, URL và biến mẫu trong đoạn gửi, nhưng phần ngữ cảnh lân cận có thể chứa các dữ liệu này.

Kiểm tra nghĩa là lượt gửi thêm chứa bản gốc và bản dịch, có xác nhận riêng, tối đa 10 đoạn mỗi lượt. Không tự động kiểm tra hoặc tự thay kết quả. Thuật ngữ và văn phong được lưu trong localStorage như thiết lập người dùng. Chỉ các cặp thuật ngữ phù hợp và quy tắc văn phong đã chọn được gửi khi dịch.

Xuất tài liệu, thuật ngữ hoặc văn phong tạo tệp có thể đọc. Người dùng chọn vị trí lưu. Các tệp xuất và các bản sao bên ngoài không chịu thời hạn lưu của lịch sử.
