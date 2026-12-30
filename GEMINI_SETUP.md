# Thiết lập Quick Translate 0.3.0-alpha.4

## Lần đầu sử dụng

Nếu đã dùng alpha.6 trên cùng hồ sơ Windows, ứng dụng mở thẳng trang dịch. Chọn **Cài đặt → Hướng dẫn thiết lập** để xem lại. Không cần xóa dữ liệu hoặc nhập lại khóa đã lưu.

1. Chọn **Tiếng Việt** hoặc **English**. Nếu muốn thử ngay khi chưa có khóa, chọn **Dùng thử Mock**. Với đích tiếng Việt, nhập **hello**, bấm **Dịch ngay** và kiểm tra nhãn **Kết quả mô phỏng** bên cạnh **xin chào**. Mô phỏng chỉ có một số câu mẫu.
2. Chọn **Tiếp tục** để xem ba cách kết nối. **Gemini BYOK** dùng khóa của bạn qua hộp thoại Windows. **Managed Proxy** dùng máy chủ đã cấu hình. **Mô phỏng (Mock)** chạy trên máy. Chỉ bấm **Thử kết nối** nếu bạn muốn kiểm tra dịch vụ. Gemini kiểm tra thông tin mô hình. Proxy chỉ kiểm tra trạng thái máy chủ. Cả hai đều không gửi nội dung dịch khi thử. Có thể quay lại hoặc đổi lựa chọn trong lúc chờ.
3. Chọn **Ngôn ngữ đích** và **Văn phong**. Với Gemini hoặc proxy, bấm **Xem văn phong và thuật ngữ** để đọc tên và hướng dẫn gốc của văn phong, tùy chọn giữ định dạng và tất cả cặp thuật ngữ sẽ đi kèm mỗi yêu cầu. Nếu cần sửa, vào trang **Văn phong** trước khi dịch. Chọn **Hoàn tất** để áp dụng và vào trang dịch. Thao tác này không tự dịch và không bật lưu lịch sử.

Khi mở lại, **Đóng hướng dẫn** hoặc **Esc** bỏ thay đổi tùy chọn chưa hoàn tất. Khóa lưu hoặc thay trong hộp thoại Windows có hiệu lực ngay khi xác nhận. Đóng hướng dẫn không khôi phục khóa trước đó. Nếu chưa hoàn tất lần đầu và đóng ứng dụng, hướng dẫn sẽ hiện lại. Khi máy không lưu được tùy chọn, ứng dụng báo rõ và vẫn cho dùng trong phiên hiện tại.

## Khóa cá nhân trên Windows

Mở **Quick Translate** trên Windows, vào **Cài đặt → Nhà cung cấp → Gemini BYOK**. Mặc định ứng dụng dùng Gemini 3.6 Flash qua Rust. Không cần chạy Node.js hay máy chủ proxy. Muốn thử ngoại tuyến, chọn **Mô phỏng**. Trình duyệt không nhận khóa cá nhân.

