const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");
const {
  fail,
  detail,
  bodyOf,
  notAllowedFields,
  validateUserFields,
  validatePassword,
  normPhone,
  userView,
} = require("../utils/http");

const router = express.Router();
const ACCESS_TTL = Number(process.env.ACCESS_TOKEN_TTL || 3600);

// ---- Mở rộng: giới hạn số lần đăng nhập sai (429) ----
const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const failedLogins = new Map(); // key "ip|email" -> { count, first }

function tooManyAttempts(key) {
  const rec = failedLogins.get(key);
  if (!rec) return 0;
  const waitMs = rec.first + WINDOW_MS - Date.now();
  if (waitMs <= 0) {
    failedLogins.delete(key);
    return 0;
  }
  return rec.count >= MAX_FAILS ? Math.ceil(waitMs / 1000) : 0;
}
function recordFail(key) {
  const rec = failedLogins.get(key);
  if (!rec || rec.first + WINDOW_MS < Date.now()) failedLogins.set(key, { count: 1, first: Date.now() });
  else rec.count += 1;
}

// A1. POST /auth/tokens – Đăng nhập
router.post("/auth/tokens", async (req, res) => {
  const { grantType, email, password } = bodyOf(req);
  const details = [];
  if (grantType !== "password") details.push(detail("grantType", "UNSUPPORTED", "grantType phải là 'password'."));
  if (!email || typeof email !== "string") details.push(detail("email", "REQUIRED", "Thiếu email."));
  if (!password || typeof password !== "string") details.push(detail("password", "REQUIRED", "Thiếu mật khẩu."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  const normalized = email.trim().toLowerCase();
  const key = `${req.ip}|${normalized}`;
  const retryAfter = tooManyAttempts(key);
  if (retryAfter) {
    res.set("Retry-After", String(retryAfter));
    return fail(res, 429, "TOO_MANY_ATTEMPTS", `Đăng nhập sai quá ${MAX_FAILS} lần. Thử lại sau ${Math.ceil(retryAfter / 60)} phút.`);
  }

  // Tài khoản deleted coi như không tồn tại (BR-08)
  const user = await User.findOne({ email: normalized, status: { $ne: "deleted" } }).select("+passwordHash");
  const ok = user && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) {
    recordFail(key);
    // Sai email hay sai mật khẩu đều cùng một thông điệp (chống dò tài khoản)
    return fail(res, 401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng.");
  }
  failedLogins.delete(key);
  if (user.status === "locked") return fail(res, 403, "ACCOUNT_LOCKED", "Tài khoản đã bị khóa. Liên hệ quản trị viên.");

  user.lastLoginAt = new Date();
  await user.save();

  // Payload chỉ chứa sub – KHÔNG nhúng quyền vào token (BR-07)
  const accessToken = jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: ACCESS_TTL, algorithm: "HS256" });
  res.set("Cache-Control", "no-store");
  res.json({ tokenType: "Bearer", accessToken, expiresIn: ACCESS_TTL });
});

const meView = (req) => ({ ...userView(req.user), permissions: [...req.permissions].sort() });

// M1. GET /me – Hồ sơ + vai trò + quyền hiệu lực
router.get("/me", authenticate, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(meView(req));
});

// Mở rộng: PATCH /me – tự sửa họ tên, số điện thoại
router.patch("/me", authenticate, async (req, res) => {
  const body = bodyOf(req);
  const details = notAllowedFields(body, ["fullName", "phone"]);
  validateUserFields(body, details, { partial: true });
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  if ("fullName" in body) req.user.fullName = body.fullName.trim();
  if ("phone" in body) req.user.phone = normPhone(body.phone);
  await req.user.save();
  res.json(meView(req));
});

// Mở rộng: PUT /me/password – đổi mật khẩu của chính mình
router.put("/me/password", authenticate, async (req, res) => {
  const body = bodyOf(req);
  const details = notAllowedFields(body, ["currentPassword", "newPassword"]);
  if (!body.currentPassword || typeof body.currentPassword !== "string")
    details.push(detail("currentPassword", "REQUIRED", "Thiếu mật khẩu hiện tại."));
  validatePassword("newPassword", body.newPassword, details);
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  const user = await User.findById(req.user._id).select("+passwordHash");
  if (!(await bcrypt.compare(body.currentPassword, user.passwordHash)))
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", [
      detail("currentPassword", "INVALID_VALUE", "Mật khẩu hiện tại không đúng."),
    ]);
  user.passwordHash = await bcrypt.hash(body.newPassword, 10);
  await user.save();
  res.status(204).end();
});

module.exports = router;
