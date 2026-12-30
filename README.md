# Quick Translate

**v1.0.0-rc.1 · Windows x64** · [Cài đặt và quay lui](WINDOWS_RC.md) · [Hướng dẫn kết nối và thử dịch vụ khác](CHAT_SETUP.md)

Bản ứng viên cài đặt Windows, chờ nghiệm thu. RC bổ sung MSI, thông báo bản quyền và giao diện Theo hệ thống cho ba loại cửa sổ. [Báo cáo RC](build/verification/10.01-1.0.0-rc.1/REPORT.md).

v0.8.4 đã được anh Tony nghiệm thu. v0.8.4 gộp thanh công cụ Màn hình và đồng bộ nút Sao chép theo trang Dịch. [Báo cáo 0.8.4](build/verification/08.05-0.8.4/REPORT.md). v0.8.3 đồng bộ font, cỡ chữ và thanh Chế độ/Văn phong của Hình ảnh, Màn hình, Tài liệu theo trang Dịch văn bản. [Báo cáo 0.8.3](build/verification/08.04-0.8.3/REPORT.md). v0.8.2 căn lại trang Màn hình, bỏ tiêu đề kết quả trùng lặp, nút tìm ngôn ngữ và hai nút trên thanh tiêu đề. [Báo cáo 0.8.2](build/verification/08.03-0.8.2/REPORT.md). v0.8.1 thu gọn trang Tài liệu, đặt vùng thả tệp cùng hàng với nút dịch/xuất và mặc định ẩn nội dung gốc/bản dịch. [Báo cáo giao diện](build/verification/08.02-0.8.1/REPORT.md) · [Kết quả kiểm tra OCR và giới hạn](build/verification/08.01-0.8.0/REPORT.md).

v0.8.0 mở rộng OCR Tự động cho 11 ngôn ngữ: Việt, Anh, Nhật, Hàn, Trung (giản thể/phồn thể), Pháp, Đức, Tây Ban Nha, Ý, Bồ Đào Nha và Thái. Ảnh và Màn hình dùng chung cơ chế đọc trên máy, tự thử lại bố cục hoặc nhóm mô hình khi cần. Không thêm bước xác nhận. Dịch tài liệu vẫn bắt đầu ngay sau một lần bấm.

Select the elapsed time next to a completed translation in Text, Quick, Image or Screen to see where the time went. The wait for the first HTTP response headers includes network and server time. The app displays the completed translation in one piece.

When a translation fails or you cancel a slow request, select **Try another service** in Text, Quick, Image or the main Screen workspace. Review the destination and confirm one request. The default stays unchanged. A server-provided countdown never triggers an automatic resend. In the floating Screen result, open the main window to choose a different service.

Quick Translate is a desktop translation workspace for Windows. In **0.4.0**, press **Ctrl+Shift+Q** while the app is running, drag around the text you want, and press **Enter** to translate. Press **Esc** to cancel. You can also use **Screen → Select region**. Change or disable the shortcut and choose where the result opens in **Settings**.

Open **Settings → Gemini BYOK → Choose models → Refresh model list** to find additional Gemini models. See the [Vietnamese and English setup guide](GEMINI_SETUP.md). Existing profiles open in the editor. To run the guide again, choose **Settings → Setup guide** or **Cài đặt → Hướng dẫn thiết lập**.

The Image page reads text on the device with bundled Tesseract OCR. Translation sends the extracted text to the selected provider. Tesseract and the bundled language models are listed in the [third-party notice](public/ocr/NOTICE.txt).

Automatic OCR uses a broader set of local models and may need more memory and startup time than selecting a source language. Each OCR task retains one shared 30-second deadline. Review recognized text for short, blurred or mixed-language images. Han-only Japanese can be ambiguous with Chinese; select Japanese explicitly when needed. Simplified/traditional Chinese glyphs can still be confused.

The reproducible synthetic OCR benchmark uses scripts/ocr-samples.json. Run **node scripts/ocr-benchmark.cjs generate** on Windows with Edge, then **node scripts/ocr-benchmark.cjs routed**. Compare with auto, manual and baseline modes; reports and images are written under build/qa080. The sample scores are not a guarantee for arbitrary images.

