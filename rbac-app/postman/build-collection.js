// Sinh file Postman collection T01–T24: node postman/build-collection.js
// Mỗi request có test kiểm tra mã trạng thái (và error.code khi có).
const fs = require("fs");
const path = require("path");

const H_JSON = { key: "Content-Type", value: "application/json" };
const bearer = (v) => ({ type: "bearer", bearer: [{ key: "token", value: `{{${v}}}`, type: "string" }] });
const NOAUTH = { type: "noauth" };

function url(raw) {
  // raw dạng "/users?page=2&limit=3"
  const [p, qs] = raw.split("?");
  const u = { raw: `{{baseUrl}}${raw}`, host: ["{{baseUrl}}"], path: p.split("/").filter(Boolean) };
  if (qs) u.query = qs.split("&").map((kv) => { const [key, value = ""] = kv.split("="); return { key, value }; });
  return u;
}

function item(name, { method = "GET", path: p, token, body, rawBody, headers = [], tests = [], pre = [] }) {
  const request = { method, header: [...headers], url: url(p), auth: token ? bearer(token) : NOAUTH };
  if (body !== undefined || rawBody !== undefined) {
    request.header.push(H_JSON);
    request.body = { mode: "raw", raw: rawBody !== undefined ? rawBody : JSON.stringify(body, null, 2), options: { raw: { language: "json" } } };
  }
  const event = [];
  if (pre.length) event.push({ listen: "prerequest", script: { type: "text/javascript", exec: pre } });
  if (tests.length) event.push({ listen: "test", script: { type: "text/javascript", exec: tests } });
  return { name, event, request };
}

// Các đoạn test dùng lại
const status = (code) => `pm.test("Status ${code}", () => pm.response.to.have.status(${code}));`;
const errCode = (code) => `pm.test("error.code = ${code}", () => pm.expect(pm.response.json().error.code).to.eql("${code}"));`;
const expectErr = (s, code) => [status(s), errCode(code)];

const login = (label, emailVar, pwVar, tokenVar) =>
  item(`Setup – Đăng nhập ${label}`, {
    method: "POST",
    path: "/auth/tokens",
    body: { grantType: "password", email: `{{${emailVar}}}`, password: `{{${pwVar}}}` },
    tests: [status(200), `pm.collectionVariables.set("${tokenVar}", pm.response.json().accessToken);`],
  });

