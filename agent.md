# QUICK TRANSLATE - AGENT RULES

## 1. Tech Stack & Architecture

- **Desktop:** Tauri (Rust) + React (Vite, TS Strict) + Tailwind CSS + Zustand.
- **Backend Proxy:** Node.js LTS + Fastify + Google Gen AI SDK.
- **Architecture:** Bắt buộc tuân thủ chia lớp (Presentation, Application, Domain, Infrastructure). Không bao giờ để component React gọi trực tiếp Gemini API hoặc gọi OS file system mà không qua lớp abstraction.

## 2. Core Working Principles

- **No placeholder:** Không để lại mã giả, TODO, hoặc nút bấm không hoạt động trong luồng chính.
- **Test-Driven:** Sau mỗi thay đổi logic, bắt buộc chạy linter, type checking và cập nhật Vitest/Rust tests.
- **Dependency:** Cấm thêm thư viện mới chỉ để giải quyết tác vụ nhỏ. Ưu tiên thư viện có bản quyền MIT/Apache.

## 3. Strict Security Rules (KHÔNG ĐƯỢC VI PHẠM)

- **API Keys:** Tuyệt đối KHÔNG hardcode Gemini API key. Frontend JS không bao giờ được phép nhận raw key.
- **Storage:** Key dạng BYOK phải được Rust lưu vào OS Credential Vault (Windows Credential Manager / macOS Keychain).
- **IPC Commands:** Chỉ expose command Tauri thực sự cần thiết, bắt buộc validate type/size payload trước khi xử lý. Chống Path Traversal tuyệt đối.
- **Logging:** KHÔNG BAO GIỜ log nội dung dịch, log prompt, hoặc log bearer tokens/API keys.

## 4. UI & Performance

- Mọi chuỗi giao diện phải đi qua hệ thống `i18next`, cấm hardcode tiếng Việt/Anh trực tiếp trong file `.tsx`.
- Giao diện không được block main thread khi xử lý ảnh hay streaming văn bản. Sử dụng AbortController cho mọi request ra ngoài.
