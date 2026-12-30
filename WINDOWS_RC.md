# Quick Translate · Windows v1.0.0-rc.1

Bản ứng viên để kiểm thử nội bộ trên Windows x64. v0.8.4 đã được anh Tony nghiệm thu và được giữ nguyên tại `build/verification/08.05-0.8.4`. Proxy dùng chung, ký số, cập nhật tự động, macOS và Linux nằm ngoài bản RC này.

## Cài đặt

1. Thoát Quick Translate từ biểu tượng khay trước khi cài hoặc nâng cấp. Lưu hoặc xuất tài liệu đang dịch; nội dung tài liệu chỉ có trong phiên đang mở.
2. Chạy MSI trong thư mục phát hành và làm theo hướng dẫn. Bộ cài hiện dùng tiếng Anh; giao diện ứng dụng hỗ trợ Việt và Anh.
3. Nếu máy thiếu WebView2 Runtime, bộ cài tải trình cài từ Microsoft và cần Internet. Bản EXE chạy trực tiếp yêu cầu WebView2 đã có trên máy.
4. Mở ứng dụng, kiểm tra Phiên bản trong Cài đặt. Có thể chọn Sáng, Tối hoặc Theo hệ thống.

Bản RC chưa ký số. Đối chiếu SHA-256 với `SHA256SUMS.txt` trong thư mục phát hành. Không bật cập nhật tự động cho bản này.

## Dữ liệu và nâng cấp

Ứng dụng giữ nguyên định danh `com.quicktranslate.desktop`, nguồn WebView, các khóa thiết lập và đích Windows Credential Manager. Bộ cài chỉ quản lý tệp ứng dụng và các thông báo bản quyền; không đóng gói dữ liệu, khóa dịch vụ hoặc hồ sơ cá nhân. Không đổi định dạng dữ liệu trong RC này.

MSI dùng phiên bản số **0.99.1**, còn ứng dụng hiển thị **1.0.0-rc.1**. Windows Installer so sánh ba thành phần số; ánh xạ này để RC tiếp theo có thể dùng 0.99.2 và bản chính thức 1.0.0 nâng cấp đúng thứ tự. Giữ nguyên UpgradeCode `d08dc027-bae2-5070-8f02-8ca34030493e` cho mọi MSI tiếp theo. Không phát hành thêm phiên bản ứng dụng 0.99.x độc lập.

Các bản 0.8.x được bàn giao bằng ZIP/EXE: cài RC không tự di chuyển hoặc xóa bản chạy trực tiếp. Cùng một tài khoản Windows có thể dùng chung hồ sơ mặc định. Thoát bản cũ trước khi mở RC để tránh tranh chấp phím tắt.

## Gỡ cài đặt và quay lui

1. Trong Cài đặt ứng dụng, tắt Khởi động cùng Windows nếu đã bật, rồi thoát từ khay.
2. Gỡ Quick Translate qua Windows Settings → Apps. Giữ dữ liệu người dùng để có thể quay lui. Việc gỡ bộ cài không có nghĩa là xóa khóa dịch vụ hoặc lịch sử cá nhân; dùng chức năng xóa tương ứng trong ứng dụng khi muốn xóa chúng.
3. Giải nén và mở EXE v0.8.4 đã nghiệm thu. SHA-256 EXE: `02EC861F418649EB2DA88F7FF5CCB4C2ED463035D50E19411A0F5E364F7EA387`.
4. Kiểm tra cài đặt, văn phong, thuật ngữ và lịch sử đã bật. Chỉ bật lại Khởi động cùng Windows từ phiên bản muốn dùng lâu dài.

Không chép hồ sơ đang mở. Nếu cần sao lưu đầy đủ, đóng ứng dụng trước khi sao chép thư mục dữ liệu của định danh trên trong tài khoản Windows. Bản sao tệp không bao gồm khóa trong Credential Manager; không xóa khóa đó khi quay lui. JSON xuất lịch sử/thuật ngữ có thể đọc được và cần được giữ riêng.

## Dựng lại

```powershell
npm.cmd ci
npm.cmd run check
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
npm.cmd run desktop:bundle
```

EXE: `src-tauri/target/release/quick-translate.exe`. MSI: `src-tauri/target/release/bundle/msi/`. Hai tệp khóa phụ thuộc phải được giữ nguyên. Quy trình GitHub Actions được cập nhật để tạo cả EXE và MSI; chỉ báo CI từ xa đạt sau khi đã chạy trên kho mã thực tế.

## Điều kiện nghiệm thu

Báo cáo phát hành phải phân biệt Đạt, Chưa đạt và Chưa kiểm tra, đồng thời nêu rõ thử bằng Mock, máy chủ thử cục bộ hay dịch vụ thật. Kiểm thử bằng trình duyệt không chứng minh phím tắt toàn hệ thống hoặc nhiều màn hình trên Windows. Máy hiện tại không thay cho máy Windows sạch hoặc máy ít RAM.

Cần đối chiếu: Việt/Anh, sáng/tối/hệ thống, bàn phím và focus, trình đọc màn hình, giảm chuyển động, ngoại tuyến và hủy, TXT/Markdown/SRT/VTT, lịch sử mã hóa, phím tắt/khay/cửa sổ nổi, nhiều màn hình và DPI 100/125/150%, bộ nhớ OCR, cài mới/nâng cấp/gỡ và quay lui. Ghi trung vị và p95 cho ít nhất 20 mẫu đo hiệu năng; ghi rõ đo cửa sổ xuất hiện hay nội dung đã sẵn sàng.
