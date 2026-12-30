# Quick Translate · Lộ trình sau v0.5.5

**Ngày 29/12/2026, anh Tony đã nghiệm thu tính năng v0.5.5.** Nhánh nhà cung cấp đã đạt yêu cầu về tính năng. Anh Tony đã nghiệm thu [bản v0.5.6](build/verification/05.08-0.5.6/REPORT.md) và duyệt phát triển v0.6.0 ngày 29/12/2026.

[Bản đã nghiệm thu](build/verification/05.07-0.5.5/REPORT.md) · [Kết quả xác minh gói](build/verification/05.07-0.5.5/checks/release-verification.json) · [Mốc nguồn khôi phục](build/rollback/0.5.5-approved/) · [Kế hoạch gốc và tiêu chí nghiệm thu](DEVELOPMENT_ROADMAP.md)

## Các mốc tiếp theo

| Mốc                                       | Người dùng sẽ làm được gì                                                                                                                                                                                                     |  Ước lượng gốc |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------: |
| **v0.6.0 · Lịch sử và quyền riêng tư**    | Chủ động bật lưu lịch sử mã hóa trên máy. Tìm theo từ khóa, lọc, đánh dấu yêu thích, khóa lịch sử, xuất và xóa theo mục hoặc theo ngày. Chọn tự xóa sau 1, 7, 30, 90 ngày hoặc giữ vô thời hạn. Chế độ riêng tư ngăn ghi mới. | 6–10 ngày công |
| **v0.7.0 · Tệp, phụ đề và thuật ngữ**     | Dịch TXT, Markdown, SRT và VTT. Giữ thứ tự, mốc thời gian, mã và số liệu. Theo dõi tiến độ, hủy, dịch lại riêng đoạn lỗi, xuất tệp mới. Quản lý văn phong, thuật ngữ, danh sách từ giữ nguyên và quy tắc xưng hô.             | 7–12 ngày công |
| **Proxy dùng chung · Nhánh riêng**        | Dùng dịch vụ có đăng nhập, thu hồi quyền và hạn mức từng người. Khóa dịch vụ nằm trên máy chủ. Đồng bộ dịch chữ và ảnh. Bản dùng khóa cá nhân vẫn độc lập.                                                                    |  4–8 ngày công |
| **v1.0.0-rc.1 · Bản thử cài đặt Windows** | Hoàn thiện giao diện Việt và Anh, sáng và tối, bàn phím và khả năng tiếp cận. Kiểm tra hiệu năng, nhiều màn hình, phím tắt, khay và quyền truy cập. Bàn giao bộ cài MSI, thử nâng cấp, gỡ cài và khôi phục.                   |  5–9 ngày công |
| **Sau Windows**                           | Xem xét ký số và phát hành chính thức. Lập kế hoạch riêng cho macOS, sau đó Linux.                                                                                                                                            | Chưa ước lượng |

Các ước lượng tính theo ngày công, chưa ấn định lịch phát hành. Nhánh Proxy chưa có số phiên bản riêng. v0.8.0 bổ sung [OCR tự động đa ngôn ngữ](OCR_UPGRADE_PLAN.md), đã được hoàn thiện qua v0.8.4 và chủ dự án nghiệm thu. Đang triển khai v1.0.0-rc.1 theo hướng dẫn WINDOWS_RC.md. Chưa định nghĩa v0.9.0.

### Điểm cần giữ khi sang v0.6.0

- Lịch sử mới mặc định tắt. Nếu bật, lưu trên SQLite với nội dung được mã hóa và khóa riêng trong kho khóa Windows. Khi kho khóa lỗi, dừng ghi và thông báo cho người dùng.
- Với lịch sử cũ, cho chọn giữ nguyên, chuyển sang kho mã hóa hoặc xóa. Kiểm tra đọc lại từng mục trước khi đề nghị xóa dữ liệu gốc. Thử ngắt giữa chừng và chạy lại với 0, 1 và 30 mục mẫu.
- Bật riêng tư trước hoặc trong khi dịch phải tạo **0 mục mới**, cả sau khi mở lại. Tắt riêng tư không tự ghi lại nội dung đã dịch trước đó. Dịch trực tuyến vẫn gửi dữ liệu cần dịch đến dịch vụ đã chọn.

## Cải thiện tốc độ dịch

**Có thể thử ngay trên v0.5.5.** Với câu ngắn, chọn **Nhanh**. Sau một lần dịch chậm ở cửa sổ chính, mở **Cài đặt → Nhà cung cấp dịch vụ → Gemini BYOK → Chẩn đoán Gemini gần nhất** trong cùng cửa sổ. Xem trước khi bấm kiểm tra kết nối để giữ số đo của lượt dịch đó.