1. Chọn **Nhập khóa**. Chỉ nhập khóa vào hộp thoại Windows **Quick Translate · Nhập khóa API Gemini**, sau đó chọn **Lưu khóa**. Không gửi khóa qua chat, đưa vào nội dung dịch, tệp cấu hình, ảnh chụp hoặc biến môi trường giao diện.
2. Xem **Đã lưu trên máy** và bốn ký tự cuối. **Kiểm tra trên máy** chỉ đọc lại trạng thái trong Windows Credential Manager. Ứng dụng chấp nhận 16–256 ký tự gồm chữ cái ASCII, chữ số, dấu chấm, gạch ngang và gạch dưới. Google mới xác định quyền của khóa.
3. Chọn **Thử kết nối**. Rust gửi khóa trong phần đầu của yêu cầu HTTPS để lấy thông tin model. Không gửi văn bản, văn phong hay thuật ngữ. Thông báo kết nối thành công chỉ xác nhận đã đọc đúng thông tin model và thấy khả năng tạo nội dung. Quyền tạo bản dịch và hạn mức còn lại có thể khác.
4. Nếu muốn thử dịch, kiểm tra trước văn phong và toàn bộ danh sách thuật ngữ. Mở **Dịch**, để nguồn **Tự động nhận diện**, chọn **Tiếng Việt**, nhập một câu không nhạy cảm như **저항 R1의 값은 2.2 kΩ입니다.** rồi chọn **Dịch ngay**. Sau khi kiểm tra lại model, ứng dụng gửi văn bản, ngôn ngữ, tên và chỉ dẫn văn phong, lựa chọn giữ định dạng và tất cả cặp thuật ngữ tới Google. Không gửi ghi chú thuật ngữ, lịch sử hoặc đường dẫn. Có thể phát sinh phí.
5. Kiểm tra nhãn **Bản dịch Gemini**, ngôn ngữ đã nhận diện, ý nghĩa điện trở R1 có giá trị 2.2 kΩ và cảnh báo nếu có. **Nhanh** và **Chất lượng** dùng lần lượt mức suy luận LOW và MEDIUM. Bấm **Hủy** để dừng chờ. Dữ liệu đã gửi có thể vẫn được xử lý. Ứng dụng giữ kết quả cũ nếu lần dịch lại bị hủy hoặc thất bại. Mỗi lần bấm dịch là một yêu cầu mới.

## Chọn mô hình cho từng chế độ

Vào **Cài đặt → Nhà cung cấp → Gemini BYOK → Chọn mô hình**. Alpha.7 đọc lại lựa chọn từ alpha.6. Khi chưa có lựa chọn, cả ba mục dùng Gemini 3.6 Flash. Ba mô hình có sẵn vẫn có thể kiểm tra trực tiếp. Các mô hình khác xuất hiện khi Google liệt kê chúng và ứng dụng nhận thấy chúng có khả năng phù hợp.

| Mục            | Khi nào dùng                                                       |
| -------------- | ------------------------------------------------------------------ |
| **Nhanh**      | Dịch văn bản ở mức LOW.                                            |
| **Chất lượng** | Dịch ở mức MEDIUM và yêu cầu rà lại thuật ngữ, số liệu, định dạng. |
| **Hình ảnh**   | Đọc và dịch chữ trong ảnh bằng Gemini BYOK.                        |

1. Bấm **Làm mới danh sách mô hình**. Ứng dụng dùng khóa đã lưu để đọc danh sách từ Google. Có thể bật **Tự làm mới khi mở hộp thoại này** cho các lần sau. Tùy chọn này mặc định tắt và lưu ngay khi bấm. Đóng hộp thoại hoặc bấm **Hủy** không thay đổi lựa chọn mô hình đã lưu.
2. Chọn mô hình ở **Nhanh** hoặc **Chất lượng**. Khi danh sách đã tải, các nhóm **Có gói miễn phí**, **Chỉ trả phí** và **Chưa rõ phí** dựa trên thông tin công khai đã đối chiếu vào ngày hiển thị. Giá và quyền thực tế tùy dự án. Danh sách không cho biết số lượt còn lại. Mô hình ngoài danh sách vừa tải vẫn được giữ nếu có sẵn, đã lưu hoặc đang chọn. **Mặc định** chỉ đặt lại ba lựa chọn trong hộp thoại.
3. Muốn thử quyền dịch, chọn **Dịch thử** tại dòng cần kiểm tra, đọc cảnh báo rồi chọn **Gửi câu mẫu**. Google nhận một yêu cầu dịch “Hello!” sang tiếng Việt với văn phong cố định và không có thuật ngữ. Có thể phát sinh phí, kể cả khi hủy sau lúc gửi. **Quay lại** hoặc **Esc** ở bước xác nhận sẽ không gửi mẫu. Thành công xác nhận một lượt dịch ở đúng mô hình và chế độ đó. Bước này không lưu lựa chọn, bản dịch hoặc trạng thái kiểm tra.
4. Bấm **Kiểm tra và lưu**. Khi giữ nguyên lựa chọn, nút **Kiểm tra mô hình** chỉ thử quyền đọc. Mỗi mã riêng được hỏi thông tin một lần. Với mã mới, ứng dụng có thể cần tải lại danh sách sau khi khởi động, thay khóa hoặc sau 15 phút. Kiểm tra chỉ gửi khóa và thông tin cần thiết để truy vấn mô hình. Không gửi bản nháp, ảnh, văn phong hoặc thuật ngữ.
5. Nếu cả ba mục đạt, ứng dụng lưu chúng cùng lúc. Khi hủy, gặp lỗi, khóa thay đổi trong lúc kiểm tra hoặc có cửa sổ khác vừa lưu lựa chọn mới, bản nháp sẽ không ghi đè cấu hình đang lưu. Nếu thấy tên mô hình kèm lỗi, chọn lại mục đó rồi thử lại. Có thể bấm **Esc** để đóng.
6. Mở **Dịch** rồi đổi giữa **Nhanh** và **Chất lượng**. Tên mô hình đang dùng hiện cạnh tiêu đề khi BYOK sẵn sàng. **Thử kết nối** trong Cài đặt chỉ kiểm tra mô hình văn bản đang dùng.

