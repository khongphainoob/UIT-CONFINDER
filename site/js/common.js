// TV2: chỉ shell UI (sprite icon, header, nav, menu mobile, footer, nạp widget AI). Không fetch dữ liệu, không lưu hội nghị ở đây.
import { AI_API_BASE } from './config.js';
import { ROUTES } from './routes.js';

// Tham khảo Hoagjaxz/uit-confinder: tools/chrome.mjs (khung header/footer, brand), site/js/nav.js (menu + Escape).

// Một mảng cấu hình nav duy nhất: [pageKey, nhãn, đường dẫn tương đối]. Trang chưa có thì xoá dòng tương ứng.
const navigation = [
  ['home', 'Trang chủ', ROUTES.home],
  ['explore', 'Hội nghị', ROUTES.conferences],
  // Luôn hiện để người xem biết có tính năng này. Khi chưa có backend (AI_API_BASE trống),
  // trang match tự báo "chưa bật" và chỉ sang trang Hội nghị, không để trang hỏng.
  // `?? 'match.html'`: trình duyệt có thể còn routes.js cũ trong cache (GitHub Pages cache 10 phút,
  // bản cũ chưa có khóa match) trong khi common.js đã mới, khi đó link thành "undefined" và báo 404.
  ['match', 'Gợi ý AI', ROUTES.match ?? 'match.html'],
  ['saved', 'Đã lưu', ROUTES.saved],
  ['about', 'Giới thiệu dữ liệu', ROUTES.about],
];
const footerNote = 'Hãy kiểm tra lại trên trang chính thức của hội nghị trước khi nộp bài.';
// Cột "Dữ liệu" của footer: [nhãn, đường dẫn, là link ra ngoài]. Cùng các link nguồn đã có trên trang Giới thiệu dữ liệu.
const dataLinks = [
  ['CCFDDL', 'https://ccfddl.com/', true],
  ['Xếp hạng CORE', 'https://portal.core.edu.au/conf-ranks/', true],
  ['Trang CCF', 'https://www.ccf.org.cn/', true],
  ['Báo dữ liệu sai', `${ROUTES.about}#lien-he`, false],
];
const projectLinks = [
  ['Mã nguồn', 'https://github.com/khongphainoob/UIT-CONFINDER', true],
  ['Nhóm thực hiện', `${ROUTES.about}#muc-tieu`, false],
];

// Sprite icon: chuỗi hằng do TV2 viết (không chứa dữ liệu nên được dùng insertAdjacentHTML).
// Path lấy từ sprite trong site/index.html của repo mẫu (nét giống bộ Lucide, giấy phép ISC);
// i-menu lấy từ tools/chrome.mjs; i-approx và i-help vẽ thêm cùng nét cho nhãn chất lượng dữ liệu.
const SPRITE = `<svg id="icon-sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden">
<symbol id="i-menu" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></symbol>
<symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></symbol>
<symbol id="i-x" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></symbol>
<symbol id="i-down" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>
<symbol id="i-left" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></symbol>
<symbol id="i-right" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></symbol>
<symbol id="i-star" viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></symbol>
<symbol id="i-ext" viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/></symbol>
<symbol id="i-refresh" viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5"/></symbol>
<symbol id="i-no-results" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3M8.5 8.5l5 5M13.5 8.5l-5 5"/></symbol>
<symbol id="i-alert" viewBox="0 0 24 24"><path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/></symbol>
<symbol id="i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></symbol>
<symbol id="i-calendar" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></symbol>
<symbol id="i-check-circle" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></symbol>
<symbol id="i-x-circle" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/></symbol>
<symbol id="i-check" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></symbol>
<symbol id="i-pause" viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></symbol>
<symbol id="i-approx" viewBox="0 0 24 24"><path d="M4 9c2.7-2.4 5.3-2.4 8 0s5.3 2.4 8 0M4 15c2.7-2.4 5.3-2.4 8 0s5.3 2.4 8 0"/></symbol>
<symbol id="i-pin" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></symbol>
<symbol id="i-sparkles" viewBox="0 0 24 24"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4M22 5h-4M4 17v2M5 18H3"/></symbol>
<symbol id="i-help" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/></symbol>
</svg>`;

