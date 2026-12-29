'use strict';
const main = document.getElementById('main');
const searchForm = document.getElementById('search');
let cfg;

/* ---------- Tiện ích ---------- */
// Mọi nội dung người dùng nhập đều đi qua textContent, không ghép chuỗi HTML
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (['value', 'checked', 'disabled', 'hidden'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(9)) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}
const money = (n) => (n ? n.toLocaleString('vi-VN') + ' đ' : 'Cho tặng');
const date = (t) => new Date(t).toLocaleDateString('vi-VN');
const photo = (name, small) => `/anh/${name}${small ? '_t' : ''}.jpg`;
function ago(t) {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  if (m < 1440) return `${Math.floor(m / 60)} giờ trước`;
  if (m < 43200) return `${Math.floor(m / 1440)} ngày trước`;
  return date(t);
}
let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.textContent = ''; }, 4000);
}
async function copy(s, done) {
  try { await navigator.clipboard.writeText(s); toast(done); }
  catch { window.prompt('Chép nội dung này:', s); }
}
async function api(method, url, body, headers) {
  let res;
  try {
    res = await fetch('/api/' + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
  } catch { throw new Error('Không kết nối được với trang. Kiểm tra mạng rồi thử lại.'); }
  const data = await res.json().catch(() => ({ error: 'Trang đang bận. Hãy thử lại sau ít phút.' }));
  if (!res.ok) throw Object.assign(new Error(data.error), { field: data.field, status: res.status });
  return data;
}
// Khóa nút trong lúc chờ để không gửi hai lần
async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message); } finally { btn.disabled = false; }
}
const codeHeader = (code) => ({ 'X-Code': String(code).replace(/[^A-Za-z0-9-]/g, '') });

/* Các tin đã đăng từ trình duyệt này */
const mine = {
  all() { try { const v = JSON.parse(localStorage.getItem('tin-cua-toi')); return Array.isArray(v) ? v : []; } catch { return []; } },
  save(list) { try { localStorage.setItem('tin-cua-toi', JSON.stringify(list.slice(0, 100))); } catch { /* trình duyệt chặn lưu */ } },
  add(it) { this.save([it, ...this.all().filter((x) => x.code !== it.code)]); },
  drop(code) { this.save(this.all().filter((x) => x.code !== code)); },
};

/* ---------- Trang danh sách ---------- */
function card(it) {
  return h('li', { class: 'item' }, h('a', { href: '/tin/' + it.id },
    h('div', { class: 'pic' }, h('img', { src: photo(it.image, true), alt: '', loading: 'lazy' })),
    h('div', { class: 'tag' }, money(it.price)),
    h('h3', null, it.title),
    h('p', { class: 'muted small' }, it.area, h('br'), ago(it.createdAt))));
}

async function home(params) {
  const q = (params.get('q') || '').trim(), cat = params.get('danh-muc') || '', sort = params.get('sap-xep') || '';
  const link = (over) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, 'danh-muc': cat, 'sap-xep': sort, ...over })) if (v) p.set(k, v);
    return '/' + (p.size ? '?' + p : '');
  };
  const load = (page) => { const p = new URLSearchParams(link().slice(2)); p.set('trang', page); return api('GET', 'listings?' + p); };
  const first = await load(1);
  const name = cfg.categories[cat];
  const cats = h('nav', { class: 'cats', 'aria-label': 'Danh mục' },
    [['', 'Tất cả'], ...Object.entries(cfg.categories)].map(([k, v]) => h('a', { href: link({ 'danh-muc': k }), 'aria-current': k === cat ? 'page' : null }, v)));
  const title = q ? `Kết quả cho “${q}”` : name || 'Đồ cosplay cũ đang bán';
  if (!first.total) {
    const filtered = q || name;
    return [cats, h('div', { class: 'empty' },
      h('h1', null, filtered ? 'Chưa có tin nào khớp' : 'Chưa có món nào được đăng'),
      h('p', null, filtered ? 'Thử từ khóa ngắn hơn hoặc xem tất cả danh mục.' : 'Đăng bộ cost, wig hoặc phụ kiện đầu tiên của bạn. Chỉ cần vài tấm ảnh, giá bán và số điện thoại.'),
      h('div', { class: 'row' }, filtered && h('a', { class: 'btn', href: '/' }, 'Xem tất cả'), h('a', { class: 'btn btn-main', href: '/dang-tin' }, 'Đăng tin')))];
  }
  const grid = h('ul', { class: 'grid' }, first.items.map(card));
  let page = 1;
  const more = first.more && h('div', { class: 'more' }, h('button', { class: 'btn', onclick: (e) => busy(e.target, async () => {
    const r = await load(page + 1);
    page++;
    grid.append(...r.items.map(card));
    if (!r.more) more.remove();
  }) }, 'Xem thêm'));
  return [cats,
    h('div', { class: 'list-head' },
      h('div', null, h('h1', null, title), h('p', { class: 'muted' }, `${first.total.toLocaleString('vi-VN')} tin${q || name ? '' : ', đăng bán không cần tài khoản'}`)),
      h('label', { class: 'sort' }, 'Sắp xếp', h('select', { class: 'input', onchange: (e) => go(link({ 'sap-xep': e.target.value })) },
        [['', 'Mới nhất'], ['gia-thap', 'Giá thấp trước'], ['gia-cao', 'Giá cao trước']].map(([k, v]) => h('option', { value: k, selected: k === sort }, v))))),
    grid, more];
}

