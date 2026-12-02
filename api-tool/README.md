# API Tool nội bộ

Ứng dụng web nội bộ dạng API Client đơn giản để gửi GET request tới các hệ thống (site) đã cấu hình, tự đăng nhập API, giải nén gzip và hiển thị JSON.

- **Backend:** Node.js + Express 5, SQLite (`better-sqlite3`), Argon2id, Axios.
- **Frontend:** React 19 + Vite 7, React Router, CodeMirror 6 (JSON viewer).
- **Hai chế độ:** Guest (dùng GET API không cần đăng nhập) và Admin (quản lý site, tài khoản).

---

## 1. Yêu cầu

- Windows 10/11, **Node.js 20 trở lên** (đã kiểm thử với Node 24).
- Đã cài OpenVPN và có quyền truy cập mạng nội bộ của các site.

## 2. Cài đặt (PowerShell)

```powershell
cd api-tool

# 1) Cài thư viện cho backend + frontend
npm run setup

# 2) Tạo file cấu hình
Copy-Item .env.example .env

# 3) Tạo khóa mã hóa và dán vào APP_ENCRYPTION_KEY trong .env
npm run gen:key

# 4) Tạo tài khoản Admin đầu tiên (hỏi tên đăng nhập, mật khẩu — mật khẩu được ẩn khi gõ)
npm run seed:admin

# 5) Build giao diện
npm run build

# 6) Chạy ứng dụng
npm start
```

Mở trình duyệt: <http://127.0.0.1:4000>

> **Giữ bí mật `APP_ENCRYPTION_KEY`.** Khóa này dùng để mã hóa mật khẩu API của site. Nếu mất hoặc đổi khóa, cần nhập lại mật khẩu của từng site.

### Chạy chế độ phát triển (2 cửa sổ PowerShell)

```powershell
npm run dev:backend    # cửa sổ 1 — API tại http://127.0.0.1:4000 (tự reload)
npm run dev:frontend   # cửa sổ 2 — giao diện tại http://127.0.0.1:5173 (proxy /api sang backend)
```

### Thử nhanh khi chưa có VPN (máy chủ giả lập SAKURA)

```powershell
# Trong .env đặt: ALLOW_LOOPBACK_SITES=true   (chỉ dùng khi thử, tắt khi chạy thật)
npm run mock:sakura    # chạy tại http://127.0.0.1:4100
```

Thêm site trong Admin: Base URL `http://127.0.0.1:4100/s1`, tài khoản `user1` / `Secret#1`. Thử các URL `dl-bao-cao/2026-12-01/abc.gz`, `json`, `text.txt`, `corrupt.gz`, `status/404`, `slow`, `big`.

### Lệnh hữu ích

| Lệnh | Tác dụng |
|---|---|
| `npm run seed:admin` | Tạo Admin (khi chưa có tài khoản đó) |
| `npm --prefix backend run seed:admin -- --reset` | Đặt lại mật khẩu + mở khóa một Admin (khi quên mật khẩu) |
| `npm test` | Chạy toàn bộ kiểm thử backend (95 test case) |

Có thể tạo Admin không cần tương tác (chỉ đặt biến tạm trong phiên PowerShell, không ghi vào `.env`):

```powershell
$env:SEED_ADMIN_USERNAME='admin'; $env:SEED_ADMIN_DISPLAY_NAME='Quản trị'; $env:SEED_ADMIN_PASSWORD='...'
npm run seed:admin
Remove-Item Env:SEED_ADMIN_PASSWORD
```

---

## 3. Cấu hình site (theo Postman Collection `5. SAKURA`)

| Trường | Ví dụ | Ghi chú |
|---|---|---|
| Tên site | `SAKURA TEST` | Duy nhất |
| Domain / Base URL | `http://10.0.2.44:2301` | Chỉ http/https, không chứa user/pass, query |
| Tên đăng nhập API | `taiKhoan` | |
| Mật khẩu API | mật khẩu dạng rõ | Lưu mã hóa AES-256-GCM; khi đăng nhập gửi `MD5(password)` |
| Đường dẫn đăng nhập (nâng cao) | `/api/his/v1/auth/login` | Mặc định theo collection |
| Tiền tố đường dẫn GET (nâng cao) | `/api/his/v1/files` | Theo request `dl-bao-cao` trong collection |

