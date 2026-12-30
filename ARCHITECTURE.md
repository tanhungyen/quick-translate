# Quick Translate · Kiến trúc bộ dịch

**Mốc 06.01 · 0.6.0**

Ứng dụng Windows có cửa sổ chính, lớp chọn vùng Win32 và cửa sổ kết quả nổi tùy chọn. Mỗi trình soạn thảo có một bộ điều phối riêng. Chọn nhà cung cấp, đổi cài đặt hoặc mở lịch sử đều không gửi nội dung. Nút **Dịch ngay** dịch văn bản trong trình soạn thảo. Tính năng thử mô hình chỉ gửi câu mẫu cố định khi người dùng xác nhận.

```mermaid
flowchart LR
  UI[App.tsx] --> Hook[useTranslation]
  Hook --> Engine[TranslationOrchestrator]
  Hook --> Factory[createTranslationProvider]
  Factory --> Engine
  Engine --> Contract[TranslationProvider]
  Engine --> Chat[translateChat]
  Chat --> Custom[chat_request trong Rust]
  Custom --> Vault
  Custom --> Endpoint[Máy chủ tương thích Chat Completions]
  Contract --> Mock[Mock cục bộ]
  Contract --> Proxy[Managed Proxy]
  Contract --> Direct[Gemini Direct]
  Proxy --> API[Fastify]
  API --> Gemini[Gemini]
  Direct --> Port[NativeGeminiPort]
  Port --> Commands[gemini_request trong Rust]
  Commands --> Vault
  Commands --> Transport[HTTPS giới hạn đích]
  Transport --> Gemini
  UI --> Panel[Quản lý khóa]
  UI --> Guide[Hướng dẫn thiết lập]
  Guide --> Panel
  Guide -->|Thử proxy| Proxy
  Panel --> Models[Chọn mô hình]
  Models -->|Làm mới, kiểm tra hoặc gửi câu mẫu| Commands
  Models -->|Lưu ba lựa chọn| Store
  Panel -->|Thử kết nối| Commands
  Panel --> Local[gemini_key trong Rust]
  Local --> Dialog[Hộp thoại Windows]
  Local --> Vault[Windows Credential Manager]
  UI --> Store[storage]
```

Trên Windows, [bộ kết nối gốc](src/infrastructure/geminiNative.ts) chuyển yêu cầu đến Rust qua IPC. Trong trình duyệt, lựa chọn Gemini BYOK chỉ hiện hướng dẫn mở ứng dụng Windows. Các bài thử giao diện có thể thay bộ kết nối bằng cổng thử trong bộ nhớ.

## Ranh giới trách nhiệm

| Lớp            | Mã nguồn                                                                                                          | Trách nhiệm                                                                                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Giao diện      | [App.tsx](src/App.tsx), [useTranslation](src/useTranslation.ts), [i18n](src/i18n.ts)                              | Nhận thao tác, hiển thị tiến độ, kết quả, nguồn kết quả và lỗi tiếng Việt hoặc Anh.                                                                             |
| Ứng dụng       | [Bộ điều phối](src/application/translationOrchestrator.ts), [hủy tác vụ](src/application/cancellation.ts)         | Chụp các tùy chọn đang dùng, chọn đúng nhà cung cấp, theo dõi yêu cầu hiện tại và loại bỏ phản hồi cũ. Gọi cổng dịch và điều phối quyền lưu lịch sử thành công. |
| Miền nghiệp vụ | [Kiểu dữ liệu](src/types.ts), [hợp đồng](src/domain/translation.ts), [kiểm tra dữ liệu](src/domain/validation.ts) | Phân biệt văn bản và ảnh, mô tả trạng thái kết nối, giới hạn đầu vào và chuẩn hóa kết quả.                                                                      |
| Hạ tầng        | [Bộ tạo](src/provider.ts), [lớp dùng chung](src/infrastructure/textProvider.ts), [lưu trữ](src/storage.ts)        | Ghép các bộ kết nối, kiểm tra khả năng phục vụ trước khi gửi, đọc cài đặt và lịch sử cũ.                                                                        |

## Chọn dịch vụ cho một lần dịch