Khi quay lại alpha.6, ứng dụng dùng lựa chọn đã lưu riêng ở alpha.6. Nếu đã lưu trong alpha.7, phiên bản này ưu tiên lựa chọn riêng khi mở lại. Cả hai bản dùng cùng khóa trên Windows. Không cần nhập khóa vào trình duyệt hoặc gửi qua chat.

### Dùng trình soạn thảo

Nút **Dán** chèn tại con trỏ hoặc thay vùng đang chọn. **Sao chép cả hai** chép bản gốc và bản dịch, cách nhau một dòng trống. **Dùng làm bản gốc** đưa bản dịch vào ô nguồn và chờ anh bấm dịch. **Chỉ xem bản dịch** ẩn ô nguồn cho tới khi anh chọn **Hiện bản gốc**. Nút đổi chiều đổi hai ngôn ngữ khi đã chọn nguồn cụ thể.

Bấm kính lúp cạnh ô ngôn ngữ để tìm bằng tên hoặc mã. Bấm sao để ghim. Chế độ riêng tư ẩn mục Gần đây và không ghi thêm lượt chọn vào mục này.

Từ v0.5.6, BYOK **Nhanh** có thể dùng lại kết quả kiểm tra mô hình trong tối đa 5 phút kể từ lần kiểm tra thành công, với cùng mô hình, chế độ và phiên bản khóa. Dùng lại không kéo dài thời hạn. Đổi khóa, hủy hoặc dịch lỗi sẽ cần kiểm tra lại. Chế độ **Chất lượng** vẫn kiểm tra mỗi lượt. Mỗi lần dịch có quyền gửi riêng, chỉ dùng một lần trong 15 giây. Nhấn **Dịch lại** để chủ động gửi một lượt mới. Hộp thoại model có nút **Đóng** ở góc trên.

Bấm số thời gian cạnh bản dịch để mở **Thời gian dịch**. Thông báo “Đã dùng lại kết quả kiểm tra mô hình ở chế độ Nhanh” cho biết lượt vừa rồi tiết kiệm được bước hỏi thông tin mô hình. **Chờ phản hồi đầu tiên** gồm thời gian kết nối và chờ máy chủ gửi tiêu đề HTTP. Ứng dụng nhận trọn phản hồi rồi mới hiển thị kết quả.

### Khi ứng dụng chưa chắc về ngôn ngữ nguồn

Nếu nhận diện tự động chưa chắc chắn, ứng dụng vẫn hiện bản dịch và lưu ý. Bấm **Chọn nguồn**, chọn ngôn ngữ đúng rồi bấm **Dịch ngay**. Văn bản gốc vẫn còn. Việc chọn ngôn ngữ không tự gửi thêm yêu cầu. Nếu chỉ muốn giữ kết quả ban đầu, hãy sao chép trước khi đổi nguồn.