URL cuối cùng = `Base URL` + `Tiền tố` + `/` + URL người dùng nhập. Ví dụ, nhập `dl-bao-cao/2026-12-01/b91f...gz` sẽ gọi:

```
http://10.0.2.44:2301/api/his/v1/files/dl-bao-cao/2026-12-01/b91f...gz
```

Nếu người dùng dán cả `api/his/v1/files/dl-bao-cao/...`, hệ thống không ghép trùng tiền tố.

**Đăng nhập API:** `POST {base}{loginPath}`, headers `Content-Type: application/json`, `Accept-Language: vi`, body `{"taiKhoan": "...", "matKhau": "<md5 hex>"}`. Thành công khi HTTP 200, `code === 0`, token tại `data.access_token`.

---

## 4. Kiểm tra VPN (OpenVPN)

Cấu hình trong `.env`:

| `VPN_CHECK_MODE` | Cách kiểm tra |
|---|---|
| `http+process` (khuyến nghị) | Gửi HTTP tới `VPN_CHECK_URL` (bất kỳ phản hồi HTTP nào = đã vào mạng nội bộ), kèm kiểm tra tiến trình OpenVPN trên Windows để thông báo rõ hơn |
| `http` | Chỉ kiểm tra HTTP |
| `tcp` | Mở kết nối TCP tới host:port |
| `process` | Chỉ kiểm tra tiến trình `openvpn.exe` / `openvpn-gui.exe` / `OpenVPNConnect.exe` |
| `disabled` | Tắt kiểm tra (trạng thái "Không xác định") |

Nên đặt `VPN_CHECK_URL` là một endpoint nội bộ đáng tin cậy, ví dụ `http://10.0.2.44:2301`. Nếu để trống, hệ thống kiểm tra TCP tới Base URL của site đang chọn. Khi VPN chưa kết nối, backend **không** đăng nhập API và **không** gửi GET.

Module nằm ở `backend/src/modules/vpn/`. Muốn đổi cách kiểm tra, thêm chiến lược mới vào `strategies.js`.

---

## 4a. Đọc dữ liệu (theo Site)

**Luồng thao tác:** chọn Site → chọn phương thức đọc → nhập đường dẫn → **Lấy dữ liệu**.

| Site | Tên miền | Bearer Token |
|---|---|---|
| Site trong danh mục Admin | Lấy tự động từ cấu hình | Backend tự đăng nhập bằng tài khoản/mật khẩu API, không hiển thị |
| **Site khác** | Người dùng tự nhập | Người dùng dán (ẩn/hiện được); chỉ dùng cho lần đọc hiện tại, không lưu |

Admin có thể bấm **Lưu thành Site mới…** để khai báo Site khác vào danh mục. Danh mục chỉ lưu tài khoản/mật khẩu API, không lưu token, vì token tự động lấy khi đọc.

**Quy tắc ghép URL** (hàm `buildReadUrl`, backend; giao diện chỉ hiển thị "URL dự kiến"):

| Trường hợp | Kết quả |
|---|---|
| Đọc file báo cáo (.gz) — mặc định | Base URL + `/api/his/v1/files/` + đường dẫn file (không ghép trùng nếu đã dán đủ tiền tố) |
| Đọc dữ liệu API (JSON) | Base URL + đường dẫn API (không thêm `/api/his/v1/` hay `/files/`) + Query Params |
| Dán URL đầy đủ | Dùng nguyên URL, nhưng **phải cùng domain** với Site đang chọn |

Hàm ghép giữ nguyên chữ hoa/thường, các phần đã mã hóa `%xx` và query string, đồng thời chuẩn hóa dấu `/`. Hàm chặn:

- Scheme khác http/https.
- Dạng `//domain` và `..`.
- `%2F` ẩn.
- Ký tự điều khiển.

**Site khác và SSRF:** domain phải thuộc `CUSTOM_SITE_ALLOWED_TARGETS`. Mặc định chỉ cho mạng nội bộ 10/8, 172.16/12, 192.168/16. Có thể thêm tên miền, ví dụ `*.benhvien.vn`. Loopback, link-local và metadata luôn bị chặn. IP được kiểm tra lại sau khi phân giải DNS, tại thời điểm kết nối. Token chỉ đi trong body request tới backend, không nằm trên URL và không ghi log.

