# SingBox

Hát karaoke và nghe nhạc YouTube tại nhà: TV phát video, điện thoại quét QR để chọn bài.
Server chạy trên điện thoại Android hoặc máy Linux, TV và điện thoại dùng chung Wi-Fi.

## Cấu trúc repo

    server.js
    package.json
    public/tv.html
    public/controller.html
    tizen-app/index.html

## 1. Cài server

Chọn một trong hai: Android (1A) hoặc Linux (1B).

### 1A. Android

Cài **Termux** và **Termux:Widget** từ F-Droid, rồi mở Termux:

    pkg update && pkg install nodejs git
    git clone https://github.com/hdzungx/singbox.git ~/singbox
    cd ~/singbox
    npm install
    node server.js

Thấy dòng `Điều khiển: http://...` là server đã chạy. Bấm Ctrl+C để tắt.

#### Nút bật nhanh

    mkdir -p ~/.shortcuts
    printf 'termux-wake-lock\ncd ~/singbox && node server.js\n' > ~/.shortcuts/singbox.sh
    chmod +x ~/.shortcuts/singbox.sh

Thêm widget Termux ra màn hình chính và bấm `singbox.sh`.
Tắt tối ưu pin cho Termux để server không bị tắt ngầm.

#### Cập nhật

    cd ~/singbox && git pull && npm install

Sau đó tắt và bật lại server.

### 1B. Linux

Cài Node.js (từ bản 18) và git:

    sudo pacman -S --needed nodejs npm git      # Arch
    sudo apt install nodejs npm git             # Ubuntu, Debian
    node -v

Tải code và chạy thử:

    git clone https://github.com/hdzungx/singbox.git ~/singbox
    cd ~/singbox
    npm install
    node server.js

#### Tự chạy khi đăng nhập

Bấm Ctrl+C tắt bản chạy thử, rồi tạo service:

    mkdir -p ~/.config/systemd/user
    cat > ~/.config/systemd/user/singbox.service <<EOF
    [Unit]
    Description=SingBox

    [Service]
    WorkingDirectory=%h/singbox
    ExecStart=$(command -v node) server.js
    Restart=always

    [Install]
    WantedBy=default.target
    EOF
    systemctl --user daemon-reload
    systemctl --user enable --now singbox

Muốn server chạy cả khi chưa đăng nhập:

    loginctl enable-linger

Xem trạng thái và log:

    systemctl --user status singbox
    journalctl --user -u singbox -f

#### Mở cổng tường lửa (nếu máy có bật)

    sudo ufw allow 3000/tcp                      # ufw
    sudo firewall-cmd --add-port=3000/tcp --permanent && sudo firewall-cmd --reload   # firewalld

#### Cập nhật

    cd ~/singbox && git pull && npm install
    systemctl --user restart singbox

## 2. TV

### Cách nhanh: dùng trình duyệt

Mở `http://<IP máy chủ>:3000/tv.html` trên TV, bấm OK một lần để bật tiếng.
IP nằm trong dòng `TV:` mà server in ra. Kể cả khi mở trên chính máy chủ, hãy dùng IP
thay vì `localhost` để mã QR quét được.

### Cài app Samsung Tizen (làm một lần, trên máy tính)

1. Cài VS Code, extension **Tizen TV** và các công cụ nó yêu cầu (hoặc Tizen Studio).
2. `git clone` repo này về máy tính.
3. Trên TV: mở Apps, bấm `12345`, bật **Developer Mode**, nhập IP máy tính,
   rồi tắt hẳn TV và bật lại.
4. Tạo Tizen Web Project mới, thay `index.html` bằng `tizen-app/index.html`.
5. Thêm vào trong thẻ `<widget>` của `config.xml`:

        <access origin="*" subdomains="true"/>
        <tizen:allow-navigation>*</tizen:allow-navigation>
        <tizen:privilege name="http://tizen.org/privilege/internet"/>
        <tizen:privilege name="http://developer.samsung.com/privilege/network.public"/>

6. Tạo chứng chỉ Samsung bằng Certificate Manager, build gói đã ký và chạy lên TV.

## 3. Cách dùng

1. Bật server: trên Android bấm widget `singbox.sh`, trên Linux chỉ cần bật máy.
2. TV: mở app, đợi tự tìm máy chủ, bấm OK một lần.
3. Mọi người: quét QR trên TV để chọn bài.

## Lỗi thường gặp

- **TV không tìm thấy máy chủ:** kiểm tra cùng Wi-Fi (không dùng mạng khách) và server còn chạy.
  Vẫn không được thì chọn **Nhập IP**.
- **`npm install` báo không có package.json:** chạy
  `npm init -y && npm install express ws qrcode yt-search`, rồi commit `package.json` vào repo.
- **Không tìm được bài:** kiểm tra internet của máy chủ.

Lưu ý: app không có mật khẩu, không mở cổng 3000 ra internet.