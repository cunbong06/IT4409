const express = require("express");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { fail, detail, checkScalarQuery, permissionView } = require("../utils/http");

const router = express.Router();
router.use(authenticate);

// P1. GET /permissions – danh mục quyền (chỉ đọc), lọc theo resource
// Express tự sinh ETag cho response và trả 304 Not Modified khi client gửi If-None-Match khớp.
router.get("/", requirePermission("permissions:read"), async (req, res) => {
  const details = [];
  checkScalarQuery(req.query, details);
  if (req.query.resource !== undefined && !/^[a-z]+$/.test(String(req.query.resource)))
    details.push(detail("resource", "INVALID_VALUE", "resource chỉ gồm chữ thường, ví dụ users."));
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);

  const filter = req.query.resource ? { resource: req.query.resource } : {};
  const perms = await Permission.find(filter).sort({ resource: 1, code: 1 });
  res.set("Cache-Control", "private, no-cache"); // luôn hỏi lại server, dùng ETag để tránh tải lại
  res.json({ data: perms.map(permissionView), meta: { totalItems: perms.length } });
});

module.exports = router;
