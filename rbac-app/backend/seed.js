// Tạo dữ liệu mẫu: node seed.js  (XÓA dữ liệu cũ của 3 collection rồi tạo lại)
//
// Mật khẩu KHÔNG ghi cứng cho bản online: đặt qua biến môi trường khi seed lên Atlas.
//   SEED_ADMIN_PASSWORD  – tài khoản của sinh viên (super-admin)
//   SEED_GV_PASSWORD     – 4 tài khoản dành cho giảng viên kiểm tra
//   SEED_USER_PASSWORD   – các tài khoản còn lại
// Nếu không đặt, dùng giá trị mặc định bên dưới (chỉ nên dùng ở máy local).
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Permission = require("./models/Permission");
const Role = require("./models/Role");
const User = require("./models/User");

const PW = {
  admin: process.env.SEED_ADMIN_PASSWORD || "Admin@2026",
  gv: process.env.SEED_GV_PASSWORD || "GiangVien@2026",
  user: process.env.SEED_USER_PASSWORD || "User@2026",
};

const PERMISSIONS = [
  ["users:read", "Xem danh sách và chi tiết người dùng"],
  ["users:create", "Tạo người dùng"],
  ["users:update", "Sửa thông tin, khóa/mở khóa người dùng"],
  ["users:delete", "Xóa người dùng"],
  ["roles:read", "Xem vai trò và quyền của vai trò"],
  ["roles:create", "Tạo vai trò"],
  ["roles:update", "Sửa vai trò, thay bộ quyền của vai trò"],
  ["roles:delete", "Xóa vai trò"],
  ["roles:assign", "Gán / gỡ vai trò cho người dùng"],
  ["permissions:read", "Xem danh mục quyền"],
].map(([code, description]) => ({ code, resource: code.split(":")[0], action: code.split(":")[1], description }));

// Ma trận quyền mục II.1.5
const ROLES = [
  {
    code: "super-admin",
    name: "Quản trị viên tối cao",
    description: "Toàn quyền hệ thống",
    isSystem: true,
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: "user-manager",
    name: "Quản lý người dùng",
    description: "Quản lý tài khoản và gán vai trò",
    isSystem: true,
    permissions: ["users:read", "users:create", "users:update", "roles:read", "roles:assign", "permissions:read"],
  },
  {
    code: "auditor",
    name: "Kiểm toán viên",
    description: "Chỉ xem người dùng, vai trò và quyền",
    isSystem: true,
    permissions: ["users:read", "roles:read", "permissions:read"],
  },
  { code: "member", name: "Thành viên", description: "Người dùng thông thường", isSystem: true, permissions: [] },
  // Vai trò tự tạo (không phải hệ thống) – yêu cầu mục 1.11
  {
    code: "tro-giang",
    name: "Trợ giảng",
    description: "Hỗ trợ xem danh sách người dùng",
    isSystem: false,
    permissions: ["users:read", "roles:read"],
  },
];

// Dữ liệu tối thiểu (mục 1.11). Bản thân ở vị trí đầu tiên.
const USERS = [
  { email: "long.nh2416549@sis.hust.edu.vn", fullName: "Nguyễn Hoàng Long", phone: null, password: PW.admin, roles: ["super-admin"] },
  // Thành viên nhóm BTL
  { email: "dung.nt235053@sis.hust.edu.vn", fullName: "Nguyễn Trí Dũng", password: PW.user, roles: ["user-manager"] },
  { email: "phuc.ch235398@sis.hust.edu.vn", fullName: "Cao Hữu Phúc", password: PW.user, roles: ["auditor"] },
  // Các bạn ngồi xung quanh
  { email: "minh.nd2416567@sis.hust.edu.vn", fullName: "Nguyễn Đăng Minh", password: PW.user, roles: ["member", "tro-giang"] },
  { email: "minh.la2416561@sis.hust.edu.vn", fullName: "Lê Anh Minh", password: PW.user, roles: ["member"] },
  { email: "huy.vx2416518@sis.hust.edu.vn", fullName: "Vũ Xuân Huy", password: PW.user, roles: ["member"], status: "locked" },
  // 4 tài khoản cho giảng viên kiểm tra bản online (mẫu báo cáo mục 1.2)
  { email: "gv.admin@it4409.test", fullName: "Giảng viên Admin", password: PW.gv, roles: ["super-admin"] },
  { email: "gv.manager@it4409.test", fullName: "Giảng viên Manager", password: PW.gv, roles: ["user-manager"] },
  { email: "gv.auditor@it4409.test", fullName: "Giảng viên Auditor", password: PW.gv, roles: ["auditor"] },
  { email: "gv.member@it4409.test", fullName: "Giảng viên Member", password: PW.gv, roles: ["member"] },
];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  await Promise.all([Permission.deleteMany({}), Role.deleteMany({}), User.deleteMany({})]);
  await Promise.all([Permission.init(), Role.init(), User.init()]); // tạo unique index

  await Permission.insertMany(PERMISSIONS);
  const roles = await Role.insertMany(ROLES);
  const roleId = Object.fromEntries(roles.map((r) => [r.code, r._id]));

  // Tạo tuần tự theo thứ tự NGƯỢC: sinh viên được tạo sau cùng nên đứng đầu danh sách
  // (danh sách mặc định sắp xếp -createdAt, mới nhất trước)
  for (const u of [...USERS].reverse()) {
    await User.create({
      email: u.email,
      fullName: u.fullName,
      phone: u.phone ?? null,
      status: u.status || "active",
      passwordHash: await bcrypt.hash(u.password, 10),
      roles: u.roles.map((code) => roleId[code]),
    });
  }
  console.log(`Đã tạo ${PERMISSIONS.length} quyền, ${roles.length} vai trò, ${USERS.length} người dùng.`);
  await mongoose.disconnect();
}

(async () => {
  try {
    await main();
  } catch (err) {
    console.error("Seed lỗi:", err.message);
    await mongoose.disconnect();
    process.exit(1);
  }
})();
