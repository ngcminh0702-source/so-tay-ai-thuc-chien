const e = escapeHTML;
const normalize = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const drawer = $('#drawer');
const nav = $('nav');
const desktop = matchMedia('(min-width: 1000px)');
let selected = '', chapters, skipCount;
function positionMenu() {
  drawer.close();
  (desktop.matches ? $('aside') : drawer).append(nav);
}
positionMenu();
desktop.onchange = positionMenu;
$('#open').onclick = () => drawer.showModal();
$('#close').onclick = () => drawer.close();
drawer.onclick = event => { if (event.target === drawer || event.target.closest('a')) drawer.close(); };
$('#print').onclick = () => window.print();

const sizes = [...document.querySelectorAll('[data-size]')];
function resize(index) {
  document.documentElement.style.setProperty('--size', ['15px','17px','20px'][index]);
  sizes.forEach((button, i) => button.setAttribute('aria-pressed', i === index));
}
let initial = 1;
try { initial = Number(localStorage.getItem('sotay_ai_size') ?? 1); } catch {}
resize(sizes[initial] ? initial : 1);
sizes.forEach((button,i) => button.onclick = () => {
  resize(i);
  try { localStorage.setItem('sotay_ai_size', i); } catch {}
});

function cover(meta, entries) {
  const [name, ...rest] = meta.title.split(': ');
  document.title = meta.title;
  const benefits = meta.benefits.map(({title,desc},i) => `
    <div class="benefit panel">
      ${icon(['clock','shield','coins','search'][i])}
      <h3>${e(title)}</h3><p>${e(desc)}</p>
    </div>`).join('');
  $('#hero').innerHTML = `
    <div class="art">
      <img src="./assets/cover.svg" alt="" width="450" height="350">
      <div class="kicker">Sổ tay thực hành</div>
      <h1>${e(name)}<span>: </span><em>${e(rest.join(': '))}</em></h1>
      <p>${e(meta.subtitle)}</p>
      <div class="row">
        <a class="button primary" href="#ch-1">Bắt đầu đọc ${icon('down')}</a>
        <button id="find">${icon('search')} Tìm kiếm <kbd>/</kbd></button>
      </div>
    </div>
    <div class="stats">
      <div><strong>${entries.length}</strong> Mục sách</div>
      ${Object.entries(statuses).map(([key,label]) => `<div><i class="${key}"></i><strong>${entries.filter(x=>x.status===key).length}</strong> ${label}</div>`).join('')}
      <div>${icon('log')} <strong>${skipCount}</strong> Đã lọc</div>
      <div>${icon('clock')} Cập nhật <time>${dateText(meta.updated_at,true)}</time></div>
    </div>
    <div class="intro">${meta.summary.map(p=>`<p>${e(p)}</p>`).join('')}</div>
    <div class="benefits">${benefits}</div>`;
  $('#find').onclick = () => {
    $('#browse').scrollIntoView();
    $('#query').focus({preventScroll:true});
  };
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !drawer.open && !event.ctrlKey && !event.metaKey && event.target !== $('#query')) {
      event.preventDefault();
      $('#find').click();
    }
  });
}