/* ---------- Trang chi tiết ---------- */
async function detail(id) {
  const it = await api('GET', 'listings/' + id);
  document.title = `${it.title}, ${money(it.price)}`;
  const big = h('img', { src: photo(it.images[0]), alt: it.title });
  const thumbs = it.images.length > 1 && h('div', { class: 'thumbs' }, it.images.map((n, i) => h('button', {
    type: 'button', 'aria-label': `Xem ảnh ${i + 1}`, 'aria-pressed': String(i === 0),
    onclick: (e) => {
      big.src = photo(n);
      for (const b of thumbs.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    } }, h('img', { src: photo(n, true), alt: '' }))));

  let contact;
  if (it.sold) contact = h('p', { class: 'note' }, h('strong', null, 'Món này đã bán.'));
  else if (it.expired) contact = h('p', { class: 'note' }, h('strong', null, 'Tin đã hết hạn.'), ' Có thể người bán không còn món này.');
  else {
    contact = h('div', { class: 'contact' }, h('button', { class: 'btn btn-main', onclick: (e) => busy(e.target, async () => {
      const c = await api('POST', `listings/${id}/contact`, {});
      const chat = c.facebook && /\/\/(m\.me|messenger\.com)/.test(c.facebook);
      contact.replaceChildren(...[
        c.phone && h('a', { class: 'btn btn-main', href: 'tel:' + c.phone }, 'Gọi ' + c.phone.replace(/(\d{4})(\d{3})(\d+)/, '$1 $2 $3')),
        c.zalo && h('a', { class: 'btn btn-blue', href: 'https://zalo.me/' + c.phone, target: '_blank', rel: 'noopener nofollow' }, 'Nhắn Zalo'),
        c.facebook && h('a', { class: 'btn', href: c.facebook, target: '_blank', rel: 'noopener nofollow' }, chat ? 'Nhắn Messenger' : 'Mở Facebook người bán'),
      ].filter(Boolean));
      contact.firstChild.focus();
    }) }, 'Xem cách liên hệ'));
  }

  const report = h('details', null, h('summary', null, 'Báo cáo tin này'),
    h('form', { class: 'report', onsubmit: (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      busy(e.submitter, async () => {
        await api('POST', `listings/${id}/report`, { reason: f.get('reason'), note: f.get('note') });
        report.replaceWith(h('p', { class: 'note' }, 'Đã gửi báo cáo. Quản trị viên sẽ xem lại tin này.'));
      });
    } },
    Object.entries(cfg.reasons).map(([k, v]) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'reason', value: k, required: true }), v)),
    h('textarea', { class: 'input', name: 'note', maxlength: 500, 'aria-label': 'Ghi chú thêm', placeholder: 'Ví dụ: ảnh lấy từ shop khác, cost không giống mô tả (không bắt buộc)' }),
    h('div', null, h('button', { class: 'btn btn-danger' }, 'Gửi báo cáo'))));

  return h('article', { class: 'detail' },
    h('div', null, h('div', { class: 'stage' }, big), thumbs),
    h('div', { class: 'info' },
      h('h1', null, it.title),
      h('div', { class: 'row' }, h('div', { class: 'tag tag-big' }, money(it.price)), it.negotiable && h('span', null, 'Có thể thương lượng')),
      contact,
      h('dl', { class: 'facts' }, [['Người bán', it.seller], ['Khu vực', it.area], ['Tình trạng', cfg.conditions[it.condition]], ['Danh mục', cfg.categories[it.category]], ['Đăng', ago(it.createdAt)]]
        .map(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
      h('p', { class: 'desc' }, it.description),
      h('p', { class: 'note note-warn' }, 'Người bán trên trang chưa được xác minh. Hãy xem hàng tận nơi trước khi trả tiền và không chuyển cọc trước.'),
      h('div', null, h('button', { class: 'btn', onclick: () => copy(location.origin + '/tin/' + id, 'Đã chép link') }, 'Chép link để chia sẻ')),
      report));
}

/* ---------- Biểu mẫu đăng và sửa tin ---------- */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Không đọc được ảnh “${file.name}”. Hãy dùng ảnh JPG hoặc PNG.`)); };
    img.src = url;
  });
}
// Thu nhỏ ngay trên máy người bán: tải nhanh hơn và bỏ luôn vị trí GPS trong ảnh
async function shrink(file) {
  const { img, url } = await loadImage(file);
  const draw = (max, quality) => {
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  };
  const out = { full: draw(1400, 0.82), thumb: draw(480, 0.78) };
  URL.revokeObjectURL(url);
  return out;
}

function listingForm(it, submitLabel, onSubmit) {
  let images = it ? it.images.map((name) => ({ name })) : [];
  const fields = {};
  const field = (name, label, control, hint) => {
    const id = 'f-' + name;
    const err = h('p', { class: 'err', id: id + '-e', hidden: true });
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName)) { control.id = id; control.name = name; control.setAttribute('aria-describedby', id + '-e'); }
    const el = h('div', { class: 'field' }, control.id ? h('label', { for: id }, label) : h('p', { class: 'label' }, label), hint && h('p', { class: 'hint' }, hint), control, err);
    fields[name] = { el, err, control };
    return el;
  };
  const input = (p) => h('input', { class: 'input', type: 'text', ...p });
  const select = (opts, cur) => h('select', { class: 'input' }, h('option', { value: '' }, 'Chọn'), Object.entries(opts).map(([k, v]) => h('option', { value: k, selected: k === cur }, v)));
  const check = (label, checked, onchange) => { const c = h('input', { type: 'checkbox', checked: !!checked, onchange }); return { c, el: h('label', { class: 'check' }, c, label) }; };

  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    const files = [...picker.files];
    picker.value = '';
    showError('images', '');
    for (const f of files) {
      if (images.length >= cfg.maxImages) { showError('images', `Mỗi tin có tối đa ${cfg.maxImages} ảnh.`); break; }
      try { images.push(await shrink(f)); drawPhotos(); } catch (e) { showError('images', e.message); }
    }
  } });
  const photos = h('div', { class: 'photos' });
  function drawPhotos() {
    photos.replaceChildren(...images.map((im, i) => h('div', { class: 'shot' },
      h('img', { src: im.thumb || photo(im.name, true), alt: `Ảnh ${i + 1}` }), i === 0 && h('span', null, 'Ảnh bìa'),
      h('button', { type: 'button', 'aria-label': `Bỏ ảnh ${i + 1}`, onclick: () => { images.splice(i, 1); drawPhotos(); } }, '×'))),
    ...(images.length < cfg.maxImages ? [h('button', { type: 'button', class: 'add', onclick: () => picker.click() }, images.length ? 'Thêm ảnh' : 'Chọn ảnh')] : []));
  }
  drawPhotos();

  const digits = (s) => s.replace(/\D/g, '').slice(0, 12);
  const price = input({ inputmode: 'numeric', placeholder: '450.000', autocomplete: 'off', value: it && it.price ? it.price.toLocaleString('vi-VN') : '',
    oninput: () => { const d = digits(price.value); price.value = d ? Number(d).toLocaleString('vi-VN') : ''; } });
  const free = check('Cho tặng miễn phí', it && !it.price, () => syncFree());
  const nego = check('Có thể thương lượng', it && it.negotiable);
  function syncFree() { price.disabled = nego.c.disabled = free.c.checked; if (free.c.checked) { price.value = ''; nego.c.checked = false; } }
  syncFree();
  const zalo = check('Số này có Zalo', it ? it.zalo : true);
  const trap = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off' });

  function showError(name, msg) {
    const f = fields[name];
    if (!f) return;
    f.err.textContent = msg; f.err.hidden = !msg;
    f.el.classList.toggle('bad', !!msg);
  }

  const form = h('form', { class: 'form', novalidate: true, onsubmit: (e) => {
    e.preventDefault();
    for (const n in fields) showError(n, '');
    const v = (n) => fields[n].control.value;
    const body = {
      title: v('title'), description: v('description'), area: v('area'), seller: v('seller'), phone: v('phone'), facebook: v('facebook'),
      category: v('category'), condition: v('condition'),
      price: free.c.checked ? 0 : (Number(digits(price.value)) || null),
      negotiable: nego.c.checked, zalo: zalo.c.checked, website: trap.value, images,
    };
    busy(e.submitter || form.querySelector('.btn-main'), async () => {
      try { await onSubmit(body); } catch (err) {
        if (!err.field || !fields[err.field]) throw err;
        showError(err.field, err.message);
        fields[err.field].el.scrollIntoView({ block: 'center' });
        const c = fields[err.field].control;
        if (c.id) c.focus({ preventScroll: true });
      }
    });
  } },
  field('images', 'Ảnh món đồ', photos, `Tối đa ${cfg.maxImages} ảnh. Chụp rõ cả chỗ sờn, rách, ố màu để người mua khỏi hỏi lại.`), picker,
  field('title', 'Tên món đồ', input({ maxlength: 80, placeholder: 'Cost Furina size M, kèm wig và phụ kiện', value: it ? it.title : '' })),
  h('div', { class: 'two' }, field('category', 'Danh mục', select(cfg.categories, it && it.category)), field('condition', 'Tình trạng', select(cfg.conditions, it && it.condition))),
  h('div', null, field('price', 'Giá bán (đồng)', price), h('div', { class: 'row' }, nego.el, free.el)),
  field('description', 'Mô tả', h('textarea', { class: 'input', maxlength: 3000, placeholder: 'Cost size M, hợp người cao 1m55 đến 1m65. Mới mặc 1 lần đi fes, đã giặt sạch. Gồm áo, váy, găng tay và wig đã tạo kiểu. Tất bị xước nhẹ.', value: it ? it.description : '' }), 'Size và số đo, mặc mấy lần, gồm những món gì, còn thiếu hay hỏng gì, lấy hàng ở đâu.'),
  h('div', { class: 'two' }, field('seller', 'Tên bạn', input({ maxlength: 40, autocomplete: 'name', value: it ? it.seller : '' })),
    field('area', 'Khu vực', input({ maxlength: 80, placeholder: 'Phường, tỉnh hoặc thành phố', value: it ? it.area : '' }))),
  h('div', null, field('phone', 'Số điện thoại', input({ type: 'tel', maxlength: 20, autocomplete: 'tel', placeholder: '0901234567', value: it ? it.phone : '' }), 'Ai xem tin cũng thấy số này. Có thể bỏ trống nếu bạn điền link Facebook.'), zalo.el),
  field('facebook', 'Link Facebook hoặc Messenger (không bắt buộc)', input({ maxlength: 300, placeholder: 'facebook.com/ten-cua-ban', value: it ? it.facebook : '' })),
  h('label', { class: 'trap', 'aria-hidden': 'true' }, 'Để trống ô này', trap),
  h('div', null, h('button', { class: 'btn btn-main' }, submitLabel)));
  return form;
}

function post() {
  const form = listingForm(null, 'Đăng tin', async (body) => {
    const r = await api('POST', 'listings', body);
    const it = { ...r, title: body.title.trim() };
    mine.add(it);
    dirty = false;
    show(posted(it));
  });
  form.addEventListener('input', () => { dirty = true; });
  return h('div', { class: 'stack' }, h('div', null, h('h1', null, 'Đăng tin bán đồ cosplay'), h('p', { class: 'muted' }, `Không cần tài khoản. Tin hiện lên trang ngay sau khi đăng và tự xóa sau ${cfg.hours} giờ nếu bạn không gia hạn.`)), form);
}
function posted(it) {
  const link = `${location.origin}/quan-ly#${it.code}`;
  return h('div', { class: 'form stack' },
    h('h1', null, 'Tin đã đăng. Lưu mã này lại'),
    h('p', { class: 'code' }, it.code),
    h('p', null, `Tin sẽ tự xóa sau ${cfg.hours} giờ. Bạn cần mã này để gia hạn, sửa giá, báo đã bán hoặc xóa tin. Đừng đưa cho ai, và hãy cất kỹ vì trang không thể cấp lại mã đã mất.`),
    h('div', { class: 'row' },
      h('button', { class: 'btn btn-blue', onclick: () => copy(it.code, 'Đã chép mã') }, 'Chép mã'),
      h('button', { class: 'btn', onclick: () => copy(link, 'Đã chép link quản lý') }, 'Chép link quản lý')),
    h('p', null, h('a', { href: '/tin/' + it.id }, 'Xem tin vừa đăng')));
}