**Cây JSON & tra cứu key** (tab mặc định khi đọc API; với file báo cáo JSON thì mở tab này):

- Parser riêng giữ đúng thứ tự thuộc tính và số lớn. Chỉ render node đang mở; danh sách lớn hiển thị từng phần 100.
- Tìm key đệ quy: không phân biệt hoa thường hay có dấu/không dấu, tùy chọn khớp chính xác. Kết quả gom theo **đường dẫn tổng quát** (`n.ds[].maHoatChat`), kèm số lần xuất hiện và danh sách đầy đủ các vị trí cụ thể (`n.ds[0].maHoatChat`, `n.ds[1].maHoatChat`…).
- Chọn key thì cây tự mở tới đúng node. Panel bên phải hiển thị:
  - Đường dẫn cụ thể, tổng quát và rút gọn (`n.ds.maHoatChat`).
  - Các cấp cha theo thứ tự.
  - Kiểu dữ liệu, giá trị mẫu.
  - Số lần xuất hiện.
  - Nút sao chép đường dẫn, tên key và giá trị.
- **Tìm theo Value**: chọn "Tìm theo Value" ở ô tìm kiếm. Hệ thống duyệt đệ quy object/array nhiều cấp và liệt kê **mọi** vị trí theo thứ tự xuất hiện, không gộp các giá trị trùng. Mỗi dòng gồm: thứ tự, Value, Key chứa giá trị, đường dẫn cụ thể và tổng quát, kiểu dữ liệu, cùng nút sao chép Value / Key / Cụ thể / Tổng quát. Bấm vào dòng để định vị node trên cây.
  - **Mặc định:** chuỗi tìm theo *chứa*, không phân biệt hoa/thường. Số khớp chính xác theo giá trị (`40.537` = `40.5370`). `true`/`false`/`null` chỉ khớp đúng kiểu Boolean/Null, không nhầm với chuỗi `"true"`.
  - **Tùy chọn:** *Chính xác* / *Chứa* (*Chứa* áp dụng cả cho số), lọc theo kiểu (String/Number/Boolean/Null), *Phân biệt hoa/thường*. Không tự chuyển kiểu: muốn tìm chuỗi `"true"` thì chọn kiểu String.
- Tải lại API, xóa kết quả, Download JSON. Tra cứu chạy trên dữ liệu đã tải, không gọi lại API.

## 4b. Tạo người bệnh test

Tạo hàng loạt người bệnh ngoại trú để kiểm thử quy trình SAKURA. Không cần đăng nhập Admin, nhưng chỉ chạy được trên site Admin đã cấp quyền.

### Quy trình (theo thư mục "tao nguoi benh ngoai tru" trong Postman Collection)

| Bước | API | Dữ liệu lấy ra |
|---|---|---|
| Lấy số kiosk (tùy chọn, bật theo site) | `POST /api/his/v1/nb-lay-so-tiep-don` | — |
| Tạo NB & tiếp đón | `POST /api/his/v1/nb-dot-dieu-tri` (body BHYT hoặc DV) | `data.id` = nbDotDieuTriId, `maHoSo`, `maNb`, `nbThongTinId`, `nbTheBaoHiem.id` |
| Chỉ định khám | `POST /api/his/v1/nb-dv-kham` | `data[0].id` = nbDvKhamId, `data[0].nbDichVu.id`, `phieuThuId` |
| Thu tạm ứng | `POST /api/his/v1/nb-tam-ung` (số tiền người dùng nhập) | `data.id`, `soPhieu`, `soPhieuToanVien`; yêu cầu `trangThai === 40` |

Mỗi bước thành công khi HTTP 200 và `code === 0`, giống test script trong collection. Collection không có API tạo NB riêng: tiếp đón vừa tạo người bệnh vừa tạo đợt điều trị.

**Dữ liệu ngẫu nhiên:**

- Họ tên lấy từ danh sách trong collection, gồm cả dấu "." ở cuối tên.
- Ngày sinh từ 1940 đến 2025; giới tính random 1 (nam) / 2 (nữ).
- Mã BH theo định dạng của collection: `DN4` + 4 số cuối timestamp + 3 số. Mã đã cấp được lưu lại nên không cấp trùng.
- Bộ (tên, ngày sinh, giới tính) không trùng với người bệnh test đã tạo trước đó.
- Hạn thẻ BHYT tính từ đầu tháng hiện tại, hiệu lực 1 năm.

