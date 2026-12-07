# IT4409 – Fullstack RBAC: Quản lý người dùng và phân quyền

Sinh viên: **Nguyễn Hoàng Long – 202416549**

- **Backend**: Node.js, Express 5, MongoDB (Mongoose 9), bcryptjs, jsonwebtoken. Base URL `/api/v1`.
- **Frontend**: một file `frontend/index.html` gồm React 18 (CDN), Axios và Babel standalone, không cần build.
- **Postman**: `postman/IT4409_RBAC.postman_collection.json` chứa T01–T24, mỗi request có test kiểm tra mã trạng thái.

```
rbac-app/
├── backend/
│   ├── .env.example        mẫu biến môi trường (file .env thật KHÔNG commit)
│   ├── server.js           Express app, CORS, routes, error handler
│   ├── seed.js             tạo quyền, vai trò, người dùng mẫu
│   ├── models/             Permission, Role, User
│   ├── middleware/auth.js  authenticate, requirePermission
│   ├── routes/             auth, users, roles, permissions
│   └── utils/              http.js (lỗi, phân trang, view), rbac.js (leo thang, super-admin cuối)
├── frontend/index.html
├── postman/                collection + script sinh collection
├── Ex3-RBAC-202416549-NguyenHoangLong.docx   báo cáo theo mẫu
└── README.md
```

---

## 1. Chạy ở máy local

Yêu cầu: Node.js ≥ 18. Không cần cài MongoDB lên máy, chỉ cần dùng MongoDB Atlas (mục 2.1).

```bash
cd rbac-app/backend
npm install
cp .env.example .env      # rồi sửa MONGODB_URI, JWT_SECRET
npm run seed              # XÓA và tạo lại dữ liệu mẫu
npm start                 # http://localhost:3001
```

Tạo `JWT_SECRET` ngẫu nhiên:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Frontend: mở `frontend/index.html` bằng **VS Code Live Server** (`http://127.0.0.1:5500/...`). Không mở trực tiếp bằng `file://` vì khi đó origin là `null` và bị CORS chặn. Khi chạy ở `localhost` hoặc `127.0.0.1`, frontend tự gọi `http://localhost:3001/api/v1`.

### Tài khoản mẫu (sau khi seed)

| Vai trò | Email | Mật khẩu mặc định |
|---|---|---|
| super-admin (sinh viên) | long.nh2416549@sis.hust.edu.vn | `Admin@2026` (hoặc biến `SEED_ADMIN_PASSWORD`) |
| super-admin (GV) | gv.admin@it4409.test | `GiangVien@2026` (hoặc `SEED_GV_PASSWORD`) |
| user-manager (GV) | gv.manager@it4409.test | như trên |
| auditor (GV) | gv.auditor@it4409.test | như trên |
| member (GV) | gv.member@it4409.test | như trên |
| các tài khoản khác | xem `backend/seed.js` | `User@2026` (hoặc `SEED_USER_PASSWORD`) |


### Chạy Postman collection
Import `postman/IT4409_RBAC.postman_collection.json`. Trong tab **Variables**, đặt `baseUrl` và email/mật khẩu của 4 tài khoản GV, rồi chạy **Run collection** theo đúng thứ tự (thư mục `00 Setup` chạy trước). Nên chạy `npm run seed` trước mỗi lần chạy collection.

---

## 2. Triển khai online

Kiến trúc: **Frontend** chạy trên GitHub Pages (`https://cunbong06.id.vn/rbac-app/frontend/`, vì repo IT4409 đã cấu hình Pages với tên miền riêng). **Backend** chạy trên Render (Web Service, gói Free). **CSDL** dùng MongoDB Atlas (cluster M0, miễn phí).