/* ---------- Quản lý tin bằng mã ---------- */
async function manage(code) {
  if (!code) {
    const list = mine.all();
    const box = h('input', { class: 'input', id: 'code', placeholder: 'ABCD-EFGH-JKMN', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', required: true });
    return h('div', { class: 'form stack' }, h('h1', null, 'Tin của tôi'),
      h('form', { class: 'field', onsubmit: (e) => { e.preventDefault(); go('/quan-ly#' + encodeURIComponent(box.value.trim())); } },
        h('label', { for: 'code' }, 'Mã quản lý'), h('p', { class: 'hint' }, 'Mã bạn nhận được ngay sau khi đăng tin.'),
        h('div', { class: 'stack' }, box, h('button', { class: 'btn btn-blue' }, 'Mở tin'))),
      list.length > 0 && h('div', null, h('h2', null, 'Đã đăng từ trình duyệt này'),
        h('ul', { class: 'mine' }, list.map((x) => h('li', null, h('strong', null, x.title), h('a', { class: 'btn', href: '/quan-ly#' + x.code }, 'Quản lý'))))));
  }
  const auth = codeHeader(code);
  let it;
  try { it = await api('GET', 'manage', null, auth); } catch (e) {
    if (e.status !== 404) throw e;
    return h('div', { class: 'empty' }, h('h1', null, 'Không mở được tin'), h('p', null, e.message),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: '/quan-ly' }, 'Nhập mã khác'),
        mine.all().some((x) => x.code === code) && h('button', { class: 'btn', onclick: () => { mine.drop(code); go('/quan-ly'); } }, 'Bỏ khỏi danh sách')));
  }
  return manageView(it, code, auth);
}
function manageView(it, code, auth) {
  const act = (path, body, done) => (e) => busy(e.target, async () => { show(manageView(await api('POST', 'manage/' + path, body, auth), code, auth)); toast(done); });
  const end = new Date(it.expiresAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
  const status = it.hidden ? 'Tin đã bị quản trị viên gỡ khỏi trang.' : it.sold ? `Đã bán. Tin không còn trong danh sách và sẽ tự xóa lúc ${end}.` : it.expired ? 'Tin đã hết hạn và sắp bị xóa. Gia hạn ngay để giữ lại.' : `Đang bán. Tin sẽ tự xóa lúc ${end}, gia hạn trước lúc đó nếu bạn chưa bán xong.`;
  return h('div', { class: 'manage' }, h('img', { src: photo(it.images[0], true), alt: '' }),
    h('div', { class: 'stack' }, h('h1', null, it.title), h('div', { class: 'tag' }, money(it.price)), h('p', { class: 'note' }, status),
      h('div', { class: 'row' },
        !it.hidden && h('button', { class: 'btn btn-blue', onclick: act('sold', { sold: !it.sold }, it.sold ? 'Đã đăng bán lại' : 'Đã báo bán xong') }, it.sold ? 'Đăng bán lại' : 'Đã bán'),
        h('button', { class: 'btn', onclick: () => show(h('div', { class: 'stack' }, h('h1', null, 'Sửa tin'), listingForm(it, 'Lưu thay đổi', async (b) => {
          show(manageView(await api('PUT', 'manage', b, auth), code, auth)); toast('Đã lưu thay đổi');
        }), h('button', { class: 'link', onclick: () => show(manageView(it, code, auth)) }, 'Quay lại, không lưu'))) }, 'Sửa tin'),
        h('button', { class: 'btn', onclick: act('renew', {}, `Tin hiện thêm ${cfg.hours} giờ kể từ bây giờ`) }, 'Gia hạn'),
        h('button', { class: 'btn btn-danger', onclick: (e) => {
          if (!confirm('Xóa hẳn tin này? Không khôi phục lại được.')) return;
          busy(e.target, async () => { await api('DELETE', 'manage', null, auth); mine.drop(code); go('/quan-ly'); toast('Đã xóa tin'); });
        } }, 'Xóa tin')),
      !it.hidden && h('p', null, h('a', { href: '/tin/' + it.id }, 'Xem tin trên trang'))));
}

/* ---------- Quản trị ---------- */
let adminPass = '';
try { adminPass = sessionStorage.getItem('quan-tri') || ''; } catch { /* bỏ qua */ }
const remember = (v) => { adminPass = v; try { v ? sessionStorage.setItem('quan-tri', v) : sessionStorage.removeItem('quan-tri'); } catch { /* bỏ qua */ } };

async function admin(params) {
  const auth = { 'X-Admin': encodeURIComponent(adminPass) };
  const login = (msg) => {
    const box = h('input', { class: 'input', id: 'pw', type: 'password', autocomplete: 'current-password', required: true });
    return h('form', { class: 'form stack', onsubmit: (e) => { e.preventDefault(); remember(box.value.trim()); render(); } },
      h('h1', null, 'Quản trị'), h('div', { class: 'field' }, h('label', { for: 'pw' }, 'Mật khẩu quản trị'), box, msg && h('p', { class: 'err' }, msg)), h('button', { class: 'btn btn-blue' }, 'Vào trang quản trị'));
  };
  if (!adminPass) return login();
  const view = params.get('xem') || '', q = params.get('q') || '';
  let data;
  try { data = await api('GET', 'admin/listings?' + new URLSearchParams({ xem: view, q }), null, auth); }
  catch (e) { if (e.status !== 401) throw e; remember(''); return login(e.message); }
  const act = (label, path, body, cls, ask) => h('button', { class: 'btn ' + (cls || ''), onclick: (e) => {
    if (ask && !confirm(ask)) return;
    busy(e.target, async () => { await api('POST', 'admin/' + path, body, auth); await render(true); toast('Đã xong: ' + label.toLowerCase()); });
  } }, label);
  const views = [['', 'Bị báo cáo'], ['da-go', 'Đã gỡ'], ['tat-ca', 'Tất cả tin']];
  return [h('div', { class: 'list-head' }, h('h1', null, 'Quản trị'), h('button', { class: 'link', onclick: () => { remember(''); render(); } }, 'Thoát')),
    h('nav', { class: 'cats', 'aria-label': 'Nhóm tin' }, views.map(([k, v]) => h('a', { href: '/admin' + (k ? '?xem=' + k : ''), 'aria-current': k === view ? 'page' : null }, v))),
    h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); go('/admin?' + new URLSearchParams({ xem: view, q: new FormData(e.target).get('q') })); } },
      h('input', { class: 'input form', name: 'q', value: q, 'aria-label': 'Tìm tin', placeholder: 'Tìm theo tên cost, wig hoặc số điện thoại' }), h('button', { class: 'btn' }, 'Tìm trong nhóm này')),
    !data.items.length && h('p', { class: 'empty' }, view ? 'Không có tin nào ở đây.' : 'Không có tin nào đang bị báo cáo.'),
    data.items.map((it) => h('div', { class: 'adm' }, h('img', { src: photo(it.images[0], true), alt: '' }), h('div', { class: 'stack' },
      h('h2', null, it.hidden ? it.title : h('a', { href: '/tin/' + it.id }, it.title)),
      h('p', { class: 'small' }, `${money(it.price)}. ${it.seller}, ${[it.phone, it.facebook].filter(Boolean).join(', ')}. ${it.area}. Đăng ${ago(it.createdAt)}.${it.sold ? ' Đã bán.' : ''}${it.hidden ? ' Đã gỡ.' : ''}`),
      h('p', { class: 'desc small muted' }, it.description),
      it.reports.length > 0 && h('div', { class: 'note note-warn small' }, h('strong', null, `${it.reports.length} báo cáo`), it.reports.map((r) => h('p', null, cfg.reasons[r.reason] + (r.note ? ': ' + r.note : '')))),
      h('div', { class: 'row' },
        it.hidden ? act('Hiện lại', 'hien-lai', { id: it.id }) : act('Gỡ tin', 'go', { id: it.id }, 'btn-blue'),
        it.reports.length > 0 && act('Bỏ qua báo cáo', 'bo-qua', { id: it.id }),
        act('Chặn người này', 'chan', { id: it.id }, 'btn-danger', 'Gỡ mọi tin dùng số điện thoại hoặc Facebook này và không cho đăng thêm?'),
        act('Xóa hẳn', 'xoa', { id: it.id }, 'btn-danger', 'Xóa hẳn tin này? Không khôi phục lại được.'))))),
    data.blocked.length > 0 && h('details', null, h('summary', null, `Đang chặn ${data.blocked.length} số điện thoại hoặc Facebook`),
      h('ul', { class: 'mine' }, data.blocked.map((c) => h('li', null, h('span', null, c), act('Bỏ chặn', 'bo-chan', { contact: c })))))];
}