### Cấp quyền cho site (Admin → Quản lý Site)

1. Sửa site, chọn **Môi trường**: DEV / TEST / UAT. Site mới mặc định là "Chưa xác định".
2. Bấm **Cấu hình NB test**, tích *Cho phép tạo người bệnh test* và tích xác minh môi trường.
3. Chỉnh các ID nghiệp vụ theo danh mục thực tế của site (khoa, quầy, phòng khám, dịch vụ, bác sĩ, ca làm việc…). Giá trị mặc định lấy từ collection.

Hệ thống chặn cấp quyền khi:

- Môi trường là PROD hoặc chưa xác định.
- Base URL có dấu hiệu PROD: chứa `prod`, `production`, `prd`, `live`, `that` hoặc khớp `PROD_URL_PATTERNS` trong `.env`.
- Base URL có dấu hiệu môi trường khác với môi trường đã khai báo.
- Admin chưa tích xác minh.

Đổi Base URL hoặc môi trường sẽ tự thu hồi quyền. Backend kiểm tra lại điều kiện khi tạo lượt, khi bắt đầu chạy và trước mỗi người bệnh: nếu Admin khóa site giữa chừng, các NB còn lại bị bỏ qua.

### Lượt chạy, hàng đợi, giới hạn

- Mỗi lần bấm *Tạo người bệnh* tạo một **runId** (UUID) riêng. Trong một lượt, người bệnh được xử lý tuần tự; nhiều lượt chạy song song.
- Mỗi lượt có client SAKURA và token riêng, chỉ nằm trong bộ nhớ. Các ID nghiệp vụ được lưu theo từng người bệnh trong SQLite (`test_patient_jobs`), không dùng biến toàn cục.
- Số lượt chạy đồng thời, số lượt chờ, số NB mỗi lượt, delay tối đa, số tiền tối đa và tần suất tạo lượt được cấu hình tại **Admin → Cấu hình NB test**. Lượt vượt giới hạn chờ trong hàng đợi.
- Một bước lỗi thì người bệnh đó bị đánh dấu thất bại, ghi lại bước lỗi, HTTP status và thông báo; các bước sau không chạy, lượt vẫn tiếp tục với NB tiếp theo.
- **Thử lại có giới hạn:**
  - Đăng nhập được thử lại khi lỗi mạng.
  - Khi SAKURA trả 401, hệ thống đăng nhập lại và gửi lại request đó (request bị từ chối nên chưa được xử lý).
  - Timeout, mất kết nối hoặc 5xx ở các bước tạo dữ liệu/thu tiền **không** được thử lại, vì có thể đã tạo dữ liệu. Giao diện ghi chú cần kiểm tra trên SAKURA.
- Trạng thái lưu trong SQLite. Tải lại trang hoặc mở tab khác vẫn xem được, và các lượt đang mở được giữ trên URL (`?runs=`). Nếu backend khởi động lại khi đang chạy, lượt chuyển sang "Bị gián đoạn" và không tự chạy lại; các lượt đang chờ được đưa lại vào hàng đợi.
- Người tạo lượt hoặc Admin có thể hủy lượt. Lượt đang chạy sẽ dừng sau khi xong người bệnh hiện tại.

### Lịch sử và dọn dẹp

**Dữ liệu được lưu** (bảng `test_patient_runs`, `test_patient_jobs`):

- **Mỗi lượt:** một bản ghi tổng hợp gồm site, loại NB, số yêu cầu, thành công, thất bại, trạng thái, thời gian, số tiền tạm ứng, delay và các bước đã cấu hình.
- **Mỗi NB đã thực sự xử lý:** tên, mã BH, mã NB, mã hồ sơ, đợt điều trị, số phiếu tạm ứng, trạng thái, bước lỗi, mã lỗi (`HTTP_500`, `API_7628`, `TIMEOUT_UNCERTAIN`, `INTERRUPTED`…) và thông báo lỗi đã rút gọn, đã loại token.
- **Không lưu:** token, mật khẩu, request/response, ngày sinh, giới tính, và NB chưa được thực hiện.

**Số lần ghi database:**

