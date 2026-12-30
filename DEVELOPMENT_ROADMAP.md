# Quick Translate · Kế hoạch phát triển tiếp từ 0.1.0

**Ngày lập 25/12/2026** · Windows 10/11 x64 trước · Chủ dự án đã nghiệm thu V0.1.1 và các bản 0.2.0-alpha.2, alpha.3, alpha.4, đã thử alpha.5 và xác nhận alpha.6 chạy tốt. Ngày 26/12/2026, chủ dự án duyệt triển khai 0.2.0-alpha.7.

Mục tiêu đầu tiên là mở ứng dụng, nhập một câu tiếng Hàn hoặc tiếng Anh và nhận bản dịch tiếng Việt từ Gemini bằng khóa cá nhân. Mục tiêu tiếp theo là nhấn phím tắt trong ứng dụng bất kỳ, khoanh vùng, xác nhận, đọc bản dịch và sao chép ngay trong cửa sổ nổi.

## 1. Thứ tự bàn giao

| Mốc đề xuất | Người dùng nhận được gì                                                        | Điều kiện bắt đầu                      | Ngày công dự kiến |
| ----------- | ------------------------------------------------------------------------------ | -------------------------------------- | ----------------: |
| 0.1.1       | Bản Windows chạy lại được từ mã nguồn, phân biệt rõ mô phỏng và dịch thật      | Bản nguồn 0.1.0                        |               2–4 |
| 0.2.0       | Dịch văn bản thật bằng khóa Gemini cá nhân, nhận diện ngôn ngữ, hủy và thử lại | 0.1.1                                  |              6–10 |
| 0.3.0       | Dịch ảnh từ tệp, kéo thả và clipboard, xem chữ gốc cạnh bản dịch               | 0.2.0                                  |               4–7 |
| 0.4.0       | Dịch vùng màn hình bằng phím tắt, xem và sao chép từ cửa sổ nổi                | 0.3.0                                  |               5–9 |
| 0.5.0       | Cửa sổ dịch nhanh độc lập, chế độ thu gọn và biểu tượng khay hệ thống          | 0.4.0                                  |               3–6 |
| 0.5.1–0.5.x | Chẩn đoán Gemini, nhiều kết nối tùy chỉnh và chuyển dịch vụ khi lỗi            | 0.5.0 đã nghiệm thu                    |     Theo từng mốc |
| 0.6.0       | Lịch sử mã hóa, tìm kiếm, yêu thích và tự xóa theo hạn                         | Nghiệm thu nhánh 0.5.x và có kho khóa  |              6–10 |
| 0.7.0       | Dịch tệp dài và phụ đề, quản lý văn phong và thuật ngữ nâng cao                | Có bộ dịch từ 0.2.0                    |              7–12 |
| Proxy       | Dùng chung dịch vụ qua máy chủ có xác thực và hạn mức                          | Giao thức văn bản ở 0.2.0, ảnh ở 0.3.0 |               4–8 |
| 1.0.0-rc.1  | Bộ cài Windows để nghiệm thu, báo cáo kiểm thử và phương án quay lui           | Các hạng mục trên đã tích hợp          |               5–9 |

**Hai mốc nên dùng thử sớm** là 0.2.0 sau khoảng 8–14 ngày công và 0.4.0 sau khoảng 17–30 ngày công cộng dồn. Ước lượng toàn bộ đến bản ứng viên Windows là 42–75 ngày công nếu một người làm tuần tự, gồm phát triển và kiểm thử. Chưa tính thời gian chờ khóa, hạn mức, máy thử, chứng thư ký số hoặc hạ tầng vận hành. Ước lượng lại sau khi dựng được bản Windows và đo lần dịch ảnh đầu tiên.

Nếu có thêm người, có thể làm lịch sử và tệp song song từ 0.2.0. Nhánh proxy dùng chung bộ kiểm thử với bản dùng khóa cá nhân. Bản dùng cá nhân phải chạy được khi máy không cài Node.js và không có máy chủ proxy.

## 2. Điểm xuất phát cần giữ làm đối chứng

