# License Lookup Tool

Tool nội bộ đọc file export từ Microsoft 365 Admin Center, lọc account có `CountryOrRegion = Vietnam` và lưu dữ liệu đã chuẩn hóa vào MongoDB Atlas.

## Cấu hình

1. Tạo `.env.local` từ `.env.example`.
2. Điền `MONGODB_URI` bằng connection string mới sau khi rotate database password.
3. Đảm bảo database user Atlas chỉ có quyền đọc/ghi database `license_lookup`.
4. Cài browser cho Playwright:

```powershell
npx.cmd playwright install chromium
```

Bot mặc định dùng Google Chrome cài trên máy tại `C:\Program Files\Google\Chrome\Application\chrome.exe`. Có thể thay đổi bằng `BOT_BROWSER_PATH`.
Bot dùng profile riêng `bot-profile`, không dùng profile Chrome cá nhân đang mở.

## Login và chạy đồng bộ lần đầu

```powershell
npm.cmd run bot:sync
```

Bot sẽ mở Chromium. Nếu session chưa có, hãy login thủ công vào Admin Center. Session được lưu trong `bot-profile/` và không được commit lên Git.

Bot sẽ tự động:

```text
Commonly used → Location → Vietnam → Export users → Continue
→ tự lưu CSV → lọc/chuẩn hóa → lưu toàn bộ cột vào MongoDB Atlas → xóa file tạm
```

## Chạy liên tục mỗi 3 giờ

```powershell
npm.cmd run bot:watch
```

Nếu session hết hạn, bot giữ dữ liệu cũ và chờ bạn login lại trên cửa sổ Chromium. Dữ liệu mới chỉ được publish sau khi file export hợp lệ.

## Import file thủ công

```powershell
npm.cmd run import:csv -- --file "C:\path\to\users.csv"
```

Không đưa `.env.local`, `bot-profile/`, file export hoặc cookie vào Git.