- Tối đa 3 lần cho mỗi NB: bắt đầu, khi đã tạo được NB trên SAKURA (lưu mã NB ngay), và khi kết thúc.
- Tiến độ từng bước và bộ đếm của lượt đang chạy nằm trong bộ nhớ; tổng số được ghi một lần khi lượt kết thúc.
- Các lần ghi theo khóa `(run_id, seq)` nên ghi lại không tạo bản ghi trùng.
- Lỗi ghi lịch sử chỉ được ghi log; việc tạo NB vẫn tiếp tục.

**Lượt bị gián đoạn:** khi khởi động lại backend, và định kỳ 5 phút một lần, lượt "running" không còn được xử lý sẽ chuyển sang "Bị gián đoạn". Bộ đếm được tính lại từ bảng chi tiết.

**Tự động dọn dẹp:**

- Mặc định giữ **3 ngày**; Admin chọn 3 / 7 / 30 / 60 / 90 ngày tại *Admin → Cấu hình NB test*.
- Chạy khi khởi động và mỗi 5 phút, xóa theo batch 200 lượt.
- Chỉ xóa lượt đã kết thúc và quá hạn, kèm chi tiết (ON DELETE CASCADE). Không bao giờ xóa lượt đang chờ hoặc đang chạy.
- **Không gọi bất kỳ API nào của SAKURA**: người bệnh đã tạo trên SAKURA vẫn còn nguyên.
- Bảng `used_insurance_codes` không bị dọn, để mã BH không bao giờ bị cấp lại.

**Màn hình lịch sử:** phân trang 20 lượt/trang, lọc theo site, trạng thái, khoảng ngày và "chỉ lượt của tôi". Chi tiết NB chỉ được tải khi mở một lượt.

---

## 5. Bảo mật

| Hạng mục | Cách triển khai |
|---|---|
| Mật khẩu Admin | Argon2id (19 MiB, t=2), không bao giờ trả về frontend |
| Session | ID ngẫu nhiên 256-bit trong **HttpOnly, SameSite=Strict** cookie; DB chỉ lưu SHA-256 của ID |
| Hết hạn session | Admin: 30 phút không hoạt động / tối đa 8 giờ. Khách: 8 giờ |
| Session fixation | Đổi session ID khi đăng nhập và đăng xuất |
| CSRF | SameSite=Strict + kiểm tra header `Origin` + token đồng bộ `X-CSRF-Token` cho mọi request thay đổi dữ liệu |
| Brute force | Khóa 15 phút sau 5 lần sai theo tài khoản (20 lần theo IP) + rate limit |
| Admin bị khóa | Toàn bộ session bị xóa ngay; quyền được kiểm tra lại từ DB ở mỗi request |
| Admin cuối cùng | Không thể khóa/xóa Admin cuối còn hoạt động; không tự khóa/xóa chính mình |
| Mật khẩu API site | AES-256-GCM, không trả về frontend; để trống khi sửa = giữ nguyên |
| Token API | Chỉ nằm trong bộ nhớ backend, theo khóa (session, site); xóa khi đăng xuất/khóa site |
| SSRF | Chặn URL tuyệt đối, `//host`, scheme, `..`, `%2F`, ký tự điều khiển; URL sau khi ghép phải nằm dưới Base URL + tiền tố; kiểm tra IP sau khi phân giải DNS (chặn link-local/metadata, loopback, 0.0.0.0) |
| Redirect | Không tự follow; chỉ follow khi cùng origin với site, còn lại chặn |
| Giới hạn phản hồi | `MAX_RESPONSE_BYTES` (20 MB) trước giải nén, `MAX_DECOMPRESSED_BYTES` (50 MB) sau giải nén (chống gzip bomb), timeout |
| Truy cập mạng | Mặc định chỉ lắng nghe `127.0.0.1`; middleware chỉ cho IP trong `ALLOWED_CLIENT_CIDRS` |
| Log | Chỉ ghi metadata (site, status, thời gian, kích thước); tự che các trường token/password/cookie; không ghi nội dung response |
| Lịch sử | Không lưu request/response vào database |
| HTTP headers | Helmet (CSP chặt, frame-ancestors none, no-referrer...) |

### Cho máy khác trong mạng nội bộ dùng

