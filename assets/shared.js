const $ = selector => document.querySelector(selector);
const statuses = { can_ap_dung: 'Cần áp dụng', dang_dung: 'Đang dùng', tham_khao: 'Tham khảo' };
const stages = { tier1: 'Tầng 1', tier2: 'Tầng 2', admin: 'Admin' };
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const validURL = url => /^https?:\/\//i.test(url) && URL.canParse(url);
function link(url, label = url) {
  if (!validURL(url)) return escapeHTML(label);
  return `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(label)} ↗</a>`;
}
function dateText(value, time = false) {
  const date = new Date(value);
  return isNaN(date) ? '—' : date.toLocaleString('vi-VN', {
    day:'2-digit', month:'2-digit', year:'numeric', timeZone:'Asia/Ho_Chi_Minh',
    ...(time ? {hour:'2-digit', minute:'2-digit'} : {})
  });
}
const paths = {
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14M6 2l6 2 6-2',
  menu:'M3 5h18M3 12h18M3 19h18',
  list:'M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5',
  moon:'M21 13a9 9 0 1 1-10-10 8 8 0 0 0 10 10Z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  print:'M6 8V3h12v5M6 18H3V9h18v9h-3M6 14h12v7H6zM17 11.5h1',
  edit:'m4 16 13-13 4 4L8 20l-5 1zM14 6l4 4M12 21h9',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  down:'M12 3v18m-7-7 7 7 7-7',
  close:'M5 5l14 14M19 5 5 19',
  log:'M3 6h18v4H3zm2 4v11h14V10m-9 4h4M5 3h14',
  inbox:'M3 13l3-8h12l3 8v6H3zm0 0h5l2 3h4l2-3h5',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  shield:'M12 2 3 6v5q0 7 9 11 9-4 9-11V6zM8 12l3 3 5-6',
  coins:'M14 9A6 6 0 1 1 2 9a6 6 0 1 1 12 0ZM10 18a6 6 0 1 0 7-9M8 7v4m8 3v3',
  layers:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  radar:'M21 12a9 9 0 1 1-9-9M17 12a5 5 0 1 1-5-5M12 12 22 2',
  back:'M21 12H3m7-7-7 7 7 7'
};
function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)));
function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#theme').innerHTML = icon(dark ? 'sun' : 'moon');
  $('#theme').setAttribute('aria-pressed', dark);
}
try { setTheme(localStorage.getItem('sotay_ai_theme') === 'dark'); } catch { setTheme(false); }
$('#theme').onclick = () => {
  setTheme(document.documentElement.dataset.theme !== 'dark');
  try { localStorage.setItem('sotay_ai_theme', document.documentElement.dataset.theme); } catch {}
};