function entryCard(item) {
  const {status, title, tags, summary, problem, workflow_steps, radar_fit:r, trust_check:t, repo_info:repo, sources} = item;
  return `<article class="panel">
    <div class="row">
      <span class="badge ${Object.hasOwn(statuses,status) ? status : ''}">${e(statuses[status])}</span>
      <span class="badge">${icon('radar')} Radar ${e(r.score)}/10</span>
      <span class="badge">${icon('shield')} ${e(t.verdict)}</span>
    </div>
    <h3>${e(title)}</h3>
    <div class="tags">${tags.map(tag=>`<span>#${e(tag)}</span>`).join(' ')}</div>
    <h4>Tóm tắt</h4><p>${e(summary)}</p>
    <h4>Vấn đề giải quyết</h4><p>${e(problem)}</p>
    <h4>Quy trình từng bước</h4><ol>${workflow_steps.map(step=>`<li>${e(step)}</li>`).join('')}</ol>
    <div class="checks">
      <div><h4>Độ khớp Radar · ${e(r.score)}/10</h4><p>${e(r.reason)}</p></div>
      <div><h4>Kiểm chứng · ${e(t.verdict)}</h4><p>${e(t.notes)}</p></div>
    </div>
    ${repo ? `<div class="repo"><b>GitHub · ${link(repo.url)}</b>
      <div>★ ${Number(repo.stars).toLocaleString('vi-VN')} sao · Commit gần nhất ${dateText(repo.last_commit)} · Giấy phép ${e(repo.license || '—')}</div></div>` : ''}
    ${sources.length ? `<h4>Nguồn tham khảo</h4><ul>${sources.map(s=>`<li>${link(s.url,s.label)}</li>`).join('')}</ul>` : ''}
  </article>`;
}
function appendix(items) {
  $('#skip-log').innerHTML = `<div class="kicker">Phụ lục</div><h2>Nhật ký Đã lọc — Skip Log</h2>` +
    (items.map(item=>`<article class="panel">
      <div class="row"><span class="badge can_ap_dung">${e(stages[item.stage])}</span>
      <span class="badge">Radar ${e(item.radar_score)}/10</span><small>${dateText(item.skipped_at)}</small></div>
      <h3>${e(item.title)}</h3><p>${e(item.reason)}</p>${link(item.source_url)}
    </article>`).join('') || '<p>Chưa có mục nào bị lọc.</p>');
}

function setup(book, items) {
  skipCount = items.length;
  chapters = book.chapters;
  const entries = chapters.flatMap(c=>c.entries);
  cover(book.meta, entries);
  $('#links').innerHTML = `<a href="#cover">${icon('book')}Trang bìa</a>` +
    chapters.map(c=>`<a href="#${e(c.id)}"><span>${String(c.number).padStart(2,'0')}</span>
      ${e(c.title.replace(/^Chương \d+:\s*/,''))}<b></b></a>`).join('') +
    `<div class="kicker">Phụ lục</div><a href="#skip-log" title="Phụ lục: Nhật ký Đã lọc — Skip Log">${icon('log')}Nhật ký Đã lọc <b>${skipCount}</b></a>`;
  $('#chapters').innerHTML = chapters.map(c=>`<section id="${e(c.id)}">
    <div class="kicker">Chương ${String(c.number).padStart(2,'0')}</div>
    <h2>${e(c.title.replace(/^Chương \d+:\s*/,''))}</h2><p class="muted">${e(c.description)}</p>
    ${c.entries.map(entryCard).join('')}<p class="empty" hidden>Không có mục phù hợp trong chương này.</p>
  </section>`).join('');
  appendix(items);
  $('#browse').hidden = false;
  $('#filters').innerHTML = Object.entries({'':'Tất cả', ...statuses}).map(([key,label]) =>
    `<button value="${key}">${key ? `<i class="${key}"></i>` : ''}${label}</button>`).join('');
  const cards = [...document.querySelectorAll('#chapters article')];
  const index = entries.map(x=>normalize([x.title,x.summary,x.problem,...x.workflow_steps,...x.tags,
    ...Object.values(x.trust_check),x.repo_info?.url].join(' ')));
  function filter() {
    const query = normalize($('#query').value.trim());
    const active = Boolean(query || selected);
    let count = 0;
    cards.forEach((card,i) => {
      card.hidden = !!((selected && entries[i].status !== selected) || !index[i].includes(query));
      if (!card.hidden) count++;
    });
    for (const c of chapters) {
      const section = document.getElementById(c.id);
      const n = section.querySelectorAll('article:not([hidden])').length;
      $(`a[href="#${c.id}"] b`).textContent = n;
      section.querySelector('.empty').hidden = n !== 0;
      section.classList.toggle('unmatched',active && n===0);
    }
    for (const button of $('#filters').children) button.setAttribute('aria-pressed',button.value === selected);
    $('#matches').textContent = `${count} / ${entries.length} mục sách${count ? '' : ' · Không có kết quả'}`;
    $('#reset').hidden = !active;
  }
  $('#query').oninput = filter;
  $('#filters').onclick = event => {
    const button = event.target.closest('button');
    if (button) { selected = button.value; filter(); }
  };
  $('#reset').onclick = () => { selected = $('#query').value = ''; filter(); };
  filter();
  const links = [...nav.querySelectorAll('a')];
  function highlight() {
    const active = links.findLast(a => {
      const section = document.getElementById(a.hash.slice(1));
      return section.offsetHeight && section.getBoundingClientRect().top < 165;
    }) || links[0];
    for (const a of links) a.setAttribute('aria-current', a===active ? 'location' : 'false');
  }
  window.addEventListener('scroll',highlight,{passive:true});
  window.addEventListener('hashchange',highlight);
  document.getElementById(location.hash.slice(1))?.scrollIntoView();
  highlight();
}
async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return response.json();
}
Promise.all([read('./data/chapters.json'),read('./data/skip_log.json')])
  .then(([book,log]) => setup(book,log.items))
  .catch(error => {
    console.error(error);
    $('#hero').innerHTML = 'Không tải được sổ tay. <a href="">Thử lại</a>';
  });
