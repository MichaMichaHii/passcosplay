# Sang Tay

Trang rao bán đồ cũ, ai cũng đăng được mà không cần tài khoản.

## Chạy thử trên máy

1. Cài Node.js bản LTS (từ 22.13 trở lên) tại https://nodejs.org
2. Windows: bấm đúp `chay-tren-windows.bat`. Máy khác: mở terminal ở thư mục này, gõ `node server.js`
3. Mở http://localhost:3000

Không cần `npm install`. Lần chạy đầu, cửa sổ đen sẽ in ra mật khẩu quản trị; mật khẩu cũng nằm trong `data/admin-password.txt`.

## Quản trị

Vào `/admin` để xem tin bị báo cáo, gỡ tin, xóa tin hoặc chặn một số điện thoại hay Facebook.

## Đưa lên mạng

Cần nơi chạy được Node.js (hoặc Docker) và **có ổ đĩa lưu lâu dài**: VPS, hoặc dịch vụ hosting cho gắn ổ đĩa (volume). Hosting chỉ chứa trang tĩnh như GitHub Pages không dùng được. Dịch vụ không có ổ đĩa lâu dài sẽ làm mất hết tin mỗi lần khởi động lại.

Với Docker:

    docker build -t sang-tay .
    docker run -d --restart unless-stopped -p 127.0.0.1:3000:3000 -v sang-tay-data:/data -e TRUST_PROXY=1 -e BASE_URL=https://ten-mien-cua-ban -e ADMIN_PASSWORD=mat-khau-manh sang-tay

Đặt sau một proxy có HTTPS (Caddy, Nginx, hoặc proxy sẵn có của dịch vụ hosting). Trang phải chạy bằng HTTPS, vì mã quản lý và mật khẩu quản trị được gửi qua mạng.

| Biến | Ý nghĩa | Mặc định |
|---|---|---|
| `PORT` | Cổng | 3000 |
| `DATA_DIR` | Nơi lưu tin và ảnh | `./data` |
| `BASE_URL` | Địa chỉ trang, dùng cho ảnh xem trước khi chia sẻ lên Facebook, Zalo | tự đoán |
| `ADMIN_PASSWORD` | Mật khẩu quản trị | tự tạo |
| `TRUST_PROXY` | Số lớp proxy phía trước. Chạy sau proxy mà để 0 thì mọi người dùng bị tính chung một giới hạn đăng tin. Không có proxy thì phải để 0 | 0 |
| `POSTS_PER_HOUR` | Số tin tối đa mỗi giờ từ một địa chỉ mạng | 5 |
| `LISTING_DAYS` | Số ngày tin hiển thị | 60 |

## Sao lưu

Dừng trang rồi chép cả thư mục `data`.

## Đổi nội dung

- Danh mục, tình trạng, lý do báo cáo: đầu file `server.js`
- Tên trang: tìm "Sang Tay" trong `public/index.html`, `public/app.js`, `server.js`
- Màu sắc: đầu file `public/style.css`

Sửa xong thì khởi động lại máy chủ.

## Trước khi mở công khai

Luật Thương mại điện tử 2025 (số 122/2025/QH15, hiệu lực từ 01/7/2026) yêu cầu nền tảng trung gian xác thực danh tính người bán. Trang này không làm việc đó. Hãy hỏi luật sư hoặc Bộ Công Thương xem trang của bạn có thuộc diện áp dụng không trước khi cho người lạ dùng.