Choose **Try Mock now** for an offline sample, or continue to select Gemini BYOK, Managed Proxy or Mock. An optional connection test sends no translation content. Pick a target and style, review the data that translation will send, then select **Finish setup**. A saved Windows credential takes effect independently when you confirm the native dialog.

Alpha.7 imports the alpha.6 selection and saves subsequent choices separately. The default remains Gemini 3.6 Flash. Refresh uses Google's model directory and keeps your choices. Automatic refresh on dialog open is optional and off by default. Public tier labels are dated. Access, charges and quota depend on your project.

**Check and save** reads metadata and saves all three choices together. **Try sample → Send sample** checks the selected Fast or Quality model by translating a built-in greeting. This optional request can incur charges. The editor, personal style and glossary are excluded. A successful sample only confirms that one request.

Fast BYOK can reuse a successful model check for up to five minutes from the original check. It still validates the current Windows credential and authorizes each translation separately.

Custom services can reuse a connection for the same profile, configuration, credential revision and destination. Image and Screen keep separate OCR workers for up to 60 idle seconds. Private mode releases the worker after each read.

## Highlights

- Text requests with source and target language choices, Fast/Quality mode, style and glossary. If automatic detection is uncertain, use **Choose source**, select a language and press **Translate now** again. The app waits for your confirmation.
- 12 built-in styles plus custom style create/edit/duplicate/delete.
- Cancellation, refresh with the previous result still visible, copy and Vietnamese/English UI.
- On Windows, choose **Settings → Provider → Gemini BYOK** to save, check locally, replace or remove a personal key. Only the last four characters appear in settings. **Test connection** requests model metadata without sending text. **Translate now** checks access again, then sends text, language choices, style and glossary pairs to Google. Charges may apply. The browser preview has no direct connection or key field.
- Optional encrypted SQLite history, off by default. Search, filter, favorite, paginate, export with confirmation, delete by item or UTC date, and retain for 1, 7, 30 or 90 days or indefinitely. Add an optional local history password.
- Privacy page explains provider data flows and controls private mode. Private mode revokes pending history permits, and turning it off never saves earlier translations.
- Keep, migrate or explicitly delete the old plaintext archive. Migration verifies every item and preserves the original until you choose to remove it.
- Paste, drop or choose an image. Select **Translate now** once for local OCR and translation. Expand the recognized text to review or copy it. Choosing another service for a retry uses the selected image's text and leaves the image on your PC.
- Screen translation uses local OCR on the confirmed rectangle. Copy the translation from a floating window or open it in the main window. The selected provider receives only the recognized text and the usual translation options.
- Tauri 2 shell, strict TypeScript, CSP, request validation and rate limiting.
- The portable Windows executable requires the WebView2 Runtime. Exit any earlier Quick Translate instance from the system tray before opening a new build.

## History and privacy

Open **History** and explicitly enable saving in the Windows desktop app. Retention defaults to indefinite until you choose a period. Image and Screen history contains recognized text and the translation. Source images stay in memory. Private mode and a locked history stop new records. Exported JSON is readable.

The optional history password locks access within this application and locks again on restart. Windows Credential Manager protects the encryption key under the signed-in Windows account. Someone controlling that account may access its data. See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Requirements

- Node.js 26.x and npm 11.x. See `.node-version` and `package.json` for the tested versions.
- Rust toolchain for `tauri dev` / `tauri build`.

## Run the app

```bash
npm ci
npm run dev
```

Open the Vite URL. Choose Mock mode for a local demo without a key. Run the Windows desktop app for direct Gemini access. It needs no local proxy or server API key.

### Windows PowerShell

If PowerShell reports that `npm.ps1` cannot be loaded because script execution is disabled, use the Windows command shim:

```powershell
npm.cmd ci
npm.cmd run tauri dev
```

