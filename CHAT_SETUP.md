# Dịch qua máy chủ tùy chỉnh · v0.5.6

1. Mở Cài đặt → Nhà cung cấp dịch vụ → Thêm kết nối. Đặt tên riêng và nhập địa chỉ API gốc, gồm cả tiền tố nếu có, ví dụ `https://example.org/v1`. Thay địa chỉ ví dụ bằng máy chủ anh tin cậy. Không thêm /chat/completions hoặc /models. Không nhập bí mật vào các trường cấu hình.
2. Nhập mã mô hình nhanh hoặc để trống và lưu trước. Sau khi lưu, dùng Nhập khóa trong Windows nếu máy chủ cần Bearer. Xác nhận đúng đích trong hộp thoại. HTTP chỉ dùng cho localhost, 127.0.0.1 và [::1] không khóa. Máy khác cần HTTPS với chứng chỉ được ứng dụng tin cậy.
3. Kiểm tra và lấy mô hình gọi GET /models. Khi máy chủ không hỗ trợ, nhập mã trực tiếp. Dấu chấm, / và : được phép. Để trống mô hình chất lượng để dùng chung mô hình nhanh. Lưu lại sau khi sửa.
4. Dịch thử hiển thị máy chủ và mô hình trước khi gửi câu mẫu Hello! bằng POST /chat/completions. Có thể tính phí. Chọn làm mặc định để dùng trong cửa sổ dịch văn bản chính. Nhanh và Chất lượng dùng mô hình tương ứng. Nội dung, phong cách và các cặp thuật ngữ đi đến máy chủ đã chọn. Chế độ riêng tư không ẩn nội dung khỏi nhà cung cấp.
5. Hủy ngừng chờ và bỏ kết quả muộn. Máy chủ có thể đã nhận và tính phí yêu cầu. Ứng dụng không tự gửi lại hoặc đổi nhà cung cấp.

## Đổi dịch vụ và kiểm tra nội dung gửi đi

- Bấm tên dịch vụ ở thanh trên cùng để đổi mặc định. Dịch nhanh và Màn hình theo lựa chọn này. Bản nháp văn bản vẫn còn. Đổi dịch vụ không tự dịch lại.
- Khi có lỗi hoặc vừa bấm **Hủy** trong lúc chờ dịch, chọn **Thử bằng dịch vụ khác**. Kiểm tra đích nhận rồi xác nhận. Dịch vụ vừa thất bại hoặc bị hủy sẽ bị vô hiệu hóa trong danh sách. Nếu dịch vụ thứ hai cũng gặp lỗi, bạn có thể chọn lại dịch vụ đầu tiên. Lựa chọn chỉ áp dụng cho lần thử này. Dịch vụ đã nhận yêu cầu vẫn có thể tính phí.
- Sau 12 giây chờ dịch, ứng dụng hiện thời gian đã chờ. Nếu máy chủ trả HTTP 429 hoặc 503 kèm số giây hợp lệ trong `Retry-After`, đồng hồ đếm ngược đến lúc có thể thử lại. Khi hết giờ, bạn quyết định có gửi lại hay không.
- **Dịch nhanh** dùng cấu hình đã lưu. Nhập chữ rồi nhấn Ctrl+Enter hoặc chủ động chọn dịch clipboard. Thử dịch vụ khác dùng lại chữ trong ô văn bản gốc. Ứng dụng không đọc lại clipboard. **Mở trong cửa sổ chính** chuyển cả bản dịch cùng tên dịch vụ đã trả kết quả.
- **Hình ảnh** với máy chủ tùy chỉnh cho phép dán bằng **Ctrl+V** hoặc nút **Dán**, kéo thả hoặc chọn tệp. Bấm **Dịch ngay** một lần để ứng dụng đọc chữ trên máy và dịch ảnh đang chọn. Máy chủ chỉ nhận văn bản kèm tùy chọn dịch, văn phong và thuật ngữ. Ảnh không rời máy. Khi bấm **Dịch lại**, ứng dụng dùng lại chữ đã đọc nếu ngôn ngữ nguồn vẫn giữ nguyên.
- **Màn hình** dùng phím tắt đã đặt hoặc nút khoanh vùng. Nhấn Enter để xác nhận vùng và gửi chữ OCR đến dịch vụ mặc định. Esc để hủy trước khi gửi. Từ cửa sổ nổi, mở kết quả trong cửa sổ chính để chọn dịch vụ khác. Thử lại với cùng ngôn ngữ nguồn sẽ dùng lại chữ đã đọc. Đổi dịch vụ mặc định sẽ xóa vùng cũ.
- Trong **Hình ảnh** và **Màn hình**, nút đổi dịch vụ chỉ có khi đã đọc được chữ hợp lệ cho ngôn ngữ nguồn hiện tại. Hủy lúc đọc ảnh sẽ dừng trước bước gửi đi. Đổi dịch vụ cho một lần dịch cần xác nhận đích mới. Dịch ảnh thông thường vẫn chỉ cần một lần bấm.
- **Chữ đọc từ ảnh** mặc định thu gọn trong Hình ảnh và Dịch màn hình. Bấm vào tiêu đề để xem hoặc sao chép chữ gốc.
- Nếu thiếu kết nối, hãy kiểm tra mô hình nhanh và lưu lại trong Cài đặt. Không có dịch vụ dự phòng tự động.