| Quan sát                                          | Hướng xử lý                                                                                                                                                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Kiểm tra và chuẩn bị** chiếm phần lớn thời gian | Xem số lượt kiểm tra qua mạng. So sánh lần đầu với lần dịch tiếp theo trong 60 giây ở cùng cửa sổ, cùng khóa và mô hình. Chế độ Nhanh đã dùng lại thông tin mô hình hợp lệ trong khoảng này. Chế độ Chất lượng kiểm tra lại từng lần.                        |
| **Yêu cầu dịch** chiếm phần lớn thời gian         | Khoảng này bao gồm truyền qua mạng và chờ mô hình trả lời. So sánh mô hình trên cùng nhóm câu ngắn, dài và các cặp ngôn ngữ cần dùng. Kiểm tra cả chất lượng, lỗi và hạn mức. Chưa thể tách phần mạng khỏi thời gian xử lý của máy chủ bằng hai con số trên. |
| Chỉ chậm khi dùng dịch vụ tùy chỉnh               | Mở **Chẩn đoán kết nối gần nhất** trong hồ sơ đó. Hiện có thời gian tổng của thao tác. Cần đo thêm thời gian thiết lập kết nối và chờ phản hồi trước khi quyết định thay đổi.                                                                                |
| Chỉ chậm ở Hình ảnh hoặc Màn hình                 | Tách thời gian chuẩn bị ảnh, đọc chữ trên máy và yêu cầu dịch chữ. Thử giữ bộ đọc sẵn sàng trong thời gian ngắn khi đọc liên tiếp cùng ngôn ngữ.                                                                                                             |

### Kết quả đo cục bộ ngày 29/12/2026

Đo trong Edge chạy nền bằng tài nguyên trích từ EXE v0.5.5. Dùng câu và ảnh tổng hợp. Không sử dụng khóa cá nhân, clipboard thật hay dịch vụ trực tuyến. Các số dưới đây chỉ mô tả từng phần được đo.

| Tình huống                                           | Trung vị | 95% số lượt không vượt quá |
| ---------------------------------------------------- | -------: | -------------------------: |
| Giao diện cửa sổ chính, Gemini mô phỏng              |   3,1 ms |                     3,8 ms |
| Giao diện cửa sổ chính, kết nối tùy chỉnh mô phỏng   |   1,6 ms |                     1,9 ms |
| Giao diện Dịch nhanh, Gemini mô phỏng                |   1,8 ms |                     2,3 ms |
| Giao diện Dịch nhanh, kết nối tùy chỉnh mô phỏng     |   1,7 ms |                     2,0 ms |
| Đọc ảnh chữ Anh, chọn Tự động, khởi tạo bộ đọc mới   | 145,9 ms |                   362,4 ms |
| Cùng nhóm ảnh chữ Anh, dùng lại bộ đọc               |  33,4 ms |                    48,4 ms |
| Đọc ảnh chữ Hàn, chọn tiếng Hàn, khởi tạo bộ đọc mới | 138,1 ms |                   164,9 ms |
| Cùng nhóm ảnh chữ Hàn, dùng lại bộ đọc               |  32,1 ms |                    41,1 ms |

- **Văn bản** gồm 20 lượt đo sau một lượt làm nóng cho mỗi tình huống. Đo từ khi bấm đến lúc gọi dịch và từ khi nhận kết quả đến lúc nội dung giao diện được cập nhật. Loại thời gian chờ giả lập. Chưa đo Rust, giao tiếp Windows thật, thời gian vẽ lên màn hình, mạng và dịch vụ. [Số liệu văn bản](build/verification/05.07-0.5.5/checks/text-latency.log).
- **Đọc ảnh** gồm hai nhóm, mỗi nhóm có 20 cặp phép đo. Mỗi ảnh 850 × 260 có một dòng và dãy số thay đổi. Đảo thứ tự hai cách đọc giữa các lượt. Cả 40 cặp đều khớp với mẫu khi bỏ qua khoảng trắng và khác biệt chữ hoa, chữ thường. Dùng lại bộ đọc đã khởi tạo giảm khoảng 0,1 giây mỗi lượt sau trên mẫu này. Lần đầu vẫn cần tải bộ đọc. [Số liệu đọc ảnh](build/verification/05.07-0.5.5/checks/ocr-latency.json).

### v0.5.6 · Cải thiện tốc độ và xem thời gian dịch

- Bấm số thời gian cạnh kết quả để xem thời lượng của từng giai đoạn. Khi có số đo **Chờ phản hồi đầu tiên**, khoảng này tính đến tiêu đề HTTP và bao gồm cả kết nối mạng lẫn thời gian chờ máy chủ. Ứng dụng vẫn nhận đủ bản dịch rồi mới hiện kết quả.
- Gemini Nhanh có thể dùng lại một lần kiểm tra hợp lệ trong tối đa 5 phút. Mỗi lượt vẫn kiểm tra phiên bản khóa và cần quyền riêng cho một lần gửi. Kết nối tùy chỉnh có thể tái sử dụng kết nối cùng hồ sơ, phiên bản cấu hình, phiên bản khóa và địa chỉ.
- Hình ảnh và Màn hình giữ bộ đọc riêng trong tối đa 60 giây không hoạt động. Phiên riêng tư giải phóng bộ đọc sau mỗi lần đọc. Đổi ngôn ngữ nguồn, lỗi hoặc hủy khi đọc cũng giải phóng bộ đọc.
- [Báo cáo v0.5.6](build/verification/05.08-0.5.6/REPORT.md) đối chiếu cùng mẫu trên các bản đóng gói. Tốc độ trên dịch vụ trực tuyến còn phụ thuộc kết nối, mô hình và máy chủ. Chưa có phép đo dịch trực tuyến trong đợt này.

## Cập nhật ngày 29/12/2026

Anh Tony đã nghiệm thu v0.6.0 và cho phép phát triển v0.7.0 — Dịch tài liệu, phụ đề và thuật ngữ nâng cao. Theo dõi tại [kế hoạch triển khai](V0.7.0_PLAN.md).