Mock needs no server. To test Managed Proxy, run the proxy separately and select it in Settings. The packaged client permits the local proxy at `http://127.0.0.1:8787`.

To run the desktop shell:

```bash
npm run tauri dev
```

## Run the proxy

```bash
copy .env.example .env
npm run proxy:dev
```

Set `GEMINI_API_KEY` only in the server environment. The proxy uses its own model IDs from the [shared catalog](server/src/geminiModels.json). See [GEMINI_SETUP.md](GEMINI_SETUP.md). This client withholds text when the proxy reports that authentication is required.

## Checks

```bash
npm run check
```

## Build

```bash
npm run desktop:build
```

This produces a Windows executable with locked Rust dependencies. Run `npm run desktop:bundle` to also produce the Windows MSI. See [Windows RC installation and rollback](WINDOWS_RC.md). See [TESTING.md](TESTING.md) for Rust checks and smoke tests.

## Repository layout

```text
src/                  React app, domain types, provider and local adapters
server/src/           Fastify Gemini proxy
src-tauri/             Tauri 2 desktop shell
src-tauri/src/credentials/   Native Windows key lifecycle and tests
src-tauri/src/gemini/        Validated IPC, cancellation, model checks and HTTPS translation
IMPLEMENTATION_PLAN.md
SECURITY.md
PRIVACY.md
ARCHITECTURE.md
DEVELOPMENT_ROADMAP.md
GEMINI_SETUP.md
TESTING.md
```

## v0.7.0 — Dịch tài liệu và phụ đề

Mở trang Tài liệu để đọc hoặc thả TXT, Markdown (.md), SRT và VTT UTF-8, tối đa 4 MB và 1500 đoạn. Tài liệu được chia theo đoạn hoặc cue, mỗi đoạn tối đa 3000 ký tự. Một cue phụ đề quá dài cần chia từ nguồn. Xác nhận số đoạn trước khi gửi. Ứng dụng gửi tuần tự, cho hủy và tiếp tục riêng phần chưa xong. Lỗi hạn mức hoặc quyền dừng cả lô.

Xuất chỉ khả dụng khi toàn bộ đoạn hợp lệ. Thời gian, định danh và metadata phụ đề giữ nguyên. Mã, số, URL và biến mẫu dùng dấu giữ chỗ, được đối chiếu trước khi xuất. Tên riêng cần giữ chắc chắn có thể thêm vào danh sách thuật ngữ giữ nguyên. Markdown không được render HTML trên giao diện. Khối mã giữ nguyên trên máy.

Thuật ngữ hỗ trợ tối đa 1000 mục lưu, cặp ngôn ngữ, bật/tắt, giữ nguyên, ghi chú riêng trên máy, sửa hàng loạt JSON và nhập/xuất CSV hoặc JSON. Mỗi lượt chỉ gửi tối đa 100 mục khớp nội dung và ngôn ngữ. Khi tự nhận diện nguồn mà có đích xung đột, chọn nguồn cụ thể. CSV xuất có escape ô công thức và nhập lại được bằng ứng dụng.

Văn phong hỗ trợ sắp xếp, bật/tắt, mặc định, nhân bản, nhập/xuất JSON và xem trước cấu hình. Mẫu nhập được thêm thành bản sao để giữ thư viện hiện tại. Các quy tắc thêm gồm xưng hô, từ ưu tiên hoặc tránh, ví dụ, độ dài và định dạng. Ngữ cảnh tài liệu tối đa 300 ký tự. Giới hạn 1500 ký tự cho hướng dẫn và ngữ cảnh cộng dồn vẫn áp dụng. Kiểm tra nghĩa lần hai là tùy chọn, tối đa 10 đoạn mỗi lượt xác nhận và không tự sửa bản dịch.

Tệp và kết quả chỉ giữ trong bộ nhớ của phiên, không tự lưu vào lịch sử. Thoát ứng dụng hoặc thay tệp sẽ bỏ tiến độ. Không có cơ chế tiếp tục sau khi đóng ứng dụng. Xuất là thao tác ghi tệp rõ do người dùng yêu cầu.