1. Trong `.env`, đặt `HOST` là IP nội bộ của máy (vd. `10.0.5.20`) hoặc `0.0.0.0`, rồi giới hạn `ALLOWED_CLIENT_CIDRS` về đúng dải mạng nội bộ/VPN.
2. Mở port trong Windows Firewall, **chỉ** cho dải nội bộ:
   ```powershell
   New-NetFirewallRule -DisplayName "API Tool" -Direction Inbound -Protocol TCP -LocalPort 4000 -RemoteAddress 10.0.0.0/8 -Action Allow
   ```
3. Nếu đặt sau HTTPS reverse proxy (IIS/Nginx): `COOKIE_SECURE=true`, `TRUST_PROXY=true`.

### Chạy nền như dịch vụ Windows (tùy chọn)

Dùng [NSSM](https://nssm.cc/): `nssm install ApiTool "C:\Program Files\nodejs\node.exe" "C:\...\api-tool\backend\src\server.js"`, đặt *Startup directory* là `api-tool\backend`.

---

## 6. Cấu trúc thư mục

```text
api-tool/
├── backend/
│   ├── src/
│   │   ├── config/            # Đọc & kiểm tra biến môi trường
│   │   ├── database/          # Kết nối SQLite, migration, seed Admin, tạo khóa
│   │   ├── middlewares/       # session, CSRF, requireAdmin, IP allowlist, xử lý lỗi
│   │   ├── modules/
│   │   │   ├── auth/          # Đăng nhập/đăng xuất Admin, session, chống brute force
│   │   │   ├── admins/        # CRUD tài khoản Admin
│   │   │   ├── sites/         # CRUD site, khóa/tắt, mặc định, test kết nối/đăng nhập
│   │   │   ├── site-auth/     # Đăng nhập API site (MD5) + kho token trong bộ nhớ
│   │   │   ├── get-api/       # Luồng GET, xử lý gzip/JSON, format JSON giữ số lớn
│   │   │   └── vpn/           # Kiểm tra VPN theo chiến lược
│   │   ├── services/          # crypto (AES-GCM, SHA-256, MD5), password (Argon2), HTTP client an toàn
│   │   ├── utils/             # AppError, logger che dữ liệu nhạy cảm, validators, urlSafety (SSRF)
│   │   ├── app.js             # Ghép middleware & router
│   │   └── server.js          # Khởi động, dọn session hết hạn
│   ├── scripts/mock-sakura.js # Máy chủ giả lập để thử
│   └── test/                  # Kiểm thử (node:test + supertest + mock SAKURA)
├── frontend/
│   └── src/
│       ├── components/        # CodeViewer (CodeMirror), ResponseViewer, Modal, Toast...
│       ├── config/modules.js  # Danh sách module (thêm module mới tại đây)
│       ├── hooks/             # useAuth, useVpnStatus
│       ├── layouts/           # MainLayout (điều hướng theo trạng thái đăng nhập)
│       ├── pages/             # Home, GetApi, Login, Admin (Sites, Admins)
│       ├── services/          # apiClient (CSRF, xử lý lỗi), các service API
│       └── App.jsx
├── data/                      # app.db (SQLite) — không commit
├── .env / .env.example
└── README.md
```

### Thêm module mới

1. Backend: tạo `backend/src/modules/<ten>/` (routes + service), gắn vào `app.js`; API quản trị thì dùng `requireAdmin`.
2. Frontend: thêm trang trong `src/pages/<Ten>/`, khai báo trong `src/config/modules.js` và thêm route vào `App.jsx`. Module tự xuất hiện trên trang chủ và thanh điều hướng.
3. Database: thêm migration mới vào cuối `backend/src/database/migrations.js` (không sửa migration cũ).

---

## 7. API nội bộ

| Method | Endpoint | Quyền |
|---|---|---|
| GET | `/api/auth/me` | Mọi người (tạo session khách, trả CSRF token) |
| POST | `/api/auth/login`, `/api/auth/logout` | Mọi người |
| GET/POST | `/api/admins` | Admin |
| PUT | `/api/admins/:id` | Admin |
| PATCH | `/api/admins/:id/lock`, `/unlock`, `/password` | Admin |
| DELETE | `/api/admins/:id` | Admin |
| GET/POST | `/api/sites` | Admin |
| PUT/DELETE | `/api/sites/:id` | Admin |
| PATCH | `/api/sites/:id/lock`, `/unlock`, `/activate`, `/deactivate`, `/default` | Admin |
| POST | `/api/sites/:id/test-connection`, `/test-login` | Admin |
| GET | `/api/tools/sites` | Mọi người (chỉ site đang hoạt động, không bị khóa) |
| POST | `/api/tools/get-api` body `{siteId \| customSite:{baseUrl, token}, mode: file\|api, url, queryParams}` | Mọi người (cần session + CSRF) |
| POST | `/api/tools/test-connection` body `{siteId \| customSite}` | Mọi người (cần session + CSRF) |
| GET | `/api/system/vpn-status?siteId=` | Mọi người |
| GET/PUT | `/api/sites/:id/test-patient-config` | Admin |
| GET/PUT | `/api/settings/test-patients` | Admin |
| GET | `/api/test-patients/sites`, `/limits` | Mọi người (chỉ site đủ điều kiện) |
| GET/POST | `/api/test-patients/runs` | Mọi người (cần session + CSRF) |
| GET | `/api/test-patients/runs/:runId` | Mọi người |
| POST | `/api/test-patients/runs/:runId/cancel` | Người tạo lượt hoặc Admin |

---

## 8. Kiểm thử

```powershell
npm test
```

`backend/test/api.test.js` dựng máy chủ giả lập SAKURA và kiểm tra các kịch bản trong yêu cầu: Guest/Admin, đăng nhập sai, brute force, khóa tài khoản khi đang đăng nhập, session hết hạn, đăng xuất; thêm/sửa/khóa/tắt site, site mặc định; GET JSON, gzip, gzip 2 lớp, gzip hỏng, text, JSON lỗi, rỗng, 401 (thử lại 1 lần), 403/404/500, timeout, file quá lớn, query string, chặn URL tuyệt đối/traversal/redirect ngoài, token không lẫn giữa các site, VPN chưa kết nối, cookie HttpOnly, token/mật khẩu không xuất hiện trong phản hồi hoặc log. `unit.test.js` kiểm tra formatter JSON, xử lý nén, SSRF, mã hóa, MD5.

Kiểm tra thủ công trên giao diện:

1. Mở ứng dụng khi chưa đăng nhập: chỉ thấy *Trang chủ, GET API, Đăng nhập*; vào `/admin` sẽ bị chuyển sang trang đăng nhập.
2. Đăng nhập Admin: thấy *Admin*, tên tài khoản, *Đăng xuất*. Mở DevTools → Application → Cookies: cookie `apitool_sid` có cờ HttpOnly; Local/Session Storage trống.
3. Admin → Quản lý Site: thêm site, bấm *Test kết nối*, *Test đăng nhập*.
4. GET API: site mặc định được chọn sẵn; nhập URL `.gz`, bấm *Gửi*; thử tìm kiếm, ↑/↓, Thu gọn/Mở rộng, JSON/Raw, Copy, Download.
5. Ngắt OpenVPN rồi gửi lại: báo "Chưa kết nối VPN".

---

## 9. Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `Thiếu APP_ENCRYPTION_KEY` | Chạy `npm run gen:key`, dán vào `.env` |
| `Không giải mã được mật khẩu API của site` | Khóa trong `.env` đã đổi → sửa site và nhập lại mật khẩu |
| Quên mật khẩu Admin | `npm --prefix backend run seed:admin -- --reset` |
| `npm install` báo `install-scripts ... not yet covered by allowScripts` cho `argon2` / `better-sqlite3` | Hai gói này có sẵn bản build cho Windows nên thường vẫn chạy. Nếu báo lỗi khi khởi động: `npm install-scripts approve argon2 better-sqlite3` rồi `npm --prefix backend rebuild` |
| `An Application Control policy has blocked this file` khi build | Windows Smart App Control chặn file native chưa ký. Dự án dùng Vite 7 (Rollup/esbuild) vì native binding của Vite 8 (rolldown) bị chặn trên máy có chính sách này |
| Báo "Chưa kết nối VPN" dù đã kết nối | Kiểm tra `VPN_CHECK_URL` truy cập được từ máy chạy backend; thử `VPN_CHECK_MODE=tcp` |
| HTTP 403 "Truy cập bị từ chối" | IP client không nằm trong `ALLOWED_CLIENT_CIDRS` |
