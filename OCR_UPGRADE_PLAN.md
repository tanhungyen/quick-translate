# Kế hoạch nâng cấp OCR tự động — dự kiến 0.8.0

Trạng thái: đã tạo bản Windows 0.8.0 để dùng thử ngày 29/12/2026, chờ chủ dự án nghiệm thu. [Báo cáo, kết quả OCR và giới hạn](build/verification/08.01-0.8.0/REPORT.md). Giữ nguyên bản 0.7.2 để quay lui.

Đã đo 110 ảnh sạch và 30 ảnh khó với mô hình OCR thật. Nạp tất cả đơn thuần chưa đạt với Nhật/Hàn/Trung; phương án thử lại bố cục và thu hẹp mô hình đạt CER trung bình dưới 5% cho từng tiếng trên bộ mẫu tổng hợp. Có ảnh riêng lẻ còn sai nhiều. Chưa hoàn tất đo RAM toàn bộ EXE, máy ít RAM và bộ ảnh chụp thực tế đủ đa dạng, nên chưa coi đây là nghiệm thu đầy đủ các mục tiêu dưới đây.

## Mục tiêu và trải nghiệm

- Chọn Tự động để đọc ảnh hoặc vùng màn hình chứa Việt, Anh, Nhật, Hàn, Trung, Pháp, Đức, Tây Ban Nha, Ý, Bồ Đào Nha hoặc Thái. Trung gồm giản thể và phồn thể.
- Giữ một luồng thao tác: chọn/chụp ảnh → OCR → dịch. Không thêm hộp thoại xác nhận hay bước chọn nhóm ngôn ngữ.
- OCR xử lý trên máy. Chữ sau OCR vẫn đi đến dịch vụ dịch đang chọn theo luồng hiện có.
- Giữ lựa chọn ngôn ngữ nguồn thủ công để xử lý trường hợp khó.

## Hiện trạng trước triển khai

- `src/infrastructure/ocrEngine.ts`: Tự động nạp `vie+eng`; đã có ánh xạ cho đủ 11 tiếng khi chọn thủ công.
- `public/ocr/data`: có 12 mô hình, gồm `chi_sim` và `chi_tra`; chưa cần bổ sung mô hình để thử OCR đa ngôn ngữ.
- `src/infrastructure/imageOcr.ts`: dùng LSTM, giới hạn mỗi lần đọc 30 giây, hiện chỉ trả chuỗi chữ và bỏ thông tin confidence.
- `src/application/ocrSession.ts`: tái sử dụng worker theo phiên tối đa 60 giây nhàn rỗi; chế độ riêng tư, lỗi và hủy đọc sẽ giải phóng worker.
- Ảnh và màn hình cùng dùng `createImageReader`; cần sửa ở lớp dùng chung để hai luồng đồng nhất.
- Tài liệu API đi kèm Tesseract.js ghi rõ `worker.detect` là phát hiện hướng/hệ chữ và cần Legacy core/language data. Cấu hình LSTM hiện tại chưa sẵn sàng cho phương án này.

## 1. Lập bộ mẫu và đo bản hiện tại

- Tối thiểu 10 ảnh có chữ chuẩn đối chiếu cho mỗi tiếng: tổng 110 mẫu; cân bằng đoạn ngắn, đoạn dài, chữ nhỏ và dấu.
- Thêm tối thiểu 30 mẫu khó: trộn ngôn ngữ, Nhật/Trung có chữ Hán giống nhau, Trung giản/phồn, ảnh mờ, xoay, nền tối, không có chữ, số/mã/URL.
- Dùng nội dung tự tạo hoặc được phép dùng; không đưa tài liệu cá nhân vào bộ mẫu.
- Ghi tỷ lệ lỗi ký tự (CER), thời gian khởi tạo, thời gian đọc khi đã nạp mô hình, RAM đỉnh và số lần hết hạn. Ghi cấu hình máy và kích thước ảnh để so sánh được.
- Báo cáo riêng từng tiếng; không dùng điểm trung bình chung để che kết quả kém. CER giữ nguyên dấu và nội dung, chỉ chuẩn hóa Unicode và quy tắc xuống dòng đã thống nhất.

## 2. Thử nghiệm để chốt thuật toán

Thử phương án nhỏ nhất trước: Tự động nạp toàn bộ mô hình hiện có. Đo với cùng bộ mẫu, so với Việt–Anh tự động hiện tại và chọn đúng ngôn ngữ thủ công. Nếu đạt tiêu chí thì dùng phương án này, không xây thêm bộ chọn mô hình.

Nếu nạp toàn bộ chậm, tốn RAM hoặc nhận sai nhiều, thử chọn nhóm mô hình:

