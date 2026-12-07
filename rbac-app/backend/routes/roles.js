const express = require("express");
const Role = require("../models/Role");
const User = require("../models/User");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { missingPermissions } = require("../utils/rbac");
const {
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
  roleView,
  userView,
  permissionView,
} = require("../utils/http");

const router = express.Router();
router.use(authenticate);

const ROLE_CODE_RE = /^[a-z][a-z0-9-]{2,49}$/;

// Số người dùng (chưa bị xóa) đang mang role
const countUsers = (roleId) => User.countDocuments({ roles: roleId, status: { $ne: "deleted" } });

// Kiểm tra mảng mã quyền: đúng kiểu và tồn tại trong danh mục
async function checkPermissionList(perms) {
  if (!Array.isArray(perms) || !perms.every((p) => typeof p === "string"))
    return { status: 400, code: "VALIDATION_ERROR", message: "Dữ liệu đầu vào không hợp lệ.", details: [detail("permissions", "INVALID_TYPE", "permissions phải là mảng mã quyền.")] };
  const known = new Set((await Permission.find({ code: { $in: perms } })).map((p) => p.code));
  const unknown = [...new Set(perms)].filter((p) => !known.has(p));
  if (unknown.length)
    return {
      status: 400,
      code: "PERMISSION_NOT_FOUND",
      message: `Quyền không tồn tại: ${unknown.join(", ")}.`,
      details: unknown.map((p) => detail("permissions", "NOT_FOUND", `Quyền '${p}' không tồn tại.`)),
    };
  return null;
}

// Kiểm tra name / description (dùng cho POST và PATCH)
function validateRoleFields(body, details, { partial = false } = {}) {
  if (!partial || "name" in body) {
    if (typeof body.name !== "string" || !body.name.trim()) details.push(detail("name", "REQUIRED", "Tên vai trò không được để trống."));
    else if (body.name.trim().length < 2 || body.name.trim().length > 100)
      details.push(detail("name", "INVALID_LENGTH", "Tên vai trò phải có 2–100 ký tự."));
  }
  if ("description" in body && body.description !== null && typeof body.description !== "string")
    details.push(detail("description", "INVALID_TYPE", "Mô tả phải là chuỗi."));
}
const normDesc = (d) => (d === undefined || d === null || String(d).trim() === "" ? null : String(d).trim());

async function loadRole(req, res, next) {
  const { roleId } = req.params;
  const role = isObjectId(roleId) ? await Role.findById(roleId) : null;
  if (!role) return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
  req.role = role;
  next();
}

const invalidBody = (res) =>
  fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", [detail("body", "INVALID_TYPE", "Body phải là một object JSON.")]);

// R1. GET /roles
router.get("/", requirePermission("roles:read"), async (req, res) => {
  const q = req.query;
  const details = [];
  checkScalarQuery(q, details);
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);
  const { page, limit } = parsePaging(q, details);
  const sort = parseSort(q.sort || "name", ["name", "code", "createdAt"], details);
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);

  const filter = {};
  if (q.q && q.q.trim()) {
    const re = { $regex: escapeRegex(q.q.trim()), $options: "i" };
    filter.$or = [{ name: re }, { code: re }];
  }
  const [roles, totalItems] = await Promise.all([
    Role.find(filter).sort({ ...sort, _id: 1 }).skip((page - 1) * limit).limit(limit),
    Role.countDocuments(filter),
  ]);
  const counts = await Promise.all(roles.map((r) => countUsers(r._id)));
  res.json({ data: roles.map((r, i) => roleView(r, counts[i])), meta: pageMeta(page, limit, totalItems) });
});