| Quan sát ở 0.1.0                                                                                                                                   | Việc cần chứng minh ở bản mới                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [Giao diện](src/App.tsx) điền sẵn bản dịch chào mừng. [Bộ dịch](src/provider.ts) dùng năm mẫu. Chọn BYOK vẫn chạy mô phỏng.                        | Nhập câu ngoài bộ mẫu, đổi nhà cung cấp, xác nhận kết quả hoặc lỗi đúng với lựa chọn.               |
| Giao diện gửi tên ảnh vào đường dịch văn bản. [Máy chủ](server/src/index.ts) đã có đường nhận ảnh riêng.                                           | Hai ảnh cùng tên nhưng khác chữ phải trả nội dung khác nhau.                                        |
| [Phần Windows](src-tauri/src/main.rs) mới tạo cửa sổ. Phím tắt và chọn vùng chỉ hiện trên giao diện.                                               | Kích hoạt được khi một ứng dụng khác đang có tiêu điểm.                                             |
| [Cài đặt](src/data.ts) bật lịch sử mặc định. [Kho dữ liệu](src/storage.ts) lưu tối đa 30 bản dịch dạng rõ trong localStorage.                      | Ngừng ghi dạng rõ trước khi dịch thật. Giữ nguyên dữ liệu cũ để chủ máy quyết định chuyển hoặc xóa. |
| Thiếu tệp khóa phụ thuộc và lịch sử Git tại thư mục này. Build gặp xung đột Vite/Vitest. [Cấu hình Tauri](src-tauri/tauri.conf.json) tắt đóng gói. | Dựng lại từ bản sao sạch. Giữ riêng MSI 0.1.0 chưa ký, chưa xác minh quan hệ với mã nguồn.          |

## 3. Công việc và điều kiện nghiệm thu

### 0.1.1 · Khôi phục bản chạy được

- [ ] **01.** Ghi nhận danh sách tệp, phiên bản công cụ và mã kiểm tra của MSI cũ. Tìm kho Git gốc nếu có. Lưu mốc nguồn có thể khôi phục trước khi sửa. Không ghi đè bộ cài hiện có.
- [ ] **02.** Thống nhất npm với quy trình CI, chọn bản Node LTS đã kiểm thử, lưu `package-lock.json` và `src-tauri/Cargo.lock`. Đồng bộ Vite, Vitest và plugin React. Kiểm tra TypeScript cho cả ứng dụng, cấu hình và máy chủ.
- [ ] **03.** Sửa thiết lập localStorage của môi trường test, kiểm thử bằng dữ liệu nhập mới và chờ đúng kết quả. Xử lý lỗi lint và định dạng riêng để dễ kiểm tra thay đổi logic. Bổ sung CI Windows và kiểm thử Rust.
- [ ] **04.** Bỏ bản dịch, độ trễ và nhãn ngôn ngữ điền sẵn. Hiện đúng trạng thái kết nối, chỉ dùng Mock khi đã chọn. Tắt hoặc ẩn tác vụ chưa hoạt động và giải thích ngắn gọn. Dùng phông chữ cục bộ cho chế độ mô phỏng.
- [ ] **05.** Ngừng ghi mới lịch sử dạng rõ, kể cả với cài đặt cũ. Giữ quyền xem hoặc xóa lịch sử cũ. Bỏ thông báo “đã lưu” khi không có thao tác lưu.

**Nghiệm thu.** Trên thư mục sạch, cài theo tệp khóa rồi chạy định dạng, lint, kiểm tra kiểu, test giao diện, build giao diện, build proxy, kiểm thử Rust và build Tauri. Mở được ứng dụng Windows. Mock chạy khi ngắt mạng. Chọn chế độ chưa cấu hình phải nhận được hướng dẫn. Dữ liệu cũ còn nguyên sau khi nâng cấp thử.

### 0.2.0 · Dịch văn bản thật trên Windows

