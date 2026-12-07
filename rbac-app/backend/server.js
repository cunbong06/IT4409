require("dotenv").config({ quiet: true });
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const { fail, detail } = require("./utils/http");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1); // chạy sau reverse proxy của host (Render…)

// CORS: chỉ cho phép các origin trong danh sách trắng (KHÔNG dùng cors() mở cho mọi origin)
const allowed = (process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || allowed.includes(origin)),
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Authorization", "Content-Type"],
    exposedHeaders: ["Location"],
    maxAge: 600,
  })
);
app.use(express.json({ limit: "100kb" }));

// Kiểm tra sống cho host (không thuộc API)
app.get("/healthz", (req, res) => res.json({ status: "ok" }));

// Routes
app.use("/api/v1", require("./routes/auth")); // /auth/tokens, /me
app.use("/api/v1/users", require("./routes/users"));
app.use("/api/v1/roles", require("./routes/roles"));
app.use("/api/v1/permissions", require("./routes/permissions"));

// 404 cho endpoint không tồn tại
app.use((req, res) => fail(res, 404, "ENDPOINT_NOT_FOUND", `Không có endpoint ${req.method} ${req.path}.`));

// Error handler chung (Express 5 tự chuyển lỗi của hàm async tới đây)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") return fail(res, 400, "MALFORMED_JSON", "Body không phải JSON hợp lệ.");
  if (err.type === "entity.too.large") return fail(res, 413, "PAYLOAD_TOO_LARGE", "Body vượt quá 100kb.");
  if (err.name === "ValidationError") {
    const details = Object.values(err.errors).map((e) =>
      detail(e.path, e.kind === "required" ? "REQUIRED" : "INVALID_VALUE", e.message)
    );
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }
  if (err.name === "CastError") return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", [detail(err.path, "INVALID_TYPE", "Sai kiểu dữ liệu.")]);
  if (err.code === 11000) {
    // Xác định trường bị trùng từ unique index
    const key = Object.keys(err.keyPattern || err.keyValue || {})[0];
    if (key === "email") return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.", [detail("email", "DUPLICATE", "Email đã được sử dụng.")]);
    if (key === "code") return fail(res, 409, "ROLE_CODE_EXISTS", "Mã vai trò đã tồn tại.", [detail("code", "DUPLICATE", "Mã vai trò đã tồn tại.")]);
    return fail(res, 409, "CONFLICT", "Dữ liệu bị trùng.");
  }
  console.error(err); // chi tiết chỉ ghi log phía server
  fail(res, 500, "INTERNAL_ERROR", "Đã có lỗi phía server. Vui lòng thử lại sau.");
});

const PORT = Number(process.env.PORT || 3001);

async function start() {
  if (!process.env.JWT_SECRET) throw new Error("Thiếu biến môi trường JWT_SECRET");
  if (!process.env.MONGODB_URI) throw new Error("Thiếu biến môi trường MONGODB_URI");
  console.log("Connecting to MongoDB...");
  // Báo lỗi sau 10 giây nếu không tới được cluster (sai IP Access List, sai mật khẩu…)
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  console.log("Connected to MongoDB");
  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
}

if (require.main === module) {
  (async () => {
    try {
      await start();
    } catch (err) {
      console.error("Startup error:", err.message);
      process.exit(1);
    }
  })();
}

module.exports = app;