[ServiceDialog](src/ServiceDialog.tsx) tách thao tác đổi mặc định và thao tác xác nhận một lần gửi. [Thông tin kết nối](src/domain/connections.ts) giữ mã dịch vụ ổn định. Bộ điều phối tách đích của lần vừa thử khỏi nguồn bản dịch thành công. Hủy yêu cầu vẫn giữ bản nháp và loại phản hồi đến muộn. Dịch nhanh xác minh lại phiên bản cấu hình trước khi dùng bản nháp trong cửa sổ.

[Hình ảnh](src/ImageView.tsx) theo dõi lượt dịch cho từng ảnh. [Màn hình](src/application/useScreen.ts) giữ vùng đã xác nhận trong cửa sổ chính. Khi giữ nguyên ngôn ngữ nguồn, cả hai dùng lại chữ OCR để thử dịch vụ khác. [Bộ đếm](src/TranslationProgress.tsx) dựa vào thời điểm hết hạn của phản hồi, không gọi mạng. [Rust](src-tauri/src/chat.rs) nhận mã và phiên bản hồ sơ, kiểm tra thông tin kết nối rồi xử lý câu trả lời dạng chuỗi hoặc các phần văn bản có thứ tự.

## Thời gian dịch và tài nguyên dùng lại

[Đo thời gian](src/application/translationTiming.ts) dùng đồng hồ đơn điệu cho từng lượt. Chỉ kết hợp chẩn đoán từ đúng mã yêu cầu và phiên bản hồ sơ tương ứng. [Hộp thoại](src/TranslationTime.tsx) hiển thị thời gian chuẩn bị, đọc chữ khi có, chờ đến tiêu đề HTTP và nhận kết quả. Thiếu số đo tiêu đề thì hiển thị tổng thời gian yêu cầu dịch. Ứng dụng vẫn kiểm tra trọn phản hồi trước khi hiện bản dịch.

[Phiên OCR](src/application/ocrSession.ts) tách riêng Hình ảnh và Màn hình. Sau khi đọc thành công, phiên thường cho phép dùng lại bộ đọc cùng ngôn ngữ tối đa 60 giây không hoạt động. Bộ đọc đóng khi đổi nguồn, đổi chế độ riêng tư, hủy đọc, lỗi đọc hoặc kết thúc phiên. Mỗi lượt riêng tư đóng bộ đọc ngay sau khi đọc. Ảnh mới luôn được nhận dạng lại.

[Kết nối tùy chỉnh](src-tauri/src/chat.rs) giữ một bộ kết nối theo mã hồ sơ, phiên bản cấu hình, phiên bản khóa và địa chỉ gốc. Tối đa hai kết nối rỗi mỗi máy chủ trong 60 giây. Rust tra khóa và đặt tiêu đề xác thực riêng cho từng yêu cầu. Kết quả kiểm tra mô hình Gemini Nhanh có thời hạn cố định 5 phút. Mỗi lượt dịch vẫn cần quyền gửi riêng.

## Ba cách kết nối tích hợp

| Lựa chọn                                            | Luồng xử lý                                                    | Trạng thái ở 02.08                                                                                                           |
| --------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [Mock](src/infrastructure/mock.ts)                  | Chạy cục bộ với các câu mẫu và phép thay thuật ngữ.            | Dùng ngoại tuyến. Có nhãn mô phỏng, không tự nhận diện ngôn ngữ.                                                             |
| [Managed Proxy](src/infrastructure/proxy.ts)        | Kiểm tra `/health` trước mỗi lần gửi đến `/v1/translate/text`. | Từ chối khi thiếu cấu hình, sai dịch vụ hoặc yêu cầu xác thực. Bản Windows chỉ cho phép proxy cục bộ tại cổng 8787 theo CSP. |
| [Gemini Direct](src/infrastructure/geminiDirect.ts) | Chế độ `byok` cần `NativeGeminiPort` do tầng khởi tạo cấp.     | Rust kiểm tra thông tin model và dịch văn bản bằng khóa lưu trên Windows.                                                    |

