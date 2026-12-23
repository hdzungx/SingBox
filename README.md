# SingBox Server

Server điều khiển. Mỗi TV tạo một phòng với mã 4 số, điện thoại quét QR để thêm bài vào hàng chờ.

## Cấu trúc

```
singbox-server/
  server.js
  package.json
  public/
    tv.html
    controller.html
```

- `tv.html`: giao diện phát video, hiển thị QR và hàng chờ.
- `controller.html`: giao diện điều khiển trên điện thoại, cũng được nhúng trên TV.
- `server.js`: WebSocket, quản lý phòng và hàng chờ, tìm kiếm YouTube.

## Chạy trên máy

```bash
npm install
npm start
```

Log sẽ in địa chỉ TV và điều khiển, ví dụ `http://192.168.1.10:3000/tv.html`. Máy, TV và điện thoại phải cùng mạng WiFi.

## Deploy lên Render

- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`

Render tự cấp biến `PORT` và `RENDER_EXTERNAL_URL`. Không cần cấu hình thêm.

## Lưu ý

- Hàng chờ và phòng lưu trong bộ nhớ. Khi server khởi động lại (ví dụ Render ngủ), dữ liệu sẽ mất.
- Video không cho nhúng sẽ bị lọc khỏi kết quả tìm kiếm.