- [x] **02.01.** Đã đối chiếu và khôi phục thử bản V0.1.1 gồm 53 tệp nguồn và EXE Windows. Thư mục dự phòng là `build/rollback/0.1.1-20261225-173651`. Báo cáo và công cụ khôi phục nằm trong `build/verification/02.01-0.1.1-20261225-173651`.
- [x] **02.02.** Tách phần điều phối khỏi `App.tsx`. Mock, Gemini Direct và Managed Proxy dùng chung [hợp đồng dịch chữ, ảnh, kiểm tra kết nối và hủy](ARCHITECTURE.md). Đã kiểm tra đồng bộ thiết lập và chính sách lưu lịch sử bằng hai trang cùng nguồn. Tại 02.02, Gemini Direct dùng cổng thử. Ảnh vẫn chỉ xem trước. Cửa sổ nổi thực tế thuộc 0.5.0.
- [x] **02.03.** Quản lý [khóa Gemini cá nhân](GEMINI_SETUP.md) qua hộp thoại Windows do Rust quản lý. Lưu vào Windows Credential Manager, kiểm tra trên máy, thay và xóa sau xác nhận. Giao diện chỉ nhận trạng thái và bốn ký tự cuối. Đã thử với dữ liệu giả trong mục riêng, kể cả sau khi mở lại. Mốc khôi phục trước khi sửa là `build/rollback/0.2.0-alpha.2-20261225-191406`. Chủ dự án đã duyệt alpha.3.
- [x] **02.04 · Tích hợp.** [Kết nối Gemini từ Rust](ARCHITECTURE.md) bằng khóa cá nhân trên Windows. Phân biệt kiểm tra cục bộ, kiểm tra quyền đọc thông tin model và dịch. Xác minh tên model, khả năng tạo nội dung và kết quả có cấu trúc. Tách lỗi khóa, quyền, mạng, thời gian chờ, dịch vụ và hạn mức. Google đã từ chối chuỗi thử không hợp lệ. Luồng thành công đã thử bằng máy chủ HTTPS riêng. Mốc quay lui là `build/rollback/0.2.0-alpha.3-20261226-080748`.
- [x] **02.04 · Nghiệm thu.** Chủ dự án xác nhận 02.04 PASS. Chưa có kết quả kiểm tra độc lập về quyền tạo nội dung hoặc chất lượng dịch bằng khóa hợp lệ. Tiếp tục báo riêng phần này trong đợt đối chiếu 0.2.0.
- [x] **02.05 · Hướng dẫn lần đầu.** [Thiết lập Việt và Anh](GEMINI_SETUP.md) cho hồ sơ mới. Cho vào Mock ngoại tuyến, chọn kết nối, thử Gemini hoặc proxy theo yêu cầu, chọn ngôn ngữ đích và văn phong, xem dữ liệu sẽ gửi. Mở lại từ Cài đặt. Đã thử nâng cấp, đóng giữa chừng, hủy kiểm tra, giữ lịch sử cũ và chặn ghi mới. Mốc quay lui là `build/rollback/0.2.0-alpha.4-20261226-102022`. Chủ dự án đã thử alpha.5.
- [x] **02.06 · Chọn mô hình và nhận diện nguồn.** [Chọn riêng Nhanh, Chất lượng và Hình ảnh](GEMINI_SETUP.md) cho Gemini BYOK. Kiểm tra từng mô hình trước khi lưu đồng thời ba lựa chọn. Giữ cấu hình khi hủy, lỗi hoặc phát hiện thay đổi từ cửa sổ khác. Tách chỉ dẫn và dữ liệu trong [hợp đồng chung](server/src/translation.json), kiểm tra ngôn ngữ, bản dịch và cảnh báo có mã. Khi nguồn chưa chắc chắn, cho chọn lại và chờ bấm dịch. Hình ảnh vẫn chỉ xem trước. Mốc quay lui là `build/rollback/0.2.0-alpha.5-20261226-115324`. Chủ dự án đã duyệt alpha.6.
- [x] **02.07 · Làm mới mô hình Gemini BYOK.** [Lấy danh sách từ Google](GEMINI_SETUP.md), lọc và nhóm theo thông tin gói, giữ lựa chọn khi làm mới và hỗ trợ tự cập nhật khi mở hộp thoại nếu người dùng bật. Kiểm tra quyền đọc riêng với dịch thử một câu cố định sau xác nhận. Đã thử thành công với máy chủ HTTPS riêng. Quyền dịch và hạn mức dự án thật chưa được xác minh. Mốc quay lui là `build/rollback/0.2.0-alpha.6-20261226-154134`. Chủ dự án đã duyệt tính năng alpha.7 và yêu cầu bổ sung nút Đóng, cải thiện tốc độ ở alpha.8.
- [x] **02.08 · Trình soạn thảo văn bản.** Hoàn thiện nút Dán, đổi chiều khi đã chọn nguồn, sao chép một hoặc hai cột, thay bản gốc, dịch lại và chỉ xem bản dịch. Tìm ngôn ngữ, ghim mục yêu thích và nhớ lựa chọn gần đây theo chế độ riêng tư.
- [x] **02.08 · Độ trễ và thử lại.** Giữ kết quả cũ trong khi cập nhật. Hủy yêu cầu từ giao diện đến bộ dịch, bỏ phản hồi đến muộn. Có thời hạn chờ và giới hạn thử lại khi mất mạng, máy chủ bận hoặc hết hạn mức tạm thời. Báo lỗi khóa, model và quota bằng ngôn ngữ giao diện. Tái sử dụng thông tin model trong 60 giây ở BYOK Nhanh, gắn với phiên bản khóa và model. Thử lại GET kiểm tra tối đa một lần với lỗi mạng, lỗi dịch vụ hoặc giới hạn tốc độ. Yêu cầu tạo bản dịch cần bấm dịch lại. Chủ dự án đã duyệt alpha.8, xác nhận nút Đóng hoạt động và dịch Nhanh đã cải thiện. Tốc độ thực tế vẫn thấp hơn kỳ vọng và cần đo riêng với model và dự án sử dụng thật.