Nếu thiếu bộ kết nối, sai loại hoặc kết nối lỗi, bộ điều phối giữ nguyên lựa chọn, không chuyển sang Mock. Trang Hình ảnh dùng OCR cục bộ, kể cả khi chọn BYOK và Managed Proxy. Web Worker kiểm tra định dạng và kích thước trước khi giải mã, sửa chiều theo EXIF và tạo bản xem trước. Hàng đợi nằm trong bộ nhớ. Bấm **Dịch ngay** để đọc chữ và gửi văn bản kèm tùy chọn dịch. Mỗi ảnh có tác vụ hủy. Hợp đồng gửi ảnh trực tiếp vẫn có kiểm tra JPEG riêng và không được dùng trong luồng này.

## Dịch vùng màn hình trên Windows

1. [Screen](src-tauri/src/screen/mod.rs) đăng ký phím tắt toàn hệ thống trong phiên hiện tại. Windows phải chấp nhận phím mới trước khi ứng dụng bỏ đăng ký phím cũ. Sau đó [useScreen](src/application/useScreen.ts) mới lưu lựa chọn. Tắt phím không ảnh hưởng đến nút **Khoanh vùng** trên trang Màn hình.
2. [Lớp chọn Win32](src-tauri/src/screen/windows.rs) chạy trên luồng riêng với Per-Monitor DPI Awareness V2. Màn hình và khung chọn dùng tọa độ vật lý. Esc, mất tiêu điểm hoặc thay đổi bố cục màn hình hủy thao tác. Khi nhấn Enter, Rust đóng lớp chọn rồi sao chép đúng hình chữ nhật đã xác nhận. IPC trả PNG hoặc dữ liệu rỗng nếu hủy. WebView kiểm tra loại, số byte và chữ ký PNG.
3. [translateRegion](src/application/translateRegion.ts) chuẩn bị ảnh, tạo bản xem trước và OCR bằng mô hình cục bộ. Sau khi xác nhận và có chữ hợp lệ, bộ điều phối dùng hợp đồng dịch văn bản. Nó chỉ gửi chữ OCR và tùy chọn dịch. Hủy hoặc đổi cấu hình dịch làm mất hiệu lực của tác vụ hiện tại.
4. Cửa sổ chính sở hữu ảnh và tác vụ. Cửa sổ nổi nhận trạng thái của tác vụ hiện tại qua sự kiện riêng và gửi về các yêu cầu thao tác. [Quyền của cửa sổ nổi](src-tauri/capabilities/screen-result.json) chỉ cho phép nghe sự kiện và điều khiển kết quả. Mở kết quả trong cửa sổ chính không tạo yêu cầu mới. Đóng cửa sổ nổi hoặc xóa kết quả trên trang Màn hình giải phóng dữ liệu của lượt chụp.

## Mô hình theo chế độ

[Danh mục](server/src/geminiModels.json) giữ ba mã có sẵn và Gemini 3.6 Flash làm mặc định. [Miền nghiệp vụ](src/domain/geminiModels.ts) và [Rust](src-tauri/src/gemini/models.rs) dùng chung danh sách loại trừ, các mã nhận ảnh và giới hạn của từng chế độ. [Proxy](server/src/translation.ts) vẫn chỉ dùng ba mã có sẵn. Gói dịch vụ được đối chiếu theo đúng mã và ngày, không suy đoán giá của mã mới từ tên hoặc quyền đọc.

[Lấy danh sách](src-tauri/src/gemini/discovery.rs) dùng GET phân trang, tối đa 10 trang, mỗi trang 100 mục. Chỉ giữ tối đa 256 mã Gemini duy nhất, dài tối đa 64 ký tự, tách bằng dấu chấm hoặc gạch ngang, gồm chữ thường ASCII và chữ số. Bỏ các nhóm chuyên dụng đã biết, dòng cũ không nhận mức suy luận, mục thiếu `generateContent`, mục có giới hạn bằng 0 hoặc khai báo tắt suy luận. Không đưa mô tả, từ khóa phân trang hoặc chuỗi lỗi Google qua IPC. Chỉ cập nhật khi đã nhận đủ trang và khóa không đổi. Rust kiểm tra mã mới theo danh sách trong bộ nhớ, gắn với phiên bản khóa và dùng lại tối đa 15 phút. Khi cần, thao tác do người dùng yêu cầu sẽ tải lại danh sách. Mã đóng gói vẫn có thể kiểm tra trực tiếp.

