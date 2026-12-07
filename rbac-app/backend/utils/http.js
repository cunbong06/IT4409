const mongoose = require("mongoose");

// Gửi lỗi theo định dạng thống nhất { error: { code, message, details? } }
function fail(res, status, code, message, details) {
  const error = { code, message };
  if (details && details.length) error.details = details;
  return res.status(status).json({ error });
}

const detail = (field, issue, message) => ({ field, issue, message });

// Body phải là một object JSON (không phải mảng / null)
const bodyOf = (req) => {
  const b = req.body;
  return b && typeof b === "object" && !Array.isArray(b) ? b : {};
};
const isBodyArray = (req) => Array.isArray(req.body);

// Lỗi cho các trường không nằm trong allow-list (chống mass assignment)
function notAllowedFields(body, allowed) {
  return Object.keys(body || {})
    .filter((k) => !allowed.includes(k))
    .map((k) => detail(k, "FIELD_NOT_ALLOWED", `Trường '${k}' không được phép gửi lên endpoint này.`));
}

const isObjectId = (id) =>
  typeof id === "string" && mongoose.isValidObjectId(id) && String(new mongoose.Types.ObjectId(id)) === id;

// Mọi tham số query phải là chuỗi đơn (chặn ?page=1&page=2 hoặc ?q[$ne]=x)
function checkScalarQuery(query, details) {
  for (const [k, v] of Object.entries(query || {})) {
    if (typeof v !== "string") details.push(detail(k, "INVALID_VALUE", `Tham số '${k}' chỉ được xuất hiện một lần, dạng chuỗi.`));
  }
}

// Đọc và kiểm tra page/limit
function parsePaging(query, details) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? 10 : Number(query.limit);
  if (!Number.isInteger(page) || page < 1) details.push(detail("page", "INVALID_VALUE", "page phải là số nguyên ≥ 1."));
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    details.push(detail("limit", "OUT_OF_RANGE", "limit phải là số nguyên trong khoảng 1–100."));
  return { page, limit };
}

// sort=-createdAt,fullName -> { createdAt: -1, fullName: 1 }
function parseSort(raw, allowed, details) {
  const sort = {};
  for (const part of String(raw).split(",").map((s) => s.trim()).filter(Boolean)) {
    const field = part.replace(/^-/, "");
    if (!allowed.includes(field)) {
      details.push(detail("sort", "FIELD_NOT_SORTABLE", `Không sắp xếp được theo '${field}'. Chỉ cho phép: ${allowed.join(", ")}.`));
      continue;
    }
    sort[field] = part.startsWith("-") ? -1 : 1;
  }
  return sort;
}

// Thoát ký tự đặc biệt trước khi đưa từ khóa vào $regex
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const pageMeta = (page, limit, totalItems) => ({
  page,
  limit,
  totalItems,
  totalPages: Math.max(1, Math.ceil(totalItems / limit)),
});

// ---- Validation dùng chung cho dữ liệu người dùng ----
const EMAIL_RE = /^\S+@\S+\.\S+$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;
const PASSWORD_RE = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

// partial = true: chỉ kiểm tra trường có trong body (PATCH)
function validateUserFields(body, details, { partial = false } = {}) {
  const has = (k) => body[k] !== undefined;
  if (!partial || has("email")) {
    if (body.email === undefined || body.email === null || body.email === "") details.push(detail("email", "REQUIRED", "Email không được để trống."));
    else if (typeof body.email !== "string" || !EMAIL_RE.test(body.email.trim()))
      details.push(detail("email", "INVALID_VALUE", "Email không đúng định dạng."));
  }
  if (!partial || has("fullName")) {
    if (body.fullName === undefined || body.fullName === null || body.fullName === "")
      details.push(detail("fullName", "REQUIRED", "Họ tên không được để trống."));
    else if (typeof body.fullName !== "string") details.push(detail("fullName", "INVALID_TYPE", "Họ tên phải là chuỗi."));
    else {
      const n = body.fullName.trim().length;
      if (n < 2 || n > 100) details.push(detail("fullName", "INVALID_LENGTH", "Họ tên phải có 2–100 ký tự."));
    }
  }
  if (has("phone") && body.phone !== null && body.phone !== "") {
    if (typeof body.phone !== "string" || !PHONE_RE.test(body.phone.trim()))
      details.push(detail("phone", "INVALID_VALUE", "Số điện thoại theo định dạng E.164, ví dụ +84912345678."));
  }
}

function validatePassword(field, value, details) {
  if (value === undefined || value === null || value === "") details.push(detail(field, "REQUIRED", "Mật khẩu không được để trống."));
  else if (typeof value !== "string") details.push(detail(field, "INVALID_TYPE", "Mật khẩu phải là chuỗi."));
  else if (!PASSWORD_RE.test(value))
    details.push(detail(field, "WEAK_PASSWORD", "Mật khẩu tối thiểu 8 ký tự, có chữ hoa, chữ số và ký tự đặc biệt."));
}

// Chuẩn hóa dữ liệu người dùng trước khi lưu
const normEmail = (e) => String(e).trim().toLowerCase();
const normPhone = (p) => (p === null || p === undefined || String(p).trim() === "" ? null : String(p).trim());

// ---- Biểu diễn tài nguyên: CHỈ chọn trường được phép trả ra ----
const roleSummary = (r) => ({ id: String(r._id), code: r.code, name: r.name });

function userView(u) {
  return {
    id: String(u._id),
    email: u.email,
    fullName: u.fullName,
    phone: u.phone ?? null,
    status: u.status,
    roles: (u.roles || []).filter((r) => r && r.code).map(roleSummary),
    lastLoginAt: u.lastLoginAt ?? null,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function roleView(r, userCount) {
  return {
    id: String(r._id),
    code: r.code,
    name: r.name,
    description: r.description ?? null,
    isSystem: r.isSystem,
    permissions: [...r.permissions],
    userCount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

const permissionView = (p) => ({ code: p.code, resource: p.resource, action: p.action, description: p.description });

module.exports = {
  fail,
  detail,
  bodyOf,
  isBodyArray,
  notAllowedFields,
  isObjectId,
  checkScalarQuery,
  parsePaging,
  parseSort,
  escapeRegex,
  pageMeta,
  validateUserFields,
  validatePassword,
  normEmail,
  normPhone,
  userView,
  roleView,
  roleSummary,
  permissionView,
};
