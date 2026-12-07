const Role = require("../models/Role");
const User = require("../models/User");

// Mã vai trò quản trị tối cao (dữ liệu, không phải điều kiện phân quyền cho endpoint).
// Chỉ dùng để kiểm tra quy tắc BR-04 "luôn còn ít nhất 1 super-admin active".
const SUPER_ADMIN_CODE = "super-admin";

// Những quyền trong danh sách mà người gọi KHÔNG có (dùng chống leo thang đặc quyền – BR-02)
const missingPermissions = (codes, myPermissions) => [...new Set(codes)].filter((c) => !myPermissions.has(c));

const sameId = (a, b) => String(a && a._id ? a._id : a) === String(b && b._id ? b._id : b);

// user có phải super-admin active cuối cùng không (BR-04)
async function isLastSuperAdmin(user) {
  const sa = await Role.findOne({ code: SUPER_ADMIN_CODE });
  if (!sa || user.status !== "active" || !user.roles.some((r) => sameId(r, sa._id))) return false;
  const others = await User.countDocuments({ _id: { $ne: user._id }, status: "active", roles: sa._id });
  return others === 0;
}

// Gỡ roleId khỏi user có làm hệ thống mất super-admin active cuối cùng không
async function removesLastSuperAdmin(user, roleId) {
  const sa = await Role.findOne({ code: SUPER_ADMIN_CODE });
  if (!sa || !sameId(sa._id, roleId)) return false;
  return isLastSuperAdmin(user);
}

module.exports = { missingPermissions, isLastSuperAdmin, removesLastSuperAdmin, sameId, SUPER_ADMIN_CODE };
