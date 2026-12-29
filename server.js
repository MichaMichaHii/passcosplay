// Sang Tay - trang rao bán đồ cũ không cần tài khoản.
// Chỉ dùng thư viện có sẵn của Node.js (từ bản 22.13), không cần npm install.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

/* ---------- Cấu hình (đổi bằng biến môi trường) ---------- */
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const TRUST_PROXY = Number(process.env.TRUST_PROXY) || 0; // số lớp proxy đứng trước máy chủ
const POSTS_PER_HOUR = Number(process.env.POSTS_PER_HOUR) || 5;
const LISTING_HOURS = Number(process.env.LISTING_HOURS) || 48; // hết giờ này tin và ảnh bị xóa hẳn
const BASE_URL = (process.env.BASE_URL || '').replace(/\/$/, '');

const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PAGE_SIZE = 24;
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_BODY = 18 * 1024 * 1024;
const HOUR = 3600_000;

const CATEGORIES = {
  'GI': 'Genshin Impact',
  'WW': 'Wuthering Waves',
  'AOV': 'Liên Quân',
  'Anime': 'Anime',
  'OldContent': 'Content cổ',
  'khac': 'Đồ khác',
};
const CONDITIONS = { 'nhu-moi': 'Như mới', 'con-tot': 'Còn tốt', 'da-cu': 'Đã cũ', 'can-sua': 'Hỏng, cần sửa' };
const REASONS = {
  'lua-dao': 'Có dấu hiệu lừa đảo',
  'hang-cam': 'Hàng cấm, hàng giả',
  'da-ban': 'Hàng đã bán hoặc không có thật',
  'thong-tin': 'Dùng thông tin liên hệ của người khác',
  'spam': 'Tin rác, đăng lặp',
};

/* ---------- Cơ sở dữ liệu ---------- */
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'sangtay.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS listings (
    id TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL, description TEXT NOT NULL,
    price INTEGER NOT NULL, negotiable INTEGER NOT NULL,
    category TEXT NOT NULL, condition TEXT NOT NULL, area TEXT NOT NULL,
    seller TEXT NOT NULL, phone TEXT NOT NULL, zalo INTEGER NOT NULL, facebook TEXT NOT NULL,
    images TEXT NOT NULL, search TEXT NOT NULL,
    sold INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_listings_open ON listings (hidden, sold, created_at);
  CREATE TABLE IF NOT EXISTS reports (
    listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    reporter TEXT NOT NULL, reason TEXT NOT NULL, note TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (listing_id, reporter)
  );
  CREATE TABLE IF NOT EXISTS blocked (contact TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
`);

function secretFile(name, make) {
  const file = path.join(DATA_DIR, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, make(), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}
const SALT = secretFile('salt.txt', () => crypto.randomBytes(32).toString('hex'));
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || secretFile('admin-password.txt', () => makeCode());

/* ---------- Tiện ích ---------- */
class HttpError extends Error {
  constructor(status, message, field) { super(message); this.status = status; this.field = field; }
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function makeCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // bỏ các ký tự dễ nhầm: I L O 0 1
  let s = '';
  for (let i = 0; i < 12; i++) s += abc[crypto.randomInt(abc.length)];
  return s.match(/.{4}/g).join('-');
}
const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (s) => sha('code:' + cleanCode(s));

// Bỏ dấu để gõ "tu lanh" vẫn tìm ra "tủ lạnh"
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

function clientIp(req) {
  if (TRUST_PROXY > 0) {
    const hops = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (hops.length) return hops[Math.max(0, hops.length - TRUST_PROXY)];
  }
  return req.socket.remoteAddress || '';
}

const buckets = new Map();
function limit(req, name, max, message) {
  const key = name + ':' + clientIp(req);
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.until < now) buckets.set(key, (b = { n: 0, until: now + 3600_000 }));
  if (b.n >= max) throw new HttpError(429, message || 'Bạn thao tác quá nhiều lần. Hãy thử lại sau một giờ.');
  return () => { b.n++; };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.until < now) buckets.delete(k);
}, 600_000).unref();

function readJson(req) {
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Cần gửi dữ liệu dạng JSON.');
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { req.pause(); reject(new HttpError(413, 'Ảnh quá nặng. Hãy bớt ảnh rồi thử lại.')); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0;
        resolve(v);
      } catch { reject(new HttpError(400, 'Dữ liệu gửi lên không đọc được.')); }
    });
    req.on('error', reject);
  });
}

/* ---------- Kiểm tra dữ liệu người bán gửi ---------- */
function text(v, field, label, min, max, multiline) {
  let s = typeof v === 'string' ? v.normalize('NFC') : '';
  s = s.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, multiline ? '' : ' ');
  s = multiline ? s.replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  s = s.trim();
  if (s.length < min) throw new HttpError(422, min > 1 && s ? `${label} cần ít nhất ${min} ký tự.` : `Hãy nhập ${label.toLowerCase()}.`, field);
  if (s.length > max) throw new HttpError(422, `${label} dài tối đa ${max} ký tự.`, field);
  return s;
}

function parsePhone(v) {
  let s = String(v || '').replace(/[\s.()-]/g, '');
  if (!s) return '';
  s = s.replace(/^(\+84|84(?=\d{9,10}$))/, '0');
  if (!/^0([35789]\d{8}|2\d{9})$/.test(s)) throw new HttpError(422, 'Số điện thoại chưa đúng. Ví dụ: 0901234567.', 'phone');
  return s;
}

function parseFacebook(v) {
  let s = String(v || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  const bad = new HttpError(422, 'Link phải là trang facebook.com hoặc m.me của bạn.', 'facebook');
  let u;
  try { u = new URL(s); } catch { throw bad; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|web|vi-vn)\./, '');
  if (!['facebook.com', 'fb.com', 'm.me', 'messenger.com'].includes(host) || u.username || u.port) throw bad;
  const p = u.pathname.replace(/\/+$/, '');
  if (p.length < 2 || p.length > 200 || /^\/(l|sharer|dialog|login)(\.php|\/|$)/i.test(p)) throw bad;
  const id = u.searchParams.get('id');
  const query = /^\/profile\.php$/i.test(p) ? (/^\d+$/.test(id || '') ? `?id=${id}` : null) : '';
  if (query === null) throw bad;
  return `https://${host === 'fb.com' ? 'facebook.com' : host}${p}${query}`;
}