[Hộp thoại](src/ModelSettings.tsx) dành cho BYOK trên Windows. Mặc định chỉ làm mới khi bấm nút. Người dùng có thể bật tự làm mới khi mở hộp thoại. Việc tải danh sách giữ nguyên cả lựa chọn đã lưu lẫn bản nháp. Kiểm tra trước khi lưu dùng cùng phiên bản khóa, lần lượt theo Nhanh, Chất lượng rồi Hình ảnh. Mỗi mã được hỏi một lần. Thông tin mô hình chưa chứng minh quyền tạo nội dung hoặc khả năng trả JSON theo lược đồ.

Sau xác nhận riêng, Rust kiểm tra mã, dịch “Hello!” từ tiếng Anh sang tiếng Việt bằng chế độ đã chọn, đặt giới hạn đầu ra 1.024 token, dùng văn phong cố định và không có thuật ngữ. Ngoài kiểm tra lược đồ, yêu cầu mã nguồn tiếng Anh và lời chào tiếng Việt có từ “chào” trong tối đa 128 ký tự. Tiêu chí này chỉ kiểm tra một mẫu và có thể từ chối cách diễn đạt khác. Giao diện chỉ nhận kết quả kiểm tra, mã yêu cầu, mô hình và chế độ. Không trao quyền gửi văn bản khác.

[Kho tùy chọn](src/storage.ts) lưu cả ba mã bằng một lần ghi `qt.geminiModels.v2`. Khi chưa có bản ghi này, đọc `qt.geminiModels` của alpha.6. Không ghi đè bản ghi cũ. Tùy chọn tự làm mới được lưu ngay tại `qt.refreshGeminiModels`. Trên WebView có Web Locks, tác vụ xin quyền ghi trong thời gian ngắn rồi đọc lại cấu hình trước khi ghi. Khi khóa bận, yêu cầu bị hủy, bản ghi thay đổi hoặc không ghi được, thao tác dừng. Khi không có Web Locks, chỉ còn bước đối chiếu trước khi ghi. Sự kiện `storage` đồng bộ các cửa sổ cùng vùng lưu trữ. Đổi mô hình đang dịch sẽ hủy yêu cầu BYOK cũ. Đổi riêng mục khác giữ kết quả đang xem. Dữ liệu không hợp lệ chặn dịch trực tiếp cho đến khi kiểm tra và lưu lại.

Proxy lấy mô hình theo chế độ từ môi trường máy chủ. Giao diện không gửi lựa chọn BYOK cho proxy. Máy chủ kiểm tra tên mô hình và khả năng tạo nội dung qua SDK trước khi gửi văn bản. Hết thời gian chờ hoặc mất kết nối sẽ hủy tác vụ tương ứng. Trang Hình ảnh chỉ chuẩn bị ảnh xem trước khi nhập ảnh. Khi bấm **Dịch ngay**, ứng dụng đọc chữ trên máy và gửi yêu cầu dịch văn bản. Với dịch vụ tùy chỉnh, mỗi lần bấm chỉ xử lý ảnh đang chọn.

## Vòng đời một yêu cầu