const items = [
  {
    name: "00 Setup (chạy trước)",
    item: [
      login("super-admin", "saEmail", "saPassword", "tokenSA"),
      login("user-manager", "umEmail", "umPassword", "tokenUM"),
      login("auditor", "auEmail", "auPassword", "tokenAU"),
      login("member", "meEmail", "mePassword", "tokenME"),
      item("Setup – GET /me (user-manager) lưu id", {
        path: "/me",
        token: "tokenUM",
        tests: [
          status(200),
          `const me = pm.response.json();`,
          `pm.test("Không có passwordHash", () => pm.expect(me).to.not.have.property("passwordHash"));`,
          `pm.test("Có permissions", () => pm.expect(me.permissions).to.be.an("array"));`,
          `pm.collectionVariables.set("umId", me.id);`,
        ],
      }),
      item("Setup – GET /roles lưu roleId", {
        path: "/roles?limit=100",
        token: "tokenSA",
        tests: [
          status(200),
          `const byCode = Object.fromEntries(pm.response.json().data.map((r) => [r.code, r]));`,
          `pm.collectionVariables.set("roleSuperAdmin", byCode["super-admin"].id);`,
          `pm.collectionVariables.set("roleUserManager", byCode["user-manager"].id);`,
          `pm.collectionVariables.set("roleAuditor", byCode["auditor"].id);`,
          `pm.collectionVariables.set("roleMember", byCode["member"].id);`,
          `const inUse = pm.response.json().data.find((r) => !r.isSystem && r.userCount > 0);`,
          `pm.test("Có vai trò tự tạo đang được gán", () => pm.expect(inUse).to.be.ok);`,
          `pm.collectionVariables.set("roleCustomInUse", inUse.id);`,
          `pm.collectionVariables.set("runId", Date.now());`,
        ],
      }),
    ],
  },
  item("T01 GET /users không có token → 401", { path: "/users", tests: expectErr(401, "UNAUTHENTICATED") }),
  item("T02 GET /users member → 403", { path: "/users", token: "tokenME", tests: expectErr(403, "FORBIDDEN") }),
  item("T03 GET /users?page=2&limit=3&sort=fullName auditor → 200", {
    path: "/users?page=2&limit=3&sort=fullName",
    token: "tokenAU",
    tests: [
      status(200),
      `const { data: rows, meta } = pm.response.json();`,
      `pm.test("meta đúng", () => { pm.expect(meta.page).to.eql(2); pm.expect(meta.limit).to.eql(3); pm.expect(meta.totalPages).to.eql(Math.max(1, Math.ceil(meta.totalItems / 3))); });`,
      `pm.test("Tối đa 3 bản ghi", () => pm.expect(rows.length).to.be.at.most(3));`,
      `pm.test("Sắp xếp theo fullName tăng dần", () => { const n = rows.map((u) => u.fullName); for (let i = 1; i < n.length; i++) pm.expect(n[i - 1] <= n[i]).to.be.true; });`,
      `pm.test("Không lộ _id, __v, passwordHash", () => rows.forEach((u) => { pm.expect(u).to.not.have.any.keys("_id", "__v", "passwordHash"); }));`,
    ],
  }),
  item("T04 GET /users?q=nguyen&status=active auditor → 200", {
    path: "/users?q=nguyen&status=active",
    token: "tokenAU",
    tests: [
      status(200),
      `const strip = (s) => s.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();`,
      `pm.test("Chỉ bản ghi khớp q và status", () => pm.response.json().data.forEach((u) => {`,
      `  pm.expect(u.status).to.eql("active");`,
      `  pm.expect((u.email + " " + strip(u.fullName)).toLowerCase()).to.include("nguyen");`,
      `}));`,
    ],
  }),
  item("T05 GET /users?limit=500 auditor → 400", { path: "/users?limit=500", token: "tokenAU", tests: expectErr(400, "INVALID_QUERY_PARAMETER") }),
  item("T06 POST /users hợp lệ user-manager → 201", {
    method: "POST",
    path: "/users",
    token: "tokenUM",
    body: { email: "test.{{runId}}@sis.hust.edu.vn", fullName: "Người Dùng Test", phone: "+84901112233", password: "Init@2026", roleIds: ["{{roleMember}}"] },
    tests: [
      status(201),
      `const u = pm.response.json();`,
      `pm.test("Có header Location", () => pm.expect(pm.response.headers.get("Location")).to.eql("/api/v1/users/" + u.id));`,
      `pm.test("Không có passwordHash", () => pm.expect(u).to.not.have.any.keys("passwordHash", "password"));`,
      `pm.collectionVariables.set("newUserId", u.id);`,
      `pm.collectionVariables.set("newUserEmail", u.email);`,
    ],
  }),
  item("T07 POST /users trùng email → 409", {
    method: "POST",
    path: "/users",
    token: "tokenUM",
    body: { email: "{{newUserEmail}}", fullName: "Trùng Email", password: "Init@2026" },
    tests: expectErr(409, "EMAIL_ALREADY_EXISTS"),
  }),
  item("T08 POST /users mật khẩu 123 → 400 WEAK_PASSWORD", {
    method: "POST",
    path: "/users",
    token: "tokenUM",
    body: { email: "weak.{{runId}}@sis.hust.edu.vn", fullName: "Mật Khẩu Yếu", password: "123" },
    tests: [
      ...expectErr(400, "VALIDATION_ERROR"),
      `pm.test("issue WEAK_PASSWORD", () => pm.expect(pm.response.json().error.details.some((d) => d.field === "password" && d.issue === "WEAK_PASSWORD")).to.be.true);`,
    ],
  }),
  item("T09 POST /users kèm roleIds super-admin → 403", {
    method: "POST",
    path: "/users",
    token: "tokenUM",
    body: { email: "esc.{{runId}}@sis.hust.edu.vn", fullName: "Leo Thang", password: "Init@2026", roleIds: ["{{roleSuperAdmin}}"] },
    tests: expectErr(403, "PRIVILEGE_ESCALATION"),
  }),
  item("T10 PATCH /users/:id { phone } → 200, trường khác giữ nguyên", {
    method: "PATCH",
    path: "/users/{{newUserId}}",
    token: "tokenUM",
    body: { phone: "+84911222333" },
    tests: [
      status(200),
      `const u = pm.response.json();`,
      `pm.test("phone đã đổi", () => pm.expect(u.phone).to.eql("+84911222333"));`,
      `pm.test("fullName, email giữ nguyên", () => { pm.expect(u.fullName).to.eql("Người Dùng Test"); pm.expect(u.email).to.eql(pm.collectionVariables.get("newUserEmail")); });`,
    ],
  }),
  item("T11 PATCH /users/:id { roles } → 400 FIELD_NOT_ALLOWED", {
    method: "PATCH",
    path: "/users/{{newUserId}}",
    token: "tokenUM",
    body: { roles: ["{{roleSuperAdmin}}"] },
    tests: [
      status(400),
      `pm.test("FIELD_NOT_ALLOWED", () => pm.expect(pm.response.json().error.details.some((d) => d.field === "roles" && d.issue === "FIELD_NOT_ALLOWED")).to.be.true);`,
    ],
  }),
  item("T12 PATCH /users/<chính mình> locked → 403", {
    method: "PATCH",
    path: "/users/{{umId}}",
    token: "tokenUM",
    body: { status: "locked" },
    tests: expectErr(403, "SELF_ACTION_FORBIDDEN"),
  }),
  item("T13a PUT /users/:id/roles/<auditor> lần 1 → 204", { method: "PUT", path: "/users/{{newUserId}}/roles/{{roleAuditor}}", token: "tokenUM", tests: [status(204)] }),
  item("T13b PUT /users/:id/roles/<auditor> lần 2 → 204", { method: "PUT", path: "/users/{{newUserId}}/roles/{{roleAuditor}}", token: "tokenUM", tests: [status(204)] }),
  item("T13c GET /users/:id/roles → auditor không bị trùng", {
    path: "/users/{{newUserId}}/roles",
    token: "tokenUM",
    tests: [
      status(200),
      `const ids = pm.response.json().data.map((r) => r.id);`,
      `pm.test("auditor xuất hiện đúng 1 lần", () => pm.expect(ids.filter((id) => id === pm.collectionVariables.get("roleAuditor")).length).to.eql(1));`,
    ],
  }),
  item("T14 PUT /users/:id/roles/<super-admin> user-manager → 403", {
    method: "PUT",
    path: "/users/{{newUserId}}/roles/{{roleSuperAdmin}}",
    token: "tokenUM",
    tests: expectErr(403, "PRIVILEGE_ESCALATION"),
  }),
  {
    name: "T15 Gỡ vai trò có hiệu lực ngay",
    item: [
      item("T15a super-admin tạo user A (user-manager)", {
        method: "POST",
        path: "/users",
        token: "tokenSA",
        body: { email: "a.{{runId}}@sis.hust.edu.vn", fullName: "Người Dùng A", password: "Init@2026", roleIds: ["{{roleUserManager}}"] },
        tests: [status(201), `pm.collectionVariables.set("userAId", pm.response.json().id);`, `pm.collectionVariables.set("userAEmail", pm.response.json().email);`],
      }),
      item("T15b A đăng nhập", {
        method: "POST",
        path: "/auth/tokens",
        body: { grantType: "password", email: "{{userAEmail}}", password: "Init@2026" },
        tests: [status(200), `pm.collectionVariables.set("tokenA", pm.response.json().accessToken);`],
      }),
      item("T15c A GET /users → 200 (trước khi gỡ)", { path: "/users", token: "tokenA", tests: [status(200)] }),
      item("T15d super-admin gỡ user-manager của A → 204", {
        method: "DELETE",
        path: "/users/{{userAId}}/roles/{{roleUserManager}}",
        token: "tokenSA",
        tests: [status(204)],
      }),
      item("T15e A GET /users bằng token cũ → 403 ngay", { path: "/users", token: "tokenA", tests: expectErr(403, "FORBIDDEN") }),
    ],
  },
  item("T16 DELETE /users/:id user-manager → 403", { method: "DELETE", path: "/users/{{newUserId}}", token: "tokenUM", tests: expectErr(403, "FORBIDDEN") }),
  {
    name: "T17 Xóa mềm",
    item: [
      item("T17a DELETE /users/:id super-admin → 204", { method: "DELETE", path: "/users/{{newUserId}}", token: "tokenSA", tests: [status(204), `pm.test("Không có body", () => pm.expect(pm.response.text()).to.eql(""));`] }),
      item("T17b GET /users/:id → 404", { path: "/users/{{newUserId}}", token: "tokenSA", tests: expectErr(404, "USER_NOT_FOUND") }),
      item("T17c Đăng nhập user đã xóa → 401", {
        method: "POST",
        path: "/auth/tokens",
        body: { grantType: "password", email: "{{newUserEmail}}", password: "Init@2026" },
        tests: expectErr(401, "INVALID_CREDENTIALS"),
      }),
    ],
  },
  item("T18 GET /users/abc → 404 (không phải 500)", { path: "/users/abc", token: "tokenSA", tests: expectErr(404, "USER_NOT_FOUND") }),
  item("T19 POST /roles mã trùng → 409", {
    method: "POST",
    path: "/roles",
    token: "tokenSA",
    body: { code: "member", name: "Trùng mã", permissions: [] },
    tests: expectErr(409, "ROLE_CODE_EXISTS"),
  }),
  item("T20 PUT /roles/<member>/permissions → 409", {
    method: "PUT",
    path: "/roles/{{roleMember}}/permissions",
    token: "tokenSA",
    body: { permissions: ["users:read"] },
    tests: expectErr(409, "SYSTEM_ROLE_PROTECTED"),
  }),
  item("T21 DELETE /roles/<vai trò đang dùng> → 409", { method: "DELETE", path: "/roles/{{roleCustomInUse}}", token: "tokenSA", tests: expectErr(409, "ROLE_IN_USE") }),
  item("T22 PUT /roles/:id/permissions có users:fly → 400", {
    method: "PUT",
    path: "/roles/{{roleCustomInUse}}/permissions",
    token: "tokenSA",
    body: { permissions: ["users:read", "users:fly"] },
    tests: expectErr(400, "PERMISSION_NOT_FOUND"),
  }),
  item("T23 member gửi X-User-Role: admin → vẫn 403", {
    path: "/users",
    token: "tokenME",
    headers: [{ key: "X-User-Role", value: "admin" }],
    tests: expectErr(403, "FORBIDDEN"),
  }),
  item("T24 POST /users body JSON hỏng → 400", {
    method: "POST",
    path: "/users",
    token: "tokenUM",
    rawBody: '{ "email": "x@y.vn", "fullName": ',
    tests: expectErr(400, "MALFORMED_JSON"),
  }),
];

const collection = {
  info: {
    name: "IT4409 – Fullstack RBAC (T01–T24)",
    description:
      "Chạy bằng Collection Runner theo thứ tự. Đổi biến baseUrl sang Backend online khi chấm bản triển khai. Điền email/mật khẩu 4 tài khoản trong tab Variables.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  item: items,
  variable: [
    { key: "baseUrl", value: "http://localhost:3001/api/v1" },
    { key: "saEmail", value: "gv.admin@it4409.test" },
    { key: "saPassword", value: "GiangVien@2026" },
    { key: "umEmail", value: "gv.manager@it4409.test" },
    { key: "umPassword", value: "GiangVien@2026" },
    { key: "auEmail", value: "gv.auditor@it4409.test" },
    { key: "auPassword", value: "GiangVien@2026" },
    { key: "meEmail", value: "gv.member@it4409.test" },
    { key: "mePassword", value: "GiangVien@2026" },
  ],
};

const out = path.join(__dirname, "IT4409_RBAC.postman_collection.json");
fs.writeFileSync(out, JSON.stringify(collection, null, 2));
console.log("Đã ghi", out);