### 2.1. MongoDB Atlas (chỉ dùng trên web, không cài gì lên máy)
1. Vào https://cloud.mongodb.com → đăng ký hoặc đăng nhập → **Create** → chọn **M0 (Free)**, region gần nhất (ví dụ Singapore) → Create Deployment.
2. **Database Access** → Add New Database User. Theo đề, username = MSSV, password = MSSV (`202416549`). Quyền chọn *Read and write to any database*.
3. **Network Access** → Add IP Address → **Allow access from anywhere (`0.0.0.0/0`)**. Lý do: Render Free không có IP tĩnh.
4. **Database → Connect → Drivers** → copy chuỗi `mongodb+srv://...`, rồi chèn tên DB `it4409_rbac` vào trước dấu `?`:
   `mongodb+srv://202416549:202416549@<cluster>.mongodb.net/it4409_rbac?retryWrites=true&w=majority`
5. Seed dữ liệu lên Atlas từ máy local: đặt chuỗi trên vào `MONGODB_URI` trong `backend/.env`, đặt mật khẩu riêng cho bản online (PowerShell):
   ```powershell
   cd rbac-app/backend
   $env:SEED_ADMIN_PASSWORD="<mật khẩu admin>"; $env:SEED_GV_PASSWORD="<mật khẩu cho GV>"; npm run seed
   ```
6. Kiểm tra trong **Browse Collections**: có 3 collection `permissions`, `roles`, `users`; `passwordHash` đã được băm (`$2b$10$...`); `roles` là mảng ObjectId.

### 2.2. Backend trên Render
1. https://render.com → đăng nhập bằng GitHub → **New → Web Service** → chọn repo `cunbong06/IT4409`.
2. Cấu hình:
   - **Root Directory**: `rbac-app/backend`
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
   - **Health Check Path** (Advanced): `/healthz`
3. **Environment Variables**:
   | Key | Value |
   |---|---|
   | `MONGODB_URI` | chuỗi Atlas ở bước 2.1 |
   | `JWT_SECRET` | chuỗi ngẫu nhiên MỚI, khác với ở local |
   | `ACCESS_TOKEN_TTL` | `3600` |
   | `CORS_ORIGINS` | `https://cunbong06.id.vn,http://127.0.0.1:5500,http://localhost:5500` |
   | `NODE_VERSION` | `22` |
   (Không cần đặt `PORT`, Render tự cấp.)
4. Bấm **Deploy**. Khi log hiện `Connected to MongoDB` và `Server running`, URL có dạng `https://<tên-service>.onrender.com`. Kiểm tra bằng cách mở `https://<tên-service>.onrender.com/api/v1/me`: phải thấy JSON `401 UNAUTHENTICATED`.

### 2.3. Frontend trên GitHub Pages
1. URL Backend được khai báo ở một dòng trong `frontend/index.html`:
   ```js
   const BACKEND_ONLINE = "https://<tên-service>.onrender.com/api/v1";
   ```
2. Repo đã có `CNAME = cunbong06.id.vn`, nên trang sẽ chạy ở `https://cunbong06.id.vn/rbac-app/frontend/`.
   (Nếu Pages chưa bật: GitHub repo → Settings → Pages → Source: *Deploy from a branch*, branch `main`, thư mục `/ (root)`.)
3. Mở trang, đăng nhập, mở DevTools → Network để kiểm tra request đi tới Render và có preflight `OPTIONS` trả 204.

### 2.4. Lưu ý gói Free của Render
Service tự tắt sau khoảng 15 phút không có truy cập. Request đầu tiên sau đó mất khoảng 30–60 giây để khởi động lại. Trước khi demo, mở `https://<service>.onrender.com/healthz` một lần để đánh thức server.

---

## 3. Phần mở rộng đã làm
- `429 TOO_MANY_ATTEMPTS`: chặn sau 5 lần đăng nhập sai trong 15 phút (theo IP + email), kèm header `Retry-After`.
- `PATCH /me`, `PUT /me/password`, có giao diện trong tab "Hồ sơ của tôi".
- `GET /users/:userId/permissions`: quyền hiệu lực kèm vai trò cấp quyền đó.
- `GET /roles/:roleId/users`.
- `ETag` / `304 Not Modified` cho `GET /permissions`.