// Tạo một icon <svg class="icon"><use href="#i-..."></svg> bằng DOM API, dùng được khi render dữ liệu.
export function createIcon(name, className = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function createBrand({ withLogo = false } = {}) {
  const brand = document.createElement('a');
  brand.className = 'brand';
  brand.href = ROUTES.home;
  if (withLogo) {
    // alt rỗng: chữ "UIT ConFinder" ngay sau đã là tên link, logo chỉ trang trí
    const logo = document.createElement('img');
    logo.className = 'brand__logo';
    logo.src = 'assets/logo-mark.svg';
    logo.alt = '';
    logo.width = 28;
    logo.height = 28;
    brand.append(logo);
  }
  const accent = document.createElement('span');
  accent.className = 'brand__accent';
  accent.textContent = 'ConFinder';
  brand.append('UIT ', accent);
  return brand;
}

// Dựng <nav> từ danh sách [pageKey, nhãn, đường dẫn]; mục trùng `current` được đánh dấu aria-current.
function createNav(className, label, items, current) {
  const nav = document.createElement('nav');
  nav.className = className;
  nav.setAttribute('aria-label', label);
  for (const [key, text, href] of items) {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = text;
    if (key === current) link.setAttribute('aria-current', 'page');
    nav.append(link);
  }
  return nav;
}

// pageKey: 'home' | 'explore' | 'detail' | 'match' | 'saved' | 'about' | 'components'
export function initCommonUI(pageKey) {
  if (!document.getElementById('icon-sprite')) document.body.insertAdjacentHTML('afterbegin', SPRITE);
  // main nhận focus khi bấm skip link
  const main = document.getElementById('main');
  if (main && !main.hasAttribute('tabindex')) main.tabIndex = -1;
  // trang chi tiết thuộc nhánh Khám phá
  const current = pageKey === 'detail' ? 'explore' : pageKey;

  const host = document.querySelector('[data-site-header]');
  if (host) {
    const row = document.createElement('div');
    row.className = 'container header-row';

    const toggle = document.createElement('button');
    toggle.className = 'menu-toggle';
    toggle.type = 'button';
    toggle.setAttribute('aria-controls', 'site-nav');
    toggle.setAttribute('aria-expanded', 'false');
    const toggleText = document.createElement('span');
    toggleText.className = 'visually-hidden';
    toggleText.textContent = 'Mở menu';
    toggle.append(createIcon('menu'), toggleText);

    const nav = createNav('site-nav', 'Điều hướng chính', navigation, current);
    nav.id = 'site-nav';

    const setMenu = (open) => {
      nav.dataset.open = String(open);
      toggle.setAttribute('aria-expanded', String(open));
      toggleText.textContent = open ? 'Đóng menu' : 'Mở menu';
    };
    toggle.addEventListener('click', () => setMenu(nav.dataset.open !== 'true'));
    // Escape đóng menu và trả focus về nút, dù focus đang ở nút hay trong nav
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && nav.dataset.open === 'true') {
        setMenu(false);
        toggle.focus();
      }
    });

    // footer nền mực không gắn logo: chữ C tím chìm trên nền tối
    row.append(createBrand({ withLogo: true }), toggle, nav);
    host.replaceChildren(row);
  }

  const footer = document.querySelector('[data-site-footer]');
  if (footer) {
    const grid = document.createElement('div');
    grid.className = 'container footer-grid';

    const intro = document.createElement('div');
    intro.className = 'footer-intro';
    const tagline = document.createElement('p');
    tagline.className = 'footer-intro__text';
    tagline.textContent = 'Hạn nộp bài hội nghị khoa học máy tính, hiển thị theo giờ GMT+7.';
    intro.append(createBrand(), tagline);

    // không đánh dấu trang hiện tại ở footer
    const pages = createNav('footer-links', 'Các trang', navigation, null);
    const project = footerColumn('Dự án', createLinkList(projectLinks));
    project.classList.add('footer-col--wide'); // chỉ 2 link: trên điện thoại trải cả hàng, link nằm ngang
    grid.append(intro, footerColumn('Trang', pages), footerColumn('Dữ liệu', createLinkList(dataLinks)), project);

    const legal = document.createElement('div');
    legal.className = 'container footer-legal';
    // câu nhắc là nguyên tắc chính của site (luôn kiểm tra nguồn chính thức) nên sáng hơn và có icon
    const note = document.createElement('p');
    note.className = 'footer-legal__note';
    note.append(createIcon('check-circle'), footerNote);
    const team = document.createElement('p');
    team.textContent = 'Đồ án IE104, UIT · Nhóm 7';
    legal.append(note, team);

    footer.replaceChildren(grid, legal);
  }

  // Widget AI (js/ui/ai-assistant.js): chỉ tải khi đã cấu hình backend. import() động để tránh
  // vòng import (widget dùng createIcon của file này) và để trang không tốn tải khi chưa có backend.
  // Trang Gợi ý AI đã có form đầy đủ nên không cần nút nổi.
  if (AI_API_BASE && pageKey !== 'match') {
    import('./ui/ai-assistant.js')
      .then(({ initAiAssistant }) => initAiAssistant({ apiBase: AI_API_BASE }))
      .catch((error) => console.error('Không tải được widget AI:', error));
  }
}

// Dựng <ul> từ [nhãn, đường dẫn, là link ra ngoài]; link ngoài có icon và chữ ẩn "(trang ngoài)" cho trình đọc màn hình.
// Dùng danh sách thường, không <nav>: đây là link tham khảo, không phải điều hướng trong site (tránh thừa landmark)
function createLinkList(items) {
  const list = document.createElement('ul');
  list.className = 'footer-links';
  for (const [text, href, external] of items) {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = text;
    if (external) {
      link.rel = 'noopener';
      const hint = document.createElement('span');
      hint.className = 'visually-hidden';
      hint.textContent = ' (trang ngoài)';
      link.append(createIcon('ext'), hint);
    }
    const item = document.createElement('li');
    item.append(link);
    list.append(item);
  }
  return list;
}

// Một cột footer: tiêu đề + danh sách link dọc
function footerColumn(title, links) {
  const column = document.createElement('div');
  const heading = document.createElement('h2');
  heading.className = 'footer-title';
  heading.textContent = title;
  column.append(heading, links);
  return column;
}