function parseListing(b) {
  const out = {
    title: text(b.title, 'title', 'Tên món đồ', 5, 80),
    description: text(b.description, 'description', 'Mô tả', 10, 3000, true),
    area: text(b.area, 'area', 'Khu vực', 2, 80),
    seller: text(b.seller, 'seller', 'Tên người bán', 1, 40),
    phone: parsePhone(b.phone),
    zalo: b.zalo ? 1 : 0,
    facebook: parseFacebook(b.facebook),
    negotiable: b.negotiable ? 1 : 0,
    price: b.price,
    category: b.category,
    condition: b.condition,
  };
  if (!Number.isSafeInteger(out.price) || out.price < 0 || out.price > 100_000_000_000) throw new HttpError(422, 'Hãy nhập giá bằng số.', 'price');
  if (out.price > 0 && out.price < 1000) throw new HttpError(422, 'Giá thấp nhất là 1.000 đ. Nếu muốn tặng, hãy chọn "Cho tặng miễn phí".', 'price');
  if (!Object.hasOwn(CATEGORIES, String(out.category))) throw new HttpError(422, 'Hãy chọn danh mục.', 'category');
  if (!Object.hasOwn(CONDITIONS, String(out.condition))) throw new HttpError(422, 'Hãy chọn tình trạng.', 'condition');
  if (!out.phone && !out.facebook) throw new HttpError(422, 'Hãy nhập số điện thoại hoặc link Facebook để người mua liên hệ.', 'phone');
  if (!out.phone) out.zalo = 0;
  if (!out.price) out.negotiable = 0;
  for (const c of [out.phone, out.facebook.toLowerCase()]) {
    if (c && db.prepare('SELECT 1 FROM blocked WHERE contact = ?').get(c)) throw new HttpError(403, 'Thông tin liên hệ này đã bị chặn đăng tin do vi phạm.');
  }
  out.search = plain([out.title, out.description, out.area, CATEGORIES[out.category]].join(' '));
  return out;
}