**Nghiệm thu.** Đề xuất 12 câu mới chia đều cho Hàn → Việt, Anh → Việt và Việt → Hàn. Chạy cả hai chế độ để có 24 kết quả. Đối chiếu với bản dịch tham khảo, cho phép cách diễn đạt tương đương. Mỗi kết quả phải đúng ngôn ngữ đích và ý chính, giữ được số liệu, mã và thuật ngữ bắt buộc. Báo riêng câu chưa đạt. Thử mất mạng, sai khóa, hủy giữa chừng và hai yêu cầu trả kết quả ngược thứ tự. Sau khi khởi động lại, khóa đã lưu vẫn dùng được và khóa đã xóa không còn hiệu lực trong ứng dụng. Nếu chưa có khóa hoặc hạn mức, ghi rõ phần dịch thật chưa xác minh.

### 0.3.0 · Dịch nội dung ảnh

- [x] **03.01 · 0.3.0-alpha.1.** Nhận PNG, JPEG và WebP từ tệp, kéo thả hoặc dán. Kiểm tra định dạng thực, kích thước tệp và số điểm ảnh. Giữ giới hạn hiện tại 10 MB mỗi ảnh cho đợt thử đầu. Tính cả chi phí mã hóa khi đối chiếu với giới hạn máy chủ.
- [x] Xoay ảnh đúng chiều, giảm kích thước khi cần, loại siêu dữ liệu thừa và xem trước. Chỉ gửi sau khi người dùng xác nhận. Hàng đợi tối đa 5 ảnh, chạy tuần tự. Xử lý ảnh ngoài luồng giao diện và giải phóng dữ liệu tạm cả khi lỗi hoặc hủy.
- [x] Chuyển dữ liệu ảnh vào bộ dịch ảnh. Hiện văn bản đọc được, ngôn ngữ nguồn và bản dịch ngay tại trang ảnh. Sao chép toàn bộ hoặc từng khối. Khi một ảnh đã chạy ổn, thêm hàng đợi nhiều ảnh có giới hạn và thử lại từng ảnh.