- Phân nhóm Latin, Hàn, Thái, Nhật/Trung; cần đánh giá riêng ảnh ngắn, chữ Hán và ảnh trộn hệ chữ.
- Thử tính khả thi của phát hiện hệ chữ trước khi quyết định dùng OSD. Nếu cần Legacy core hoặc mô hình mới, ghi rõ dung lượng, giấy phép và hiệu quả đo được. Không mặc định OSD có thể phân biệt đủ 11 tiếng.
- Đọc bằng nhóm phù hợp; chỉ thử thêm nhóm khi có bằng chứng kết quả kém. Giới hạn số lượt thử và dùng chung ngân sách thời gian 30 giây, không nhân 30 giây cho mỗi nhóm.
- Confidence chỉ là tín hiệu tham khảo; hiệu chỉnh bằng bộ mẫu, không coi là xác suất đúng hay so sánh các mô hình chỉ bằng confidence. Không dùng bản dịch AI để đoán lại chữ gốc.
- Nếu không có cách chọn nhóm đủ tin cậy, báo rõ giới hạn trong kết quả thử nghiệm và giữ lựa chọn thủ công; không tuyên bố tự động đủ 11 tiếng đã đạt.

Đầu ra bước này: bảng so sánh chất lượng/tốc độ/RAM và một lựa chọn thuật toán có bằng chứng. Chỉ triển khai chính thức sau khi đạt tiêu chí.

## 3. Tích hợp vào app

- `ocrEngine.ts`: cấu hình mô hình tự động theo phương án đã đo; giữ nhánh chọn ngôn ngữ cụ thể.
- `imageOcr.ts`: điều phối nhận diện, thời hạn chung, hủy tác vụ và giải phóng worker; chỉ mở rộng kết quả trả về nếu thuật toán thực sự cần.
- `ocrSession.ts`: tái sử dụng worker phù hợp với mô hình đã nạp; kiểm tra đổi ảnh, đổi nguồn và chế độ riêng tư. Không lưu ảnh hoặc chữ vào bộ nhớ đệm mới.
- `ImageView.tsx` và `application/translateRegion.ts`: dùng chung hành vi OCR mới; giữ sửa chữ, dịch lại và xử lý lỗi hiện có.
- i18n/hướng dẫn: chỉ cập nhật thông báo đang đọc hoặc lỗi khi cần; không thêm trang cài đặt.
- Duy trì kiểm tra ảnh đầu vào, giới hạn chữ, hủy, lỗi và ranh giới gửi dữ liệu đến dịch vụ dịch. Không ghi ảnh/chữ vào log hiệu năng.

## 4. Kiểm thử và điều kiện phát hành

Các ngưỡng dưới đây là mục tiêu đề xuất, chưa phải cam kết hiệu năng. Chốt cấu hình máy tham chiếu trước khi đo.

- Mỗi tiếng có ít nhất 10 mẫu sạch; mục tiêu CER trung bình từng tiếng ≤ 5%, đồng thời công bố lỗi theo từng mẫu và kết quả so với chọn nguồn thủ công.
- Việt/Anh: CER không tăng quá 1 điểm phần trăm so với bản hiện tại trên cùng bộ mẫu.
- Tốc độ: mục tiêu p95 đọc khi đã nạp mô hình ≤ 10 giây trên ảnh tham chiếu; toàn bộ một tác vụ, kể cả khởi tạo và thử lại, vẫn có thời hạn 30 giây. Đo riêng lần đầu và lần đọc tiếp theo.
- Đo RAM và thời gian khởi tạo so với bản cũ; chốt ngân sách RAM dựa trên máy tham chiếu trước khi quyết định thuật toán. Không khởi tạo 11 worker song song.
- Mẫu khó: công bố riêng chất lượng và giới hạn; ảnh trắng không được tạo chữ giả rồi tự gửi dịch.
- Kiểm tra Hủy, timeout, đổi nguồn, đóng cửa sổ, đọc liên tiếp và chế độ riêng tư: không treo hoặc giữ worker ngoài vòng đời.
- Test đơn vị dùng worker giả kiểm tra chọn mô hình/vòng đời; kiểm thử chất lượng dùng mô hình OCR thật. Kiểm tra cả ảnh và vùng màn hình với Mock dịch để tách lỗi OCR khỏi dịch vụ.
- Chạy lint, TypeScript, frontend tests, build; kiểm tra phiên bản native và kiểm thử liên quan nếu thay cấu hình native/tài nguyên.

## 5. Đóng gói và bàn giao

- Dự kiến phiên bản 0.8.0 sau khi đạt tiêu chí; giữ bản 0.7.2 để quay lại.
- Kiểm tra tài nguyên OCR được nhúng đầy đủ, OCR không tải mạng và bản portable đọc được ảnh khi ngoại tuyến.
- Tạo EXE, ZIP, SHA256, kiểm tra giải nén/khởi động và báo cáo kết quả đủ 11 tiếng kèm giới hạn còn lại.
- Nếu không đạt mục tiêu, bàn giao báo cáo thử nghiệm và nguyên nhân; chưa thay bản phát hành đang dùng.

## Phạm vi chưa làm

Chưa bao gồm OCR chữ viết tay, tái tạo bảng/bố cục tài liệu, PDF nhiều trang hoặc tự sửa chữ bằng dịch vụ đám mây. Không cam kết tự nhận diện đúng mọi ảnh, đặc biệt ảnh quá ít chữ, mờ hoặc trộn nhiều ngôn ngữ.