/* ---------- Điều hướng ---------- */
let dirty = false, turn = 0;
function show(view, keepScroll) {
  main.replaceChildren(...[view].flat(9).filter(Boolean));
  if (!keepScroll) scrollTo(0, 0);
}
async function render(keepScroll) {
  const mineTurn = ++turn;
  const params = new URLSearchParams(location.search), p = location.pathname;
  searchForm.q.value = p === '/' ? params.get('q') || '' : '';
  dirty = false;
  let view, title;
  try {
    cfg = cfg || await api('GET', 'config');
    const m = /^\/tin\/([a-f0-9]{10})$/.exec(p);
    if (p === '/') { title = 'Sang Tay: mua bán đồ cosplay cũ, đăng tin không cần tài khoản'; view = await home(params); }
    else if (m) view = await detail(m[1]);
    else if (p === '/dang-tin') { title = 'Đăng tin bán đồ cosplay, Sang Tay'; view = post(); }
    else if (p === '/quan-ly') { title = 'Tin của tôi, Sang Tay'; let c = location.hash.slice(1); try { c = decodeURIComponent(c); } catch { /* giữ nguyên */ } view = await manage(c); }
    else if (p === '/admin') { title = 'Quản trị, Sang Tay'; view = await admin(params); }
    else throw Object.assign(new Error('Địa chỉ này không có trên trang.'), { status: 404 });
  } catch (e) {
    title = 'Sang Tay';
    view = h('div', { class: 'empty' }, h('h1', null, e.status === 404 ? 'Không tìm thấy' : 'Chưa tải được trang'), h('p', null, e.message),
      h('div', { class: 'row' }, e.status !== 404 && h('button', { class: 'btn btn-blue', onclick: () => render() }, 'Thử lại'), h('a', { class: 'btn', href: '/' }, 'Về trang chủ')));
  }
  if (mineTurn !== turn) return;
  if (title) document.title = title;
  show(view, keepScroll);
}
const leaveOk = () => !dirty || confirm('Tin chưa đăng sẽ mất. Vẫn rời trang?');
function go(url) { if (!leaveOk()) return; history.pushState(null, '', url); render(); main.focus({ preventScroll: true }); }
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (a && a.classList.contains('skip')) { e.preventDefault(); main.focus(); return; }
  if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.target || a.origin !== location.origin) return;
  e.preventDefault();
  go(a.href);
});
searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = searchForm.q.value.trim();
  go(q ? '/?' + new URLSearchParams({ q }) : '/');
});
addEventListener('popstate', () => render());
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
render();