1. Giao diện chuyển văn bản cùng ngôn ngữ nguồn, đích, chế độ, văn phong và thuật ngữ. Bộ điều phối chỉ giữ các trường cần dùng. Độ dài tối đa là 10.000 đơn vị UTF-16 và 100 cặp thuật ngữ. Cấu hình, đường dẫn, ghi chú và lịch sử không thuộc dữ liệu gửi đi.
2. Bộ kết nối kiểm tra đầu vào rồi kiểm tra trạng thái mà không kèm văn bản. Proxy giới hạn 4 giây cho bước này và 30 giây cho lần gửi văn bản. Proxy bỏ mã văn phong cục bộ trước khi gửi. Gemini Direct xác thực phản hồi của Google trước khi cho phép gửi văn bản.
3. Chỉ chấp nhận kết quả có mã yêu cầu, ngôn ngữ nguồn, đúng mã đích, bản dịch có nội dung, danh sách cảnh báo và thời gian hợp lệ. Chỉ mã lỗi đã chuẩn hóa đi tới giao diện.
4. Khi dịch lại, kết quả trước vẫn đọc và sao chép được. Hủy hoặc lỗi giữ nguyên kết quả đó. Sửa văn bản, thay tùy chọn dịch, đổi chế độ riêng tư hoặc mở bản dịch cũ sẽ vô hiệu hóa yêu cầu trước. Đổi ngôn ngữ giao diện hoặc chủ đề không làm mất kết quả.
5. Mỗi trình soạn thảo có một `AbortController` cho bản dịch hiện hành. Tín hiệu được chuyển đến bộ kết nối. Phản hồi và lỗi của yêu cầu bị hủy không thể thay đổi trạng thái mới. Hủy trên máy khách không bảo đảm máy chủ đã dừng xử lý nội dung từng gửi đi.

## Hướng dẫn lần đầu

[App](src/App.tsx) đọc dấu hiệu hồ sơ trước khi chuẩn hóa tùy chọn. [Kho lưu trữ](src/storage.ts) coi sự hiện diện của bất kỳ mục nào trong `qt.settings`, `qt.styles`, `qt.glossary` hoặc `qt.history` là dấu hiệu đã dùng ứng dụng. Hồ sơ trống không nhận bản ghi mặc định lúc khởi động. Hoàn tất hoặc chọn dùng thử Mock ghi một lần vào `qt.settings`. Bản ghi đó cũng giúp ứng dụng nhận biết lần sau. Không cần cờ riêng và không đọc kho khóa để nhận biết người mới.

[Hướng dẫn](src/SetupGuide.tsx) tạm giữ bốn lựa chọn gồm ngôn ngữ giao diện, nhà cung cấp, đích và văn phong. Khi mở từ Cài đặt, đóng hướng dẫn bỏ các lựa chọn chưa áp dụng. Thay đổi tùy chọn, văn phong hay thuật ngữ từ cửa sổ khác làm đóng bản nháp để tránh ghi đè. Nếu không lưu được, giao diện báo giới hạn theo phiên. Lịch sử mới mặc định tắt. Có thể bật rõ ràng từ trang Lịch sử.

Bước kết nối dùng lại [bảng khóa](src/GeminiKeyPanel.tsx) và [tác vụ thử kết nối](src/application/useGeminiConnection.ts). Khi chọn BYOK, người dùng cần khóa đã có trong Windows để tiếp tục. Xác nhận lưu hoặc thay khóa là thao tác riêng, có hiệu lực ngay. Xóa khóa chỉ có trong Cài đặt. Thử trực tuyến là tùy chọn. Với Gemini, lệnh `test` chỉ yêu cầu thông tin mô hình. Với proxy, `healthCheck` gọi GET `/health`. Đổi nhà cung cấp hoặc rời bước sẽ hủy lượt thử đang chờ. Mock chạy trên máy. Bước cuối có thể hiển thị tên và chỉ dẫn gốc của văn phong, lựa chọn định dạng và từng cặp thuật ngữ. Không chuyển nội dung trình soạn thảo, ghi chú, lịch sử hoặc khóa vào phần xem trước.

## Cài đặt và quyền riêng tư

Các cửa sổ cùng nguồn và cùng vùng lưu trữ có thể nhận thay đổi qua sự kiện `storage`. Cài đặt dùng danh sách trường cho phép. Cờ lịch sử cũ bị vô hiệu hóa. Kho SQLite mới chỉ bật sau thao tác chủ động. Văn bản đang nhập, kết quả mới và tác vụ đang chạy chỉ thuộc trình soạn thảo hiện tại. Người dùng có thể xem và chủ động xóa dữ liệu cũ. Cửa sổ Dịch nhanh có bộ điều phối riêng và chỉ được cấp quyền bắt đầu, lưu kết quả theo chính sách lịch sử.

## Quản lý khóa trên Windows