## Dịch ảnh

Mở **Hình ảnh**, chọn tối đa 5 tệp PNG, JPEG hoặc WebP, kéo thả hoặc dán ảnh. Mỗi ảnh gốc tối đa 10 MB, 24 triệu điểm ảnh và 8.192 điểm ảnh mỗi cạnh. Ứng dụng chỉnh chiều EXIF và tạo ảnh xem trước để OCR trên máy. Nút thùng rác cạnh **Dán** xóa ảnh đang xem.

Bấm **Dịch ngay** một lần để ứng dụng đọc chữ trên máy rồi gửi phần chữ sang dịch vụ đã chọn. Khi có nhiều ảnh chờ, nút **Dịch … ảnh** cho biết số ảnh sẽ xử lý. BYOK dùng model **Hình ảnh** ở mục **Mô hình Gemini**. Managed Proxy nhận yêu cầu dịch văn bản. Nếu chưa cấu hình dịch vụ, **Đọc … ảnh** chỉ chạy OCR. Chế độ tự động OCR đọc tiếng Việt và tiếng Anh. Với ảnh tiếng Hàn, Nhật, Trung hoặc ngôn ngữ khác, chọn ngôn ngữ nguồn tương ứng.

Kết quả hiện bản dịch. Mở **Chữ đọc từ ảnh** để xem hoặc sao chép chữ gốc. Nếu dịch vụ lỗi, bấm **Dịch lại** để dùng lại phần chữ đã đọc. Hàng đợi chạy tuần tự và dừng ở ảnh lỗi. Rời trang ảnh giải phóng ảnh và kết quả tạm.

## Thay hoặc xóa khóa

**Thay khóa** mở ô nhập trống. **Hủy** hoặc đóng hộp thoại giữ nguyên giá trị cũ. **Xóa khóa** chỉ có trong Cài đặt, cần xác nhận riêng và mặc định chọn **Hủy**. Xóa trên máy không thu hồi khóa tại Google. Đổi nhà cung cấp, xóa lịch sử hay quay về alpha.6 cũng không xóa khóa đã lưu. Nếu đã dán khóa từ clipboard, hãy lưu ý lịch sử clipboard của máy.

## Khi gặp lỗi

| Thông báo                                                         | Việc nên làm                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chưa có khóa hoặc kho khóa đang bận                               | Đóng hộp thoại nhập khóa ở phiên khác, chọn **Kiểm tra trên máy** rồi kiểm tra lại tài khoản Windows.                                                                                                                                                                                                                                                                                               |
| Khóa đã thay đổi                                                  | Kiểm tra lại bốn ký tự cuối trước khi thử lại. Ứng dụng bỏ phản hồi của khóa cũ.                                                                                                                                                                                                                                                                                                                    |
| Google không chấp nhận khóa                                       | Kiểm tra khóa còn hiệu lực, thay khóa trong hộp thoại gốc nếu cần.                                                                                                                                                                                                                                                                                                                                  |
| Google từ chối truy cập                                           | Kiểm tra quyền của dự án, giới hạn dịch vụ của khóa và khả năng dùng model.                                                                                                                                                                                                                                                                                                                         |
| Quá nhiều yêu cầu hoặc chạm hạn mức                               | Chờ khi gặp giới hạn tốc độ. Kiểm tra hạn mức và thanh toán của dự án khi cần. Ứng dụng không tự gửi lại.                                                                                                                                                                                                                                                                                           |
| Lỗi mạng, quá thời gian chờ hoặc gián đoạn dịch vụ                | Kiểm tra kết nối trực tiếp đến Google. Mạng yêu cầu proxy hoặc chứng thư nội bộ có thể không tương thích. Kiểm tra mô hình tối đa 15 giây mỗi lượt và tự thử lại metadata tối đa một lần. Dịch văn bản chờ tối đa 2 phút. HTTP 408 và 504 được thông báo riêng. Với ảnh dịch theo chữ OCR, có thể chọn **Dịch bằng Gemini 3.6 Flash** để dùng mô hình Nhanh đã lưu. Ứng dụng hỏi trước khi gửi lại. |
| Model không khả dụng, phản hồi sai, nội dung bị chặn hoặc quá dài | Kiểm tra quyền dùng model, xem lại nội dung hoặc chia nhỏ văn bản. Không có chuyển đổi tự động sang Mô phỏng.                                                                                                                                                                                                                                                                                       |