**Nghiệm thu.** Thử ảnh cùng tên khác chữ, ảnh tiếng Hàn, ảnh nhiều dòng có mã linh kiện, ảnh xoay, ảnh không có chữ và ảnh vượt giới hạn. Đối chiếu chữ với bản gốc. Trước khi xác nhận phải có 0 lần gửi. Hủy xong không còn tệp tạm. Chỉ hiển thị chữ đè lên ảnh khi đã kiểm chứng được vị trí từng khối.

### 0.4.0 · Khoanh vùng màn hình và dịch ngay

- [x] **04.01.** Đăng ký `Ctrl+Shift+Q` toàn hệ thống khi ứng dụng đang chạy. Cài đặt cho đổi hoặc tắt phím, báo trùng và giữ phím cũ nếu đăng ký mới thất bại.
- [x] Kéo để khoanh hoặc chỉnh vùng. Nhấn Enter để xác nhận, Esc để hủy. Chụp riêng vùng đã xác nhận và nhận dạng chữ trên máy. Nhà cung cấp dịch chỉ nhận chữ OCR và các tùy chọn dịch.
- [x] Xem kết quả trong cửa sổ nổi hoặc cửa sổ chính. Có nút sao chép, mở trong cửa sổ chính, hủy khi đang dịch và thử lại khi có lỗi. Hai khung bên trang Dịch và Hình ảnh giãn theo chiều cao cửa sổ.

**Đã kiểm tra.** Trên EXE Windows x64, phím tắt mở lớp chọn khi cửa sổ khác có tiêu điểm. Chụp vùng mẫu 212 × 91, kiểm tra ảnh xem trước, OCR và kết quả mô phỏng đều chỉ có chữ trong vùng. Chuyển kết quả về cửa sổ chính giữ ảnh và văn bản. Nhấn Esc trước xác nhận không mở kết quả mới. Xem [báo cáo bàn giao](build/verification/04.01-0.4.0/REPORT.md).

**Còn kiểm tra khi có điều kiện.** Đo Gemini trực tiếp khi có lượt thử được cho phép. Thử vùng qua hai màn hình, màn hình phụ ở bên trái và các tỷ lệ 100%, 125%, 150%.

### 0.5.0 · Dịch nhanh trong lúc làm việc

- [x] Mở cửa sổ thu gọn độc lập. Chỉ lấy clipboard sau thao tác chủ động. Chọn nhanh ngôn ngữ, văn phong, chế độ dịch và luôn nổi. Ghi nhớ vị trí và đưa cửa sổ về vùng nhìn thấy khi tháo màn hình.
- [x] Menu khay hệ thống gồm mở ứng dụng, dịch clipboard, chụp vùng, bật riêng tư, cài đặt và thoát hẳn. Cho chọn đóng về khay, mở cửa sổ nhỏ lúc khởi động và khởi động cùng Windows. Mặc định không tự chạy nền.

**Chủ dự án đã nghiệm thu 0.5.0 ngày 28/12/2026.** Tiêu chí hồi quy cho các bản sau gồm các tình huống sau. Đổi clipboard khi ứng dụng ở khay không tạo yêu cầu. Chế độ riêng tư đồng bộ giữa các cửa sổ. Thoát hẳn giải phóng phím tắt và kết thúc tiến trình ứng dụng.

**Kiểm thử tự động.** 256 bài giao diện và logic, 12 bài proxy và 61 bài Rust đạt. Bỏ qua 1 bài mạng. Xem build/verification/05.01-0.5.0/REPORT.md.

### 0.5.1–0.5.x · Độ ổn định và nhà cung cấp tùy chỉnh

Ưu tiên từ 28/12/2026. [Audit và kế hoạch nghiệm thu](PROVIDER_AUDIT.md) · [Bản xem trước ngoại tuyến](PROVIDER_PREVIEW.html).