[Bảng cài đặt](src/GeminiKeyPanel.tsx) dùng [hook quản lý trạng thái](src/application/useGeminiKey.ts), [hợp đồng khóa](src/domain/credentials.ts) và [bộ kết nối Tauri](src/infrastructure/credentials.ts). Bảng và trình soạn thảo BYOK đọc trạng thái cục bộ khi mở và khi cửa sổ được lấy lại tiêu điểm. Kiểm tra kết nối dừng khi rời bảng. Cài đặt trình duyệt chỉ nhớ lựa chọn nhà cung cấp. Kiểm tra kho khóa không kích hoạt bộ điều phối dịch.

[Lệnh Rust](src-tauri/src/credentials/mod.rs) chỉ nhận hai trường là `action` và `locale`. Cửa sổ chính được phép chọn `status`, `save`, `replace` hoặc `delete` bằng `vi` hay `en`. Phản hồi thành công có `configured`, `masked` và `outcome`. Nếu không có khóa, `masked` là `null`. Không có lệnh trả khóa. Giao diện chỉ hiển thị thông báo đã dịch từ mã lỗi cố định.

1. Rust dùng một luồng riêng cho tác vụ Windows. Một mutex có tên ngăn hai bản ứng dụng trong cùng phiên Windows cùng thao tác. Nếu mục đang lưu thay đổi trong lúc chờ xác nhận, ứng dụng yêu cầu kiểm tra lại.
2. [Hộp thoại gốc](src-tauri/src/credentials/dialog.rs) dùng [tài nguyên Windows](src-tauri/credential.rc) và [chuỗi Việt, Anh](src/credentials.json) đóng gói sẵn. Ô mật khẩu bắt đầu trống. Hủy, đóng hộp thoại hoặc nhập sai định dạng không ghi khóa. Xóa cần xác nhận riêng, mặc định chọn Hủy.
3. [Kho khóa Windows](src-tauri/src/credentials/windows.rs) dùng mục riêng cố định. Khi thay khóa, Rust ghi đè một lần rồi đọc lại để so sánh toàn bộ giá trị. Xóa chỉ báo thành công khi kiểm tra lại cho thấy mục đã biến mất. Nếu thao tác đã được Windows chấp nhận nhưng đọc lại thất bại, trạng thái là chưa xác minh. Giao diện chỉ mở lại các nút thay đổi sau khi kiểm tra lại thành công.
4. Quyền `allow-gemini-key` chỉ áp dụng cho cửa sổ `main` cục bộ. CSP thêm đúng đường IPC Windows `http://ipc.localhost/gemini_key`. WebView không có quyền kết nối trực tiếp đến Google. Xem [giới hạn bảo mật](SECURITY.md).

## Gemini Direct trên Windows

[Lệnh gemini_request](src-tauri/src/gemini/mod.rs) chỉ dành cho cửa sổ chính cục bộ qua [quyền riêng](src-tauri/permissions/gemini-request.toml). CSP cho phép đường IPC Windows `http://ipc.localhost/gemini_request`. Giao diện tạo mã yêu cầu từ 16 byte ngẫu nhiên. Rust chỉ nhận 32 ký tự hex thường và các trường cho phép của từng thao tác.

| Thao tác    | Hành vi trong Rust                                                        | Kết quả                                                                                       |
| ----------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `list`      | Đọc danh sách bằng khóa cá nhân và kiểm tra từng trang.                   | Trả các mã phù hợp. Không gửi văn bản.                                                        |
| `probe`     | Xác nhận thông tin model, gửi một mẫu nội bộ rồi kiểm tra kết quả.        | Báo thành công của đúng model và chế độ hoặc mã lỗi. Không lưu lựa chọn.                      |
| `validate`  | Kiểm tra ba mã theo danh mục và gọi GET một lần cho mỗi mã riêng.         | Trả lại đúng bộ lựa chọn hoặc mô hình gặp lỗi và mã lỗi. Không cấp quyền gửi văn bản.         |
| `test`      | Đọc khóa, gọi GET thông tin model, kiểm tra khóa vẫn như cũ.              | Báo đã kết nối khi tên khớp và có `generateContent`. Không cấp quyền gửi văn bản.             |
| `check`     | Kiểm tra khóa và model. Nhanh có thể dùng lại thông tin model đến 5 phút. | Cho một lần gửi trong 15 giây, cùng mã yêu cầu, mô hình, chế độ và mốc ghi khóa trên Windows. |
| `translate` | Tiêu thụ quyền một lần, đối chiếu khóa rồi gọi POST.                      | Chỉ trả nội dung hợp lệ nếu khóa vẫn còn và chưa đổi.                                         |
| `cancel`    | Hủy công việc và thu hồi quyền gửi tương ứng.                             | Bỏ phản hồi muộn. Không đảm bảo Google dừng xử lý phần đã nhận.                               |