Ứng dụng không ghi lịch sử dịch mới. Xem [quyền riêng tư](PRIVACY.md), [bảo mật](SECURITY.md) và [cách kiểm tra bản dựng](TESTING.md). Kết quả thử với máy chủ giả lập không xác nhận quyền truy cập hay chất lượng bản dịch thật.

## English

Choose **English** in the welcome screen. Select **Try Mock now** to translate the sample **hello** into Vietnamese offline. For the full guide, select **Continue**, choose a provider, then select the target language and style. Testing the proxy checks server readiness only. **Review style and glossary** shows the actual style instructions, formatting choice and glossary pairs for online translation. **Finish setup** applies your choices without sending a translation or enabling history.

Upgrades open in the editor. Use **Settings → Setup guide** to review your choices. Close the guide or press **Esc** to discard unsaved preferences. Any credential change confirmed in Windows remains in effect. If the first run was interrupted, the guide returns at the next launch.

On Windows, open **Settings → Provider → Gemini BYOK**. Select **Enter key** and use the Windows password dialog. **Check locally** reads the saved status and masked suffix. **Test connection** sends the key to Google to check model metadata without sending text. To translate, review all glossary pairs and the selected style first. **Translate now** checks access again, then sends text, language choices, style settings and glossary pairs. Charges may apply. A successful model check does not confirm generation access or remaining quota. Cancelling cannot recall data already sent.

In **Choose models**, select **Refresh model list**. **Refresh when this dialog opens** is off by default and applies immediately when changed. The list uses the stored key, filters candidates and keeps your draft. Public tier labels are dated. They cannot determine project charges or remaining quota. Select **Try sample → Send sample** next to **Fast** or **Quality** to test one “Hello!” translation into Vietnamese. This may incur charges. It sends a fixed style and no personal text or glossary. A sample never saves settings.

**Defaults** resets the draft. **Check models** reads metadata only. **Check and save** checks each distinct model and saves the three choices together. New models may require a directory refresh on first use, after a key change or after 15 minutes. Cancel, a failed check or a conflicting change leaves the saved choices intact. Alpha.6 retains its own choices. The Image model is used by Gemini BYOK on the Image page. For uncertain automatic detection, select **Choose source**, choose the correct language and press **Translate now** to retry.

**Replace key** opens a blank field. **Delete key** requires confirmation and removes the local copy only. Never put a personal key in the web interface, chat or a `VITE_*` variable. Mock works offline. Browser mode does not support direct Gemini access.

## Managed proxy

1. Copy `.env.example` to `.env` on the proxy host.
2. Set `GEMINI_API_KEY` to a server-side key and choose supported values for `GEMINI_FAST_MODEL`, `GEMINI_QUALITY_MODEL` and `GEMINI_IMAGE_MODEL`.
3. Set `CLIENT_TOKEN_HASHES` to comma-separated SHA-256 digests of scoped client tokens when authentication is enabled.
4. Start with `npm run proxy:dev` and check `GET /health`.

The proxy uses the official `@google/genai` SDK. These server environment settings have no effect on the direct Rust connection. Use exact IDs from the [catalog](server/src/geminiModels.json). The health endpoint checks the local key setting and both text model choices. The proxy checks the selected text model with Google before sending the translation payload.

### Proxy limits

`MAX_REQUEST_BODY_MB`, `RATE_LIMIT_MAX` and `RATE_LIMIT_WINDOW_MS` are configurable. The text route sets SDK timeouts of 8 seconds for metadata and 20 seconds for generation. The desktop waits up to 4 seconds for proxy readiness and 30 seconds for translation.