- [x] 0.5.1 Phân loại lỗi Gemini, đo từng bước, quản lý kết nối và giữ cấu hình cũ.
- [x] 0.5.2 Thêm nhiều máy chủ tương thích Chat Completions và dịch văn bản độc lập.
- [x] 0.5.3 Chọn lại dịch vụ khi lỗi, đồng bộ các cửa sổ, tích hợp OCR và khoanh vùng.
- [x] 0.5.4 Bổ sung chẩn đoán và mẫu kết nối cục bộ. Dán ảnh rồi bấm Dịch ngay một lần, thu gọn chữ gốc trong Hình ảnh và Màn hình.
- [x] 0.5.5 Cho thử một dịch vụ khác sau lỗi hoặc hủy ở bốn luồng dịch, dùng lại chữ OCR, hiển thị thời gian chờ và hỗ trợ phản hồi nhiều phần văn bản.
- [x] Ngày 29/12/2026, chủ dự án nghiệm thu tính năng 0.5.5 trên Windows và duyệt phát triển, đóng gói 0.5.6 để cải thiện tốc độ.
- [x] 0.5.6 Thêm thời gian dịch theo giai đoạn ở bốn luồng. Dùng lại kiểm tra hợp lệ của Gemini Nhanh trong 5 phút, kết nối tùy chỉnh theo hồ sơ và bộ đọc OCR trong tối đa 60 giây không hoạt động.
- [x] Ngày 29/12/2026, chủ dự án nghiệm thu [bản Windows 0.5.6](build/verification/05.08-0.5.6/REPORT.md). Mốc tiếp theo là 0.6.0 về lịch sử và quyền riêng tư.

### 0.6.0 · Lịch sử và quyền riêng tư

Đã bắt đầu ngày 29/12/2026, sau khi chủ dự án nghiệm thu 0.5.6. Bản sao đã đối chiếu 194 tệp ở `build/rollback/0.5.6-approved`.

- [x] Lưu lịch sử bằng SQLite có phiên bản dữ liệu. Dùng thư viện mã hóa có xác thực đã được kiểm chứng, lưu khóa riêng trong kho khóa Windows. Chỉ ghi khi người dùng chủ động bật. Nếu kho khóa lỗi, tạm dừng lưu và báo rõ.
- [x] Với dữ liệu 0.1.0, cho chọn giữ nguyên, chuyển sang kho mã hóa hoặc xóa sau xác nhận. Khi chuyển, sao lưu an toàn, đối chiếu số lượng và đọc lại từng mục trước khi đề nghị xóa bản cũ. Nếu lỗi, giữ bản gốc và cho phép chạy lại mà không nhân đôi.
- [x] Thêm tìm kiếm, lọc theo ngôn ngữ, loại đầu vào và văn phong, đánh dấu yêu thích, tải từng trang, xóa từng mục, theo khoảng ngày hoặc toàn bộ. Cho chọn giữ 1, 7, 30, 90 ngày hoặc vô thời hạn. Xuất dữ liệu sau xác nhận và cảnh báo nếu tệp xuất có thể đọc trực tiếp. Bổ sung tùy chọn khóa lịch sử.
- [x] Trang Quyền riêng tư giải thích nơi giữ khóa, dữ liệu gửi cho từng dịch vụ và cách xóa. Chế độ riêng tư ngăn ghi nội dung xuống đĩa, ảnh tạm, mục gần đây và thông báo hệ điều hành. Dịch trực tuyến vẫn gửi nội dung đã chọn tới dịch vụ. Tắt thu thập dữ liệu sử dụng theo mặc định.

**Kiểm thử thực hiện.** Chuyển 0, 1 và 30 mục giả lập, ngắt tiến trình giữa giao dịch rồi mở lại, đối chiếu từng mục và thử các thời hạn bằng đồng hồ kiểm thử. Quyền lưu bị thu hồi khi bật riêng tư, không ghi hồi tố và không tái sử dụng qua lần khởi động mới.

- [ ] Chủ dự án nghiệm thu [bản Windows 0.6.0](build/verification/06.01-0.6.0/REPORT.md). Kiểm thử tự động hộp thoại Win32 bị giới hạn bởi công cụ điều khiển Windows chưa khởi tạo được.

### 0.7.0 · Tệp, phụ đề và thuật ngữ