[Bộ quản lý tác vụ](src-tauri/src/gemini/jobs.rs) giới hạn một thao tác đang chạy trong mỗi tiến trình và ghi nhớ 32 mã vừa hủy để xử lý thứ tự IPC. Khóa không nằm trong trạng thái công việc. Mutex của kho khóa chỉ giữ trong lúc đọc hoặc thao tác với kho. Không giữ mutex suốt thời gian chờ mạng.

[HTTPS](src-tauri/src/gemini/transport.rs) dùng `reqwest`, Rustls và WebPKI. Mọi yêu cầu tới `generativelanguage.googleapis.com` dùng `/v1beta/models` cho danh sách hoặc `/v1beta/models/{model}` với mã đã kiểm tra từ danh mục, thêm `:generateContent` khi dịch. Không nhận URL từ giao diện, không dùng proxy hệ thống, theo chuyển hướng hay tự gửi lại lệnh dịch. Tái sử dụng kết nối HTTPS. Một lượt kiểm tra thông tin mô hình có giới hạn 15 giây, thử lại tối đa một lần sau 750 ms khi hết thời gian, lỗi mạng, lỗi dịch vụ hoặc giới hạn tốc độ. Lỗi 408 hoặc 504 do máy chủ trả về hiện riêng để người dùng có thể thử mô hình nhanh đã lưu. Yêu cầu dịch văn bản được phép chờ đến 120 giây. Kết nối có giới hạn 10 giây. Dịch ảnh trực tiếp có giới hạn 60 giây. Chỉ đọc phản hồi JSON, tối đa 512 KiB mỗi trang danh sách, 64 KiB cho thông tin model và lỗi, 1 MiB cho phản hồi dịch.

[Giao thức](src-tauri/src/gemini/protocol.rs) tách chỉ dẫn hệ thống và dữ liệu JSON. Cả Rust và proxy đọc [chỉ dẫn và lược đồ chung](server/src/translation.json). Nhanh dùng LOW. Chất lượng dùng MEDIUM và thêm yêu cầu rà lại bản dịch. Yêu cầu đặt `store: false`. Một kết quả hợp lệ có đúng một ứng viên kết thúc bằng STOP. Rust bỏ phần suy luận, kiểm tra dữ liệu JSON đầu ra, mã ngôn ngữ đích, bản dịch tối đa 100.000 đơn vị UTF-16 và tối đa 10 cảnh báo, mỗi cảnh báo 1.000 đơn vị. Kiểm tra mã đích không đánh giá được độ đúng nghĩa hay ngôn ngữ thực tế của câu trả lời. Giao diện đối chiếu mã yêu cầu và cấu trúc thêm một lần trước khi hiển thị.

Mỗi cảnh báo của Gemini phải có `code` thuộc danh sách cho phép và `message` có nội dung. Bộ chuyển đổi trả thông điệp cho giao diện theo hợp đồng cũ. Cảnh báo `uncertain_source` hoặc các mã `und`, `mul`, `zxx` được quy về `auto`. Với nguồn tự động, giao diện bỏ nhãn đã nhận diện, giữ bản dịch và cho chọn lại nguồn. Đổi nguồn giữ nguyên văn bản và chờ người dùng yêu cầu dịch lại.

## Kho lịch sử 0.6.0