// R2. POST /roles
router.post("/", requirePermission("roles:create"), async (req, res) => {
  if (isBodyArray(req)) return invalidBody(res);
  const body = bodyOf(req);
  const details = notAllowedFields(body, ["code", "name", "description", "permissions"]);
  if (typeof body.code !== "string" || !body.code.trim()) details.push(detail("code", "REQUIRED", "Mã vai trò không được để trống."));
  else if (!ROLE_CODE_RE.test(body.code.trim()))
    details.push(detail("code", "INVALID_VALUE", "Mã vai trò: chữ thường, số, gạch nối; 3–50 ký tự; bắt đầu bằng chữ."));
  validateRoleFields(body, details);
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  const perms = body.permissions === undefined ? [] : body.permissions;
  const bad = await checkPermissionList(perms);
  if (bad) return fail(res, bad.status, bad.code, bad.message, bad.details);

  // Chống leo thang: chỉ được cấp cho vai trò những quyền mình có (BR-02)
  const missing = missingPermissions(perms, req.permissions);
  if (missing.length) return fail(res, 403, "PRIVILEGE_ESCALATION", `Bạn không thể cấp quyền mình không có: ${missing.join(", ")}.`);

  const code = body.code.trim();
  if (await Role.exists({ code }))
    return fail(res, 409, "ROLE_CODE_EXISTS", "Mã vai trò đã tồn tại.", [detail("code", "DUPLICATE", "Mã vai trò đã tồn tại.")]);

  const role = await Role.create({ code, name: body.name.trim(), description: normDesc(body.description), permissions: [...new Set(perms)] });
  res.status(201).location(`${req.baseUrl}/${role._id}`).json(roleView(role, 0));
});

// R3. GET /roles/:roleId
router.get("/:roleId", requirePermission("roles:read"), loadRole, async (req, res) => {
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// R4. PATCH /roles/:roleId – chỉ name, description
router.patch("/:roleId", requirePermission("roles:update"), loadRole, async (req, res) => {
  if (isBodyArray(req)) return invalidBody(res);
  const body = bodyOf(req);
  const details = notAllowedFields(body, ["name", "description"]);
  validateRoleFields(body, details, { partial: true });
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  if ("name" in body) req.role.name = body.name.trim();
  if ("description" in body) req.role.description = normDesc(body.description);
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// R5. DELETE /roles/:roleId
router.delete("/:roleId", requirePermission("roles:delete"), loadRole, async (req, res) => {
  if (req.role.isSystem) return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể xóa vai trò hệ thống.");
  const n = await countUsers(req.role._id);
  if (n > 0) return fail(res, 409, "ROLE_IN_USE", `Vai trò đang được gán cho ${n} người dùng, hãy gỡ trước khi xóa.`);
  // Dọn tham chiếu còn sót ở tài khoản đã xóa mềm
  await User.updateMany({ roles: req.role._id }, { $pull: { roles: req.role._id } });
  await req.role.deleteOne();
  res.status(204).end();
});

// RP1. GET /roles/:roleId/permissions
router.get("/:roleId/permissions", requirePermission("roles:read"), loadRole, async (req, res) => {
  const perms = await Permission.find({ code: { $in: req.role.permissions } }).sort({ resource: 1, code: 1 });
  res.json({ data: perms.map(permissionView), meta: { totalItems: perms.length } });
});

// RP2. PUT /roles/:roleId/permissions – thay toàn bộ bộ quyền
router.put("/:roleId/permissions", requirePermission("roles:update"), loadRole, async (req, res) => {
  if (isBodyArray(req)) return invalidBody(res);
  const body = bodyOf(req);
  const details = notAllowedFields(body, ["permissions"]);
  if (body.permissions === undefined) details.push(detail("permissions", "REQUIRED", "Thiếu permissions."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  const bad = await checkPermissionList(body.permissions);
  if (bad) return fail(res, bad.status, bad.code, bad.message, bad.details);

  if (req.role.isSystem) return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể đổi bộ quyền của vai trò hệ thống.");

  // Chống leo thang trên PHẦN THAY ĐỔI: quyền thêm vào và quyền bị bớt đi
  const next = [...new Set(body.permissions)];
  const added = next.filter((p) => !req.role.permissions.includes(p));
  const removed = req.role.permissions.filter((p) => !next.includes(p));
  const missing = missingPermissions([...added, ...removed], req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Bạn không thể thêm/bớt quyền mình không có: ${missing.join(", ")}.`);

  req.role.permissions = next;
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// Mở rộng: GET /roles/:roleId/users – người dùng đang mang vai trò
router.get("/:roleId/users", requirePermission("roles:read", "users:read"), loadRole, async (req, res) => {
  const users = await User.find({ roles: req.role._id, status: { $ne: "deleted" } }).sort({ fullName: 1 }).populate("roles");
  res.json({ data: users.map(userView), meta: { totalItems: users.length } });
});

module.exports = router;