- [ ] **Văn phong.** Giữ các mẫu hiện có và thêm quy tắc “Giữ nguyên thuật ngữ”. Hỗ trợ bật/tắt, sắp xếp, đặt mặc định, nhân bản mẫu có sẵn trước khi sửa, xem trước, nhập và xuất JSON. Bổ sung cách xưng hô, từ nên dùng hoặc tránh, ví dụ, độ dài và định dạng.
- [ ] **Thuật ngữ.** Lọc theo cặp ngôn ngữ, cho tìm, bật/tắt, sửa hàng loạt, phát hiện trùng, nhập và xuất CSV/JSON. Quản lý danh sách không dịch. Chỉ chuyển các mục cần dùng dưới dạng dữ liệu có cấu trúc. Báo xung đột giữa quy tắc và văn phong.
- [ ] **Tệp.** Mở hoặc thả TXT, Markdown, SRT và VTT. Cảnh báo trước khi chia nhỏ, tách theo đoạn hoặc khối phụ đề, giữ ngữ cảnh và thứ tự. Báo tiến độ, cho hủy và thử lại riêng phần lỗi. Xuất thành tệp mới, có tùy chọn giới hạn chiều dài dòng phụ đề.
- [ ] **Chất lượng.** Bảo toàn mã, HTML cơ bản, Markdown, URL, email, đơn vị, số liệu, tên riêng và biến mẫu. Đối chiếu tự động và cảnh báo sai khác. Cho thêm ngữ cảnh. Bước kiểm tra nghĩa lần hai là tùy chọn có giới hạn chi phí.

**Nghiệm thu.** Dùng tệp thử có mã linh kiện, số đo, URL và biến mẫu. Đối chiếu 100% số khối, thứ tự, mã định danh và mốc thời gian SRT/VTT. Làm gián đoạn một đoạn rồi thử lại, các đoạn đã xong không được gửi lần nữa. Kiểm tra vòng xuất và nhập để bảo toàn văn phong, thuật ngữ và tiếng Việt có dấu.

### Nhánh Proxy · Cho người dùng dịch vụ chung

- [ ] Đồng bộ [cấu hình mẫu](.env.example) với cách nạp môi trường phía máy chủ. Tách cấu hình chạy thử và triển khai. Áp dụng đúng model ảnh, thời hạn chờ, giới hạn ảnh và yêu cầu. Tách tình trạng máy chủ đang chạy khỏi kết quả dịch thử thành công.
- [ ] Rust giữ token truy cập có thể thu hồi trong kho khóa hệ điều hành. Khóa Gemini của dịch vụ chỉ ở máy chủ. Triển khai HTTPS, giới hạn nguồn truy cập, hạn mức theo người dùng và giới hạn tần suất. Chuẩn hóa mã lỗi, thời gian chờ thử lại và mã yêu cầu.
- [ ] Đồng bộ hai đường `/v1/translate/text` và `/v1/translate/image` với kết quả của bản dùng khóa cá nhân. Giới hạn số lần thử lại ở một tầng. Không ghi khóa, token, nội dung, ảnh hoặc câu lệnh dịch vào nhật ký.

**Nghiệm thu.** Chạy cùng bộ mẫu văn bản và ảnh qua hai cách kết nối. Kiểm tra luồng đăng nhập, thu hồi quyền, hết hạn mức và hủy. Xác nhận giao diện chỉ báo thành công sau khi nhận đủ kết quả. Nếu chưa có môi trường dịch vụ thật, báo riêng phần đã chạy trên máy thử.

### 1.0.0-rc.1 · Nghiệm thu Windows