[Trang Lịch sử](src/HistoryView.tsx) dùng [hợp đồng dữ liệu](src/domain/history.ts) và [cổng IPC](src/infrastructure/history.ts). [Điều phối ghi](src/application/historyRecording.ts) chụp nội dung và thiết lập đầu yêu cầu, chỉ ghi kết quả thành công còn hiệu lực. Các luồng Văn bản, Dịch nhanh, Hình ảnh và Màn hình dùng chung chính sách. Xem lại lịch sử và chuyển kết quả giữa cửa sổ không ghi lại.

[Rust](src-tauri/src/history/mod.rs) kiểm tra chính xác trường và nhãn cửa sổ. Main quản lý kho. Quick chỉ xin quyền và lưu một lần bằng token gắn cửa sổ, có hạn và được thu hồi khi thay chính sách hoặc khóa. Token không qua lần khởi động mới. Cờ qt.historyEnabled cũ luôn bị bỏ qua. Dấu qt.historyConsent.v1 chỉ giúp tránh IPC khi tắt, Rust vẫn quyết định có được ghi hay không.

[SQLite](src-tauri/src/history/store.rs) dùng user_version=1, giao dịch, secure_delete và temp_store=MEMORY. XChaCha20-Poly1305 của RustCrypto mã hóa toàn bộ mục với nonce ngẫu nhiên 24 byte và dữ liệu xác thực gắn ID. Khóa ngẫu nhiên 32 byte nằm trong Credential Manager, dùng target riêng. Không lưu khóa cạnh database và không chuyển về WebView. Tìm kiếm giải mã từng dòng, chỉ giữ một trang kết quả trong bộ nhớ.

Chuyển dữ liệu cũ lưu bản sao nguồn mã hóa cùng các mục trong một giao dịch. Đọc lại từng mục và bản sao trước khi commit. SHA-256 của nguồn nhận biết cùng một lần chuyển. Giao diện đối chiếu fingerprint, số lượng và nguồn chưa đổi trước khi đề nghị xóa riêng bản gốc. Xóa mục hoặc hết hạn cũng xóa bản sao chuyển đổi để tránh giữ nội dung đã xóa.

Khóa mật khẩu là kiểm soát truy cập trong ứng dụng. Hộp thoại Win32 nhận và xác nhận mật khẩu, Argon2id tạo giá trị kiểm chứng được mã hóa bằng khóa kho. Khi mở lại ứng dụng, kho có mật khẩu bắt đầu ở trạng thái khóa. Khóa mã hóa vẫn chịu mô hình bảo vệ của tài khoản Windows.

[Xem quy trình kiểm thử](TESTING.md) · [Lộ trình phát triển](DEVELOPMENT_ROADMAP.md)

## Tài liệu và thư viện quy tắc v0.7.0

Domain documents quản lý TXT/Markdown/SRT/VTT, phân đoạn, dấu giữ chỗ, khôi phục và đối chiếu cấu trúc. DocumentJob giữ cấu hình bất biến trong một phiên dịch, gửi tuần tự qua cổng DocumentSender tương thích provider hiện tại. Tác vụ dùng AbortController, bỏ phản hồi muộn, không gửi lại đoạn thành công và giới hạn riêng các lượt kiểm tra nghĩa. Metadata phụ đề và khối mã không được gửi để dịch. Tối đa 100 ký tự ở đoạn trước và sau được dùng làm ngữ cảnh.

Domain terminology và libraryTransfer kiểm tra schema, phát hiện trùng và xung đột, lọc mục phù hợp và chuyển JSON/CSV. Các trường note, id và trạng thái của thuật ngữ không nằm trong payload dịch. Văn phong được biên dịch thành hướng dẫn có giới hạn.

file_request chỉ cấp cho cửa sổ main. IPC kiểm tra đúng bốn trường action/content/extension/locale và giới hạn 16 MB. Không nhận đường dẫn từ JavaScript. Hộp thoại Save As chọn đích, phần ghi chạy ngoài UI thread. Chỉ xuất txt, md, srt, vtt, json hoặc csv. Mở tệp dùng input File hoặc HTML drag/drop với UTF-8 fatal decoding và giới hạn 4 MB. Không thêm thư viện phụ thuộc mới.