## Xem thời gian dịch

Sau khi dịch thành công ở Văn bản, Dịch nhanh, Hình ảnh hoặc Màn hình, bấm vào số thời gian cạnh kết quả. Nếu đang dùng cửa sổ nổi Màn hình, mở kết quả trong cửa sổ chính. **Thời gian dịch** cho biết thời gian chuẩn bị, đọc chữ trên máy nếu có, chờ phản hồi đầu tiên và xử lý kết quả. Với dịch vụ không cung cấp đủ số đo, ứng dụng gộp phần chờ và nhận kết quả vào **Yêu cầu dịch**. Xem số đo không gửi lại yêu cầu.

**Chờ phản hồi đầu tiên** tính đến khi nhận tiêu đề HTTP, gồm cả kết nối mạng và chờ máy chủ. Bản dịch xuất hiện khi ứng dụng nhận và kiểm tra xong kết quả. Ứng dụng có thể dùng lại kết nối mạng khi hồ sơ, phiên bản cấu hình, phiên bản khóa và địa chỉ vẫn khớp. Mỗi lần gửi đều kiểm tra khóa riêng.

## Mẫu và chẩn đoán

Máy chủ tương thích có thể trả lời trong `choices[0].message.content` bằng một chuỗi hoặc một mảng các phần `type: "text"`. Ứng dụng ghép chữ theo đúng thứ tự. Phản hồi bị ngắt, từ chối, chứa lệnh gọi công cụ hoặc trộn dữ liệu khác sẽ bị loại bỏ.

Khi thêm kết nối, hai mẫu cục bộ điền địa chỉ HTTP trên máy này ở cổng 1234 hoặc 11434 với tiền tố /v1. Chỉ chọn khi có máy chủ tương thích đang chạy ở cổng tương ứng. Mẫu không cài máy chủ, không tự lưu và không tự gửi yêu cầu. Với dịch vụ từ xa, nhập địa chỉ HTTPS đã được nhà cung cấp xác nhận.

Sau khi tải danh sách mô hình, thử dịch hoặc dịch chữ, mở **Chẩn đoán kết nối gần nhất** trong hồ sơ tương ứng. Mã HTTP, thời gian, loại thao tác và mã yêu cầu rút gọn chỉ ở trong bộ nhớ của cửa sổ hiện tại. Dùng **Xóa chẩn đoán** để xóa thông tin này. Khi có lỗi 429 hoặc 503 và máy chủ đề nghị chờ từ 1 đến 86.400 giây, ứng dụng hiển thị số giây đó. Không tự gửi lại. Danh sách mô hình trống vẫn cho phép nhập mã thủ công.

## Lưu trữ và quay lui

Tối đa 32 hồ sơ. Tên, địa chỉ và mã mô hình nằm trong chat-profiles-v1.json thuộc thư mục dữ liệu cục bộ của ứng dụng. Windows Credential Manager giữ khóa riêng theo mã hồ sơ và địa chỉ. Đổi địa chỉ đã gắn khóa sẽ yêu cầu xác nhận và xóa khóa cũ. Nhân bản không sao chép khóa. Chọn mặc định khác trước khi xóa hồ sơ. Nếu không thể lưu sau khi xóa khóa, tải lại và nhập lại khóa khi cần.

Để quay lại v0.5.5, thoát hẳn từ khay hệ thống rồi mở EXE của bản đã lưu. Khi cần quay lại v0.5.1, chọn một dịch vụ tích hợp trước khi thoát vì bản đó chưa đọc được hồ sơ tùy chỉnh. Khi trở lại v0.5.6, kiểm tra tên dịch vụ trước khi dịch.

## Kiểm thử cục bộ

Chạy `npm run check`, sau đó trong src-tauri chạy `cargo fmt --check`, `cargo test --locked` và `cargo clippy --locked --all-targets -- -D warnings`. Tại thư mục gốc chạy `node scripts/chat-fixture.cjs` với OpenSSL để thử hai máy chủ cục bộ và chứng chỉ tạm. Không cài chứng chỉ vào Windows và không dùng khóa cá nhân.