- [ ] Hoàn tất tiếng Việt và Anh qua `i18next`, giao diện sáng, tối và theo hệ thống. Kiểm tra bàn phím, focus, trình đọc màn hình, giảm chuyển động, trạng thái ngoại tuyến, đang xử lý và lỗi. Chỉ hiển thị kết quả từng phần nếu bộ dịch hỗ trợ và kiểm tra được kết quả cuối.
- [ ] Tách quyền theo cửa sổ Tauri, giới hạn dữ liệu qua giao tiếp giữa giao diện và Rust, xử lý tệp qua hộp thoại hệ điều hành. Bổ sung trang Giới thiệu và Chẩn đoán chỉ ghi thông số kỹ thuật. Cập nhật README, hướng dẫn Gemini, kiến trúc, kiểm thử, bảo mật và quyền riêng tư.
- [ ] Đo trên máy ghi rõ cấu hình. Mục tiêu cửa sổ chính xuất hiện khoảng 2 giây, giao diện phản hồi thao tác Dịch dưới 150 ms. Đo riêng thời gian đến khi có bản dịch, thời gian hiện lớp chọn vùng và bộ nhớ khi nghỉ. Ghi trung vị và phân vị 95 qua ít nhất 20 lần cho từng phép đo thời gian.
- [ ] Chạy CI đầy đủ và 20 tình huống đầu cuối ở mục 24.3 của [đặc tả gốc](Readme.txt). Thêm bài thử thực tế cho nhiều màn hình, khay hệ thống, chuyển dữ liệu và cài đặt. Ghi riêng kết quả dùng Mock, Gemini thật và proxy.
- [ ] Tạo biểu tượng, phiên bản, MSI thử có mã kiểm tra và ghi chú thay đổi. Thử cài mới trên máy sạch, nâng cấp từ bản thử đã xác minh, gỡ cài đặt và phục hồi cả ứng dụng lẫn dữ liệu. Lưu riêng bộ cài trước đó. Ghi rõ tình trạng chữ ký và chỉ bật cập nhật tự động khi có xác minh chữ ký.

**Nghiệm thu.** Có báo cáo theo từng hệ điều hành đã thử, kết quả từng luồng, lỗi còn mở và hướng dẫn quay lui. Không đánh dấu đạt khi mới chạy bằng Mock hoặc thiếu máy thử. Bản ứng viên dành cho kiểm thử nội bộ. Ký số và phát hành công khai là các quyết định riêng.

## 4. Cách theo dõi khi triển khai

1. Bắt đầu bằng năm việc ở 0.1.1. Mỗi bản thử dùng thư mục và dữ liệu thử riêng để tránh tác động lên bản đang dùng.
2. Mỗi thay đổi có kiểm thử tương ứng. Chạy lại định dạng, lint, kiểm tra kiểu, Vitest, kiểm thử Rust và build các thành phần liên quan. Kiểm tra các luồng đã đạt ở mốc trước.
3. Mỗi lần bàn giao ghi phiên bản, môi trường, kết quả đạt/chưa đạt/chưa kiểm tra, dữ liệu thử, cách quay lui và công việc còn lại. Chỉ đánh dấu ô khi có kết quả đối chiếu.
4. Nếu thiếu khóa hoặc quyền, tiếp tục bằng dữ liệu giả lập cho các phần độc lập. Không suy ra chất lượng dịch thật từ kết quả mô phỏng. Khi có nguy cơ mất dữ liệu, gửi nhầm nội dung hoặc chụp ngoài vùng chọn, dừng phát hành bản liên quan và sửa trước.

**Sau bản Windows.** Tách kế hoạch cho macOS rồi Linux theo thứ tự trong đặc tả. Dùng lại hợp đồng dịch và bộ mẫu, kiểm tra riêng kho khóa, quyền chụp, phím tắt, khay hệ thống và đóng gói từng nền tảng. Các mốc này nằm ngoài ước lượng Windows.

**Tài liệu đối chiếu.** [Đặc tả và tiêu chí nghiệm thu](Readme.txt) · [Kế hoạch ban đầu](IMPLEMENTATION_PLAN.md) · [Quy tắc dự án](agent.md) · [Hướng dẫn kiểm thử hiện có](TESTING.md).

## Triển khai v0.7.0 ngày 29/12/2026

Anh Tony đã nghiệm thu v0.6.0 trong hội thoại và duyệt triển khai v0.7.0. Chi tiết tiến độ tại [kế hoạch v0.7.0](V0.7.0_PLAN.md). Bản sao 210 tệp nguồn v0.6.0 đã đối chiếu ở build/rollback/0.6.0-approved. Các ô nghiệm thu v0.7.0 chỉ hoàn tất sau khi chủ dự án duyệt.