function decodeJpeg(dataUrl) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  const buf = m && Buffer.from(m[1], 'base64');
  if (!buf || buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw new HttpError(422, 'Có ảnh không đọc được. Hãy chọn ảnh khác.', 'images');
  if (buf.length > MAX_IMAGE_BYTES) throw new HttpError(422, 'Có ảnh quá nặng. Hãy chọn ảnh khác.', 'images');
  return buf;
}

// Nhận danh sách ảnh: { name } là ảnh cũ giữ lại, { full, thumb } là ảnh mới
function saveImages(list, current) {
  if (!Array.isArray(list) || !list.length) throw new HttpError(422, 'Hãy thêm ít nhất một ảnh.', 'images');
  if (list.length > MAX_IMAGES) throw new HttpError(422, `Mỗi tin có tối đa ${MAX_IMAGES} ảnh.`, 'images');
  const ready = list.map((im) => {
    if (im && typeof im.name === 'string') {
      if (!current.includes(im.name)) throw new HttpError(422, 'Có ảnh không còn tồn tại.', 'images');
      return { name: im.name };
    }
    return { name: crypto.randomBytes(12).toString('hex'), full: decodeJpeg(im && im.full), thumb: decodeJpeg(im && im.thumb) };
  });
  for (const r of ready) {
    if (!r.full) continue;
    fs.writeFileSync(path.join(UPLOAD_DIR, r.name + '.jpg'), r.full);
    fs.writeFileSync(path.join(UPLOAD_DIR, r.name + '_t.jpg'), r.thumb);
  }
  return [...new Set(ready.map((r) => r.name))];
}
function removeImages(names) {
  for (const n of names) for (const s of ['.jpg', '_t.jpg']) fs.rmSync(path.join(UPLOAD_DIR, n + s), { force: true });
}
function removeListing(row) {
  db.prepare('DELETE FROM listings WHERE id = ?').run(row.id);
  removeImages(JSON.parse(row.images));
}

/* ---------- Dữ liệu trả về trình duyệt ---------- */
const cardOf = (r) => ({
  id: r.id, title: r.title, price: r.price, area: r.area, image: JSON.parse(r.images)[0],
  createdAt: r.created_at, sold: !!r.sold,
});
const detailOf = (r) => ({
  ...cardOf(r), description: r.description, negotiable: !!r.negotiable, category: r.category, condition: r.condition,
  seller: r.seller, images: JSON.parse(r.images), expired: r.expires_at < Date.now(),
});
const ownerOf = (r) => ({
  ...detailOf(r), phone: r.phone, zalo: !!r.zalo, facebook: r.facebook, hidden: !!r.hidden, expiresAt: r.expires_at,
});
const getListing = (id) => db.prepare('SELECT * FROM listings WHERE id = ?').get(String(id));
function getPublic(id) {
  const r = getListing(id);
  if (!r || r.hidden) throw new HttpError(404, 'Tin này không còn trên trang.');
  return r;
}

/* ---------- API ---------- */
const LISTING_COLS = ['title', 'description', 'price', 'negotiable', 'category', 'condition', 'area', 'seller', 'phone', 'zalo', 'facebook', 'images', 'search'];

function searchListings(q) {
  const where = ['hidden = 0', 'sold = 0', 'expires_at > ?'];
  const args = [Date.now()];
  const cat = q.get('danh-muc');
  if (cat && Object.hasOwn(CATEGORIES, cat)) { where.push('category = ?'); args.push(cat); }
  for (const w of plain(q.get('q') || '').split(/\s+/).filter(Boolean).slice(0, 8)) { where.push('instr(search, ?) > 0'); args.push(w); }
  const order = { 'gia-thap': 'price ASC, created_at DESC', 'gia-cao': 'price DESC, created_at DESC' }[q.get('sap-xep')] || 'created_at DESC';
  const page = Math.min(1000, Math.max(1, parseInt(q.get('trang'), 10) || 1));
  const sql = where.join(' AND ');
  const total = db.prepare(`SELECT count(*) AS n FROM listings WHERE ${sql}`).get(...args).n;
  const rows = db.prepare(`SELECT * FROM listings WHERE ${sql} ORDER BY ${order}, id LIMIT ? OFFSET ?`).all(...args, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  return { total, items: rows.map(cardOf), more: page * PAGE_SIZE < total };
}

function createListing(req, b) {
  if (b.website) throw new HttpError(400, 'Không đăng được tin.'); // ô bẫy, người thật không thấy
  const count = limit(req, 'post', POSTS_PER_HOUR, `Mỗi giờ đăng được tối đa ${POSTS_PER_HOUR} tin. Hãy thử lại sau.`);
  const data = parseListing(b);
  const same = db.prepare('SELECT 1 FROM listings WHERE title = ? AND phone = ? AND facebook = ? AND sold = 0 AND expires_at > ?').get(data.title, data.phone, data.facebook, Date.now());
  if (same) throw new HttpError(409, 'Bạn đã có một tin đang bán với tên này. Hãy sửa tin cũ thay vì đăng lại.', 'title');
  const images = saveImages(b.images, []);
  data.images = JSON.stringify(images);
  const id = crypto.randomBytes(5).toString('hex');
  const code = makeCode();
  const now = Date.now();
  try {
    db.prepare(`INSERT INTO listings (id, code_hash, ${LISTING_COLS.join(', ')}, created_at, expires_at) VALUES (?, ?, ${LISTING_COLS.map(() => '?').join(', ')}, ?, ?)`)
      .run(id, hashCode(code), ...LISTING_COLS.map((c) => data[c]), now, now + LISTING_HOURS * HOUR);
  } catch (e) { removeImages(images); throw e; }
  count();
  return { id, code };
}

function manage(req, action, b) {
  const fail = limit(req, 'code', 20, 'Nhập sai mã quá nhiều lần. Hãy thử lại sau một giờ.');
  const r = db.prepare('SELECT * FROM listings WHERE code_hash = ?').get(hashCode(req.headers['x-code']));
  if (!r) { fail(); throw new HttpError(404, 'Không có tin nào dùng mã này. Kiểm tra lại từng ký tự, hoặc tin đã bị xóa.'); }
  if (action === 'get') return ownerOf(r);
  if (action === 'delete') { removeListing(r); return { ok: true }; }
  if (action === 'sold') db.prepare('UPDATE listings SET sold = ? WHERE id = ?').run(b.sold ? 1 : 0, r.id);
  if (action === 'renew') db.prepare('UPDATE listings SET expires_at = ? WHERE id = ?').run(Date.now() + LISTING_HOURS * HOUR, r.id);
  if (action === 'edit') {
    const old = JSON.parse(r.images);
    const data = parseListing(b);
    const images = saveImages(b.images, old);
    data.images = JSON.stringify(images);
    db.prepare(`UPDATE listings SET ${LISTING_COLS.map((c) => c + ' = ?').join(', ')} WHERE id = ?`).run(...LISTING_COLS.map((c) => data[c]), r.id);
    removeImages(old.filter((n) => !images.includes(n)));
  }
  return ownerOf(getListing(r.id));
}

function report(req, id, b) {
  const count = limit(req, 'report', 20);
  const r = getPublic(id);
  if (!Object.hasOwn(REASONS, String(b.reason))) throw new HttpError(422, 'Hãy chọn lý do báo cáo.', 'reason');
  const note = text(b.note || '', 'note', 'Ghi chú', 0, 500, true);
  db.prepare('INSERT INTO reports VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET reason = excluded.reason, note = excluded.note, created_at = excluded.created_at')
    .run(r.id, sha(SALT + clientIp(req)).slice(0, 24), b.reason, note, Date.now());
  count();
  return { ok: true };
}

function checkAdmin(req) {
  const fail = limit(req, 'admin', 10, 'Nhập sai mật khẩu quá nhiều lần. Hãy thử lại sau một giờ.');
  let given = '';
  try { given = decodeURIComponent(req.headers['x-admin'] || ''); } catch { /* coi như sai */ }
  if (!crypto.timingSafeEqual(Buffer.from(sha(given)), Buffer.from(sha(ADMIN_PASSWORD)))) { fail(); throw new HttpError(401, 'Mật khẩu quản trị không đúng.'); }
}

function adminList(q) {
  const view = q.get('xem');
  const having = { 'da-go': 'l.hidden = 1', 'tat-ca': '1 = 1' }[view] || 'l.hidden = 0 AND EXISTS (SELECT 1 FROM reports r WHERE r.listing_id = l.id)';
  const words = plain(q.get('q') || '').split(/\s+/).filter(Boolean).slice(0, 8);
  const rows = db.prepare(`SELECT l.*, (SELECT count(*) FROM reports r WHERE r.listing_id = l.id) AS n FROM listings l
    WHERE ${having} ${words.map(() => 'AND (instr(l.search, ?) > 0 OR instr(l.phone, ?) > 0)').join(' ')} ORDER BY n DESC, l.created_at DESC LIMIT 200`).all(...words.flatMap((w) => [w, w]));
  const reps = db.prepare('SELECT reason, note, created_at AS createdAt FROM reports WHERE listing_id = ? ORDER BY created_at DESC');
  return {
    items: rows.map((r) => ({ ...ownerOf(r), reports: reps.all(r.id) })),
    blocked: db.prepare('SELECT contact FROM blocked ORDER BY created_at DESC').all().map((r) => r.contact),
  };
}

function adminAct(action, b) {
  if (action === 'bo-chan') { db.prepare('DELETE FROM blocked WHERE contact = ?').run(String(b.contact)); return { ok: true }; }
  const r = getListing(b.id);
  if (!r) throw new HttpError(404, 'Tin này đã bị xóa.');
  if (action === 'go') db.prepare('UPDATE listings SET hidden = 1 WHERE id = ?').run(r.id);
  else if (action === 'hien-lai') db.prepare('UPDATE listings SET hidden = 0 WHERE id = ?').run(r.id);
  else if (action === 'bo-qua') db.prepare('DELETE FROM reports WHERE listing_id = ?').run(r.id);
  else if (action === 'xoa') removeListing(r);
  else if (action === 'chan') {
    for (const c of [r.phone, r.facebook.toLowerCase()]) {
      if (!c) continue;
      db.prepare('INSERT OR IGNORE INTO blocked VALUES (?, ?)').run(c, Date.now());
      db.prepare('UPDATE listings SET hidden = 1 WHERE phone = ? OR lower(facebook) = ?').run(c, c);
    }
  } else throw new HttpError(404, 'Không có thao tác này.');
  return { ok: true };
}

async function api(req, url) {
  const p = url.pathname.slice(5).split('/');
  const m = req.method;
  if (p[0] === 'config' && m === 'GET') return { categories: CATEGORIES, conditions: CONDITIONS, reasons: REASONS, maxImages: MAX_IMAGES, hours: LISTING_HOURS };
  if (p[0] === 'listings') {
    if (p.length === 1 && m === 'GET') return searchListings(url.searchParams);
    if (p.length === 1 && m === 'POST') return createListing(req, await readJson(req));
    if (p.length === 2 && m === 'GET') return detailOf(getPublic(p[1]));
    if (p[2] === 'report' && m === 'POST') return report(req, p[1], await readJson(req));
    if (p[2] === 'contact' && m === 'POST') {
      limit(req, 'contact', 60)();
      const r = getPublic(p[1]);
      if (r.sold || r.expires_at < Date.now()) throw new HttpError(410, 'Tin này đã bán hoặc hết hạn.');
      return { phone: r.phone, zalo: !!r.zalo, facebook: r.facebook };
    }
  }
  if (p[0] === 'manage') {
    if (p.length === 1 && m === 'GET') return manage(req, 'get');
    if (p.length === 1 && m === 'DELETE') return manage(req, 'delete');
    if (p.length === 1 && m === 'PUT') return manage(req, 'edit', await readJson(req));
    if (['sold', 'renew'].includes(p[1]) && m === 'POST') return manage(req, p[1], await readJson(req));
  }
  if (p[0] === 'admin') {
    checkAdmin(req);
    if (p[1] === 'listings' && m === 'GET') return adminList(url.searchParams);
    if (p[1] && m === 'POST') return adminAct(p[1], await readJson(req));
  }
  throw new HttpError(404, 'Không tìm thấy.');
}

/* ---------- Trang và tệp tĩnh ---------- */
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
// Đọc lại từ ổ đĩa mỗi lần tải trang, nên sửa file trong public chỉ cần lưu rồi F5
function readStatic(p) {
  const type = TYPES[path.extname(p)];
  if (!type || !/^\/(?:[\w-]+\/)*[\w.-]+$/.test(p)) return null;
  try {
    const body = fs.readFileSync(path.join(PUBLIC_DIR, p));
    return { body, type, etag: `"${sha(body).slice(0, 16)}"` };
  } catch { return null; }
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (n) => (n ? n.toLocaleString('vi-VN') + ' đ' : 'Cho tặng');

function page(req, url) {
  const base = BASE_URL || `${TRUST_PROXY ? 'https' : 'http'}://${req.headers.host || 'localhost'}`;
  let status = 200, title = 'Sang Tay: mua bán đồ cosplay cũ, đăng tin không cần tài khoản';
  let desc = 'Đăng bán cost, wig, phụ kiện cosplay cũ trong vài phút, không cần tạo tài khoản. Người mua gọi điện, nhắn Zalo hoặc Messenger thẳng cho bạn.', image = '';
  const m = /^\/tin\/([a-f0-9]{10})$/.exec(url.pathname);
  if (m) {
    const r = getListing(m[1]);
    if (r && !r.hidden) {
      title = `${r.title}, ${money(r.price)}`;
      desc = r.description.replace(/\s+/g, ' ').slice(0, 160);
      image = `${base}/anh/${JSON.parse(r.images)[0]}.jpg`;
    } else status = 404;
  } else if (!['/', '/dang-tin', '/quan-ly', '/admin'].includes(url.pathname)) status = 404;
  const meta = `<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(base + url.pathname)}">${image ? `
<meta property="og:image" content="${esc(image)}">` : ''}${['/admin', '/quan-ly'].includes(url.pathname) ? `
<meta name="robots" content="noindex">` : ''}`;
  return { status, html: fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').replace('<!--META-->', () => meta) };
}

const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const server = http.createServer(async (req, res) => {
  const send = (status, type, body, headers = {}) => {
    res.writeHead(status, { ...SECURITY, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...headers });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const json = (status, v, headers) => send(status, 'application/json; charset=utf-8', JSON.stringify(v), { 'Cache-Control': 'no-store', ...headers });
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return json(200, await api(req, url));
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Không hỗ trợ.');
    const img = /^\/anh\/([a-f0-9]{24}(?:_t)?)\.jpg$/.exec(url.pathname);
    if (img) {
      const file = path.join(UPLOAD_DIR, img[1] + '.jpg');
      if (!fs.existsSync(file)) return send(404, 'text/plain; charset=utf-8', 'Không có ảnh này.');
      return send(200, 'image/jpeg', fs.readFileSync(file), { 'Cache-Control': 'public, max-age=604800' });
    }
    const f = readStatic(url.pathname);
    if (f) {
      const h = { ETag: f.etag, 'Cache-Control': f.type === 'font/woff2' ? 'public, max-age=31536000' : 'no-cache' };
      if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
      return send(200, f.type, f.body, h);
    }
    const pg = page(req, url);
    send(pg.status, 'text/html; charset=utf-8', pg.html, { 'Cache-Control': 'no-cache' });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(new Date().toISOString(), req.method, req.url, e);
    if (res.headersSent) return res.destroy();
    const known = e instanceof HttpError;
    json(known ? e.status : 500, { error: known ? e.message : 'Máy chủ gặp lỗi. Hãy thử lại sau ít phút.', field: known ? e.field : undefined },
      e.status === 413 ? { Connection: 'close' } : {});
  }
});

// Xóa hẳn tin hết hạn cùng ảnh, lúc khởi động và mỗi 10 phút
function cleanup() {
  for (const r of db.prepare('SELECT * FROM listings WHERE expires_at < ?').all(Date.now())) removeListing(r);
}
cleanup();
setInterval(cleanup, 600_000).unref();

server.listen(PORT, () => {
  console.log(`\nSang Tay đang chạy: http://localhost:${PORT}`);
  console.log(`Trang quản trị:     http://localhost:${PORT}/admin`);
  console.log(process.env.ADMIN_PASSWORD ? 'Mật khẩu quản trị:  lấy từ biến ADMIN_PASSWORD\n' : `Mật khẩu quản trị:  ${ADMIN_PASSWORD}\n`);
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { server.close(); db.close(); process.exit(0); });
