'use strict';
const e = escapeHTML;
const login = $('#login'), workspace = $('#workspace'), modal = $('#modal'), form = $('#entry-form');
const configKey = 'sotay_ai_github';
const files = {
  book:'../data/chapters.json', drafts:'../data/drafts.json',
  log:'../data/skip_log.json', radar:'../data/radar.md'
};
const pathOf = key => files[key].slice(3);
const now = () => new Date().toISOString();
const uid = type => type + '-' + crypto.randomUUID();
let config, data, hashes, layout, busy = false, dirty = false;
const radar = $('#editor textarea');
const tabs = {drafts:'Duyệt nháp',layout:'Bố cục & Bài viết',merge:'Gộp bài trùng chủ đề',radar:'Radar',skip:'Skip Log'};
let tab;

function toast(message, error = false) {
  const box = document.createElement('div');
  box.className = error ? 'toast error' : 'toast';
  box.textContent = message;
  document.querySelectorAll('.alerts').forEach(container => container.replaceChildren());
  $(modal.open ? 'dialog .alerts' : 'body > .alerts').append(box);
  setTimeout(() => box.remove(),error ? 9500 : 3200);
}
async function run(message, action) {
  if (busy) return;
  busy = true;
  document.body.setAttribute('aria-busy','true');
  login.inert = workspace.inert = form.inert = $('#logout').disabled = true;
  toast(message);
  try { await action(); }
  catch (err) { toast(err.message || 'Không thể hoàn tất thao tác.',true); }
  finally {
    login.inert = workspace.inert = form.inert = $('#logout').disabled = false;
    document.body.removeAttribute('aria-busy');
    busy = false;
  }
}
function encode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i=0; i<bytes.length; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
function decode(base64) {
  return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(base64), c=>c.charCodeAt(0)));
}
const conflict = 'Dữ liệu trên GitHub đã thay đổi. Hãy sao chép phần đang sửa rồi tải lại dữ liệu trước khi lưu.';
async function api(endpoint, method = 'GET', payload) {
  const {owner,repo,token} = config;
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const response = await fetch(endpoint ? base + '/' + endpoint : base, {
    method, cache:'no-store', redirect:'error',
    headers:{Accept:'application/vnd.github+json',Authorization:'Bearer ' + token,'Content-Type':'application/json'},
    body:payload && JSON.stringify(payload)
  });
  if (!response.ok) {
    const errors = {401:'Token không hợp lệ hoặc đã hết hạn.',403:'Kiểm tra quyền Contents và hạn mức GitHub.',
      404:'Không tìm thấy kho, nhánh hoặc tệp. Kiểm tra cấu hình và quyền truy cập.',
      409:conflict,422:method === 'PATCH' ? conflict : 'GitHub từ chối dữ liệu. Kiểm tra nhánh và quyền ghi.'};
    throw new Error(`GitHub ${response.status} · ${errors[response.status] || 'Yêu cầu thất bại. Kiểm tra lại trước khi thử lần nữa.'}`);
  }
  return response.json();
}
const contents = (key,ref) => api(`contents/${pathOf(key)}?ref=${encodeURIComponent(ref)}`);
async function load() {
  const next = {}, shas = {};
  await Promise.all(Object.keys(files).map(async key => {
    const file = await contents(key,config.branch);
    const raw = file.encoding === 'base64' ? file : await api('git/blobs/' + file.sha);
    const text = decode(raw.content);
    next[key] = key === 'radar' ? text : JSON.parse(text);
    shas[key] = file.sha;
  }));
  if (next.book.chapters?.length !== 6 || !next.drafts.drafts || !next.log.items) throw Error('Dữ liệu sách không đúng cấu trúc.');
  hashes = shas;
  data = next;
  tab ??= data.drafts.drafts.length ? 'drafts' : 'layout';
  resetLayout();
  radar.value = data.radar;
  preview();
  render();
}
// Multi-file moves publish through a single non-forced branch update.
// Check each affected blob against the version the editor actually saw.
async function commit(changes, message) {
  const keys = Object.keys(changes);
  const branch = config.branch;
  const ref = 'heads/' + branch.split('/').map(encodeURIComponent).join('/');
  const multiple = keys.length > 1;
  const parent = multiple ? (await api('git/ref/' + ref)).object.sha : null;
  const encoded = {};
  for (const key of keys) {
    const current = await contents(key,parent || branch);
    if (!hashes[key] || current.sha !== hashes[key]) throw Error(conflict);
    const value = changes[key];
    if (key !== 'radar') (key === 'book' ? value.meta : value).updated_at = now();
    encoded[key] = encode(key === 'radar' ? value : JSON.stringify(value,null,2) + '\n');
  }
  if (!multiple) {
    const key = keys[0];
    const result = await api('contents/' + pathOf(key),'PUT',{message,branch,sha:hashes[key],content:encoded[key]});
    hashes[key] = result.content.sha;
  } else {
    const base = await api('git/commits/' + parent);
    const tree = [];
    for (const key of keys) {
      const blob = await api('git/blobs','POST',{content:encoded[key],encoding:'base64'});
      tree.push({path:pathOf(key),mode:'100644',type:'blob',sha:blob.sha});
    }
    const root = await api('git/trees','POST',{base_tree:base.tree.sha,tree});
    const revision = await api('git/commits','POST',{message,tree:root.sha,parents:[parent]});
    await api('git/refs/' + ref,'PATCH',{sha:revision.sha,force:false});
    keys.forEach((key,i) => hashes[key] = tree[i].sha);
  }
  Object.assign(data,changes);
  if (changes.book) resetLayout();
  modal.close();
  render();
  toast(message + ' · Đã lưu lên GitHub');
}
function connect(settings) {
  run('Đang kiểm tra quyền truy cập và tải dữ liệu…',async () => {
    config = settings;
    const repo = await api('');
    if (repo.archived || repo.permissions?.push === false) {
      throw Error('Tài khoản không thể ghi vào kho này. Hãy kiểm tra kho và quyền truy cập.');
    }
    await load();
    sessionStorage.setItem(configKey,JSON.stringify(config));
    login.elements.token.value = '';
    $('#repo').textContent = `${config.owner}/${config.repo} · ${config.branch}`;
    login.hidden = true;
    workspace.hidden = $('#logout').hidden = false;
    toast('Đã kết nối và tải đủ 4 tệp.');
  });
}
login.onsubmit = event => {
  event.preventDefault();
  const settings = Object.fromEntries([...new FormData(login)].map(([k,v])=>[k,v.trim()]));
  if (Object.values(settings).some(v=>!v) || !/^[\w.-]+$/.test(settings.repo) || /^\.+$/.test(settings.repo) ||
    !/^[\w-]+$/.test(settings.owner) || settings.branch.includes('..')) return toast('Kiểm tra token, tên kho và nhánh.',true);
  connect(settings);
};
const pending = () => dirty || !!$('#merge-form') || (data && radar.value !== data.radar.replace(/\r\n?/g,'\n'));
window.onbeforeunload = event => {
  if (pending() || busy || modal.open) { event.preventDefault(); event.returnValue = ''; }
};
$('#logout').onclick = () => {
  if (pending() && !confirm('Bỏ các thay đổi chưa lưu và đăng xuất?')) return;
  sessionStorage.removeItem(configKey);
  config = data = layout = hashes = null;
  tab = undefined;
  dirty = false;
  login.reset();
  login.hidden = false;
  workspace.hidden = $('#logout').hidden = true;
  radar.value = '';
  form.replaceChildren();
  for (const id of ['drafts','layout','merge','skip','preview','repo']) $('#'+id).replaceChildren();
  toast('Đã đăng xuất và xóa token.');
};
$('#refresh').onclick = () => {
  if (!pending() || confirm('Bỏ thay đổi chưa lưu và tải lại từ GitHub?')) {
    run('Đang tải lại…',async () => { await load(); toast('Đã cập nhật dữ liệu.'); });
  }
};
function resetLayout() {
  layout = structuredClone(data.book);
  dirty = false;
}
function ensureSaved() {
  if (!dirty) return true;
  toast('Hãy lưu hoặc hủy thay đổi bố cục trước khi tiếp tục.',true);
  return false;
}
function showTab(id) {
  tab = id;
  for (const key of Object.keys(tabs)) $('#'+key).hidden = key !== id;
  for (const button of $('nav').children) button.setAttribute('aria-pressed',button.value === id);
}
$('nav').onclick = event => {
  const button = event.target.closest('button');
  if (!button || button.value === tab || (button.value !== 'layout' && !ensureSaved())) return;
  if ($('#merge-form')) {
    if (!confirm('Bỏ nội dung đang chỉnh sửa trong bản gộp?')) return;
    $('#merge-editor').replaceChildren();
  }
  showTab(button.value);
};
function render() {
  if (tab === 'drafts' && !data.drafts.drafts.length) tab = 'layout';
  $('nav').innerHTML = Object.entries(tabs).map(([key,label])=>
    `<button value="${key}">${label}${key==='drafts' ? ' · '+data.drafts.drafts.length : key==='skip' ? ' · '+data.log.items.length : ''}</button>`).join('');
  renderDrafts();
  renderLayout();
  renderMerge();
  renderLog();
  showTab(tab);
}
const options = (map,selected) => Object.entries(map).map(([value,label]) =>
  `<option value="${e(value)}" ${value===selected?'selected':''}>${e(label)}</option>`).join('');
const chapterOptions = selected => options(Object.fromEntries(layout.chapters.map(c=>[c.id,c.title])),selected);
const chapter = (book,id) => book.chapters.find(c=>c.id===id);
const allEntries = book => book.chapters.flatMap(c=>c.entries);
const entryById = (book,id) => allEntries(book).find(item=>item.id===id);
function blank(title = '') {
  return {id:uid('entry'),title,status:'tham_khao',summary:'',problem:'',tags:[],workflow_steps:[],
    radar_fit:{score:1,reason:''},trust_check:{verdict:'Chưa kiểm chứng',notes:''},
    repo_info:null,sources:[],created_at:now(),updated_at:now()};
}
function field(label,name,value,attrs='',rows=0,wide=false) {
  return `<label class="${wide?'wide':''}">${label}${rows
    ? `<textarea name="${name}" rows="${rows}" ${attrs}>${e(value)}</textarea>`
    : `<input name="${name}" value="${e(value)}" ${attrs}>`}</label>`;
}
function sourceRow(source={}) {
  return `<div class="source">${field('Tên nguồn','label',source.label)}
    ${field('Đường dẫn','url',source.url,'required type="url" pattern="https?://.+"')}
    <button type="button" data-remove aria-label="Bỏ nguồn">${icon('close')}</button></div>`;
}
function entryFields(item,target) {
  const repo = item.repo_info || {};
  return `<div class="fields">
    <label>Chương đích<select name="chapter">${chapterOptions(target)}</select></label>
    <label>Trạng thái<select name="status">${options(statuses,item.status)}</select></label>
    ${field('Tiêu đề','title',item.title,'required pattern=".*\\S.*"',0,true)}
    ${field('Tóm tắt','summary',item.summary,'',3,true)}
    ${field('Vấn đề giải quyết','problem',item.problem,'',3,true)}
    ${field('Quy trình từng bước (mỗi dòng một bước)','steps',item.workflow_steps.join('\n'),'',5,true)}
    ${field('Thẻ (ngăn cách bằng dấu phẩy)','tags',item.tags.join(', '),'',0,true)}
    ${field('Điểm Radar / 10','score',item.radar_fit.score,'type="number" min="1" max="10" required')}
    ${field('Kết luận kiểm chứng','verdict',item.trust_check.verdict)}
    ${field('Lý do chấm điểm','reason',item.radar_fit.reason,'',3)}
    ${field('Ghi chú kiểm chứng','notes',item.trust_check.notes,'',3)}
  </div>
  <details ${repo.url?'open':''}><summary>Kho GitHub (tùy chọn)</summary>
    <div class="fields">
      ${field('URL kho (xóa để bỏ liên kết)','repoURL',repo.url,'type="url" pattern="https?://.+"')}
      ${field('Số sao','stars',repo.stars,'type="number" min="0"')}
      ${field('Commit gần nhất','last',repo.last_commit?.slice(0,10),'type="date"')}
      ${field('Giấy phép','license',repo.license)}
    </div>
  </details>
  <div data-sources>${item.sources.map(sourceRow).join('')}</div>
  <button type="button" data-add-source>+ Thêm nguồn</button>`;
}
const unique = values => [...new Set(values)];
function readEntry(original,values) {
  const val = key=>values.get(key).trim();
  const urls = values.getAll('url'), labels = values.getAll('label');
  const repoURL = val('repoURL');
  return {...original,title:val('title'),status:val('status'),summary:val('summary'),problem:val('problem'),
    tags:unique(val('tags').split(',').map(s=>s.trim()).filter(Boolean)),
    workflow_steps:val('steps').split('\n').map(s=>s.trim()).filter(Boolean),
    radar_fit:{score:Number(val('score')),reason:val('reason')},
    trust_check:{verdict:val('verdict'),notes:val('notes')},
    repo_info:repoURL ? {url:repoURL,stars:Number(val('stars')),last_commit:val('last'),license:val('license')} : null,
    sources:urls.map((url,i)=>({label:labels[i].trim() || url.trim(),url:url.trim()})),updated_at:now()};
}
function openForm(title,body,action,submit,extra='') {
  $('dialog .alerts').replaceChildren();
  form.innerHTML = `<div class="row heading"><h2 id="modal-title">${e(title)}</h2>
    <button class="plain" type="button" data-close aria-label="Đóng">${icon('close')}</button></div>
    ${body}<div class="save"><button type="button" data-close>Hủy</button>${extra}
    <button class="primary">${action}</button></div>`;
  form.onsubmit = event => {
    event.preventDefault();
    if (!busy) submit(new FormData(form),event.submitter);
  };
  modal.showModal();
  modal.scrollTop = 0;
}
function revealInvalidField(event) {
  const details = event.target.closest('details');
  if (details) details.open = true;
}
function handleEntryFields(event) {
  const button = event.target.closest('button');
  if (button?.hasAttribute('data-remove')) button.closest('.source').remove();
  if (button?.hasAttribute('data-add-source')) {
    const sources = event.currentTarget.querySelector('[data-sources]');
    sources.insertAdjacentHTML('beforeend',sourceRow());
    sources.lastElementChild.querySelector('input').focus();
  }
}
form.addEventListener('invalid',revealInvalidField,true);
form.onclick = event => {
  if (event.target.closest('[data-close]')) modal.close();
  handleEntryFields(event);
};
modal.oncancel = event => { if (busy) event.preventDefault(); };

function renderDrafts() {
  const drafts = data.drafts.drafts;
  $('#drafts').innerHTML = '<h2>Duyệt nháp</h2>' + (drafts.map(({entry:item,ai_notes,suggested_chapter_id},i)=>`
    <article class="panel">
      <div class="row"><span class="badge dang_dung">${e(chapter(layout,suggested_chapter_id)?.title)}</span>
      <span class="badge">Radar ${e(item.radar_fit.score)}/10</span>
      <span class="badge">${icon('shield')} ${e(item.trust_check.verdict)}</span></div>
      <h3>${e(item.title)}</h3><p>${e(item.summary)}</p>
      <p class="note"><b>Ghi chú AI · </b>${e(ai_notes)}</p>
      <div class="row"><button class="primary" data-review="${i}">Sửa &amp; Xuất bản</button>
      <button data-skip="${i}">Đẩy Skip Log</button></div>
    </article>`).join('') || '<p>Đã duyệt hết bản nháp.</p>');
}
$('#drafts').onclick = event => {
  const button = event.target.closest('button');
  if (!button || !ensureSaved()) return;
  const index = Number(button.dataset.review ?? button.dataset.skip);
  const draft = data.drafts.drafts[index];
  const {entry,ai_notes,suggested_chapter_id} = draft;
  if ('skip' in button.dataset) return askSkip(entry,suggested_chapter_id,index);
  openForm('Duyệt bản nháp',`<p class="note">${e(ai_notes)}</p>`+entryFields(entry,suggested_chapter_id),
    'Xuất bản',(values,submitter)=>{
      const target = values.get('chapter');
      const item = readEntry(entry,values);
      if (submitter?.id==='skip-edited') return askSkip(item,target,index);
      if (entryById(data.book,item.id)) return toast('Mã mục đã xuất hiện trong sách. Hãy kiểm tra lại bản nháp.',true);
      const {book,drafts} = structuredClone(data);
      chapter(book,target).entries.push(item);
      drafts.drafts.splice(index,1);
      run('Đang xuất bản…',()=>commit({book,drafts},'Xuất bản mục sách'));
    },'<button id="skip-edited">Đẩy Skip Log</button>');
};
function askSkip(item,target,index) {
  const draft = data.drafts.drafts[index];
  openForm('Đẩy sang Skip Log',`<p>${e(item.title)}</p><div class="fields">
    ${field('Lý do lọc','why',draft?.ai_notes || 'Không còn phù hợp với công việc hiện tại.','required',4,true)}</div>`,
  'Đẩy Skip Log',values=>{
    const reason = values.get('why').trim();
    if (!reason) return toast('Cần nhập lý do lọc.',true);
    const {book,drafts,log} = structuredClone(data);
    const record = {id:uid('skip'),title:item.title,reason,stage:'admin',radar_score:item.radar_fit.score,
      source_url:item.sources[0]?.url || item.repo_info?.url || '',suggested_chapter_id:target,
      original_draft:item,skipped_at:now()};
    if (draft) {
      const {entry,...metadata} = drafts.drafts.splice(index,1)[0];
      record.draft_metadata = metadata;
    } else {
      const c = chapter(book,target);
      c.entries = c.entries.filter(x=>x.id!==item.id);
    }
    log.items.unshift(record);
    run('Đang chuyển mục…',()=>commit(draft ? {log,drafts} : {log,book},'Chuyển mục sang Skip Log'));
  });
}
function renderLog() {
  $('#skip').innerHTML = '<h2>Nhật ký Đã lọc — Skip Log</h2>' + (data.log.items.map((x,i)=>`
    <article class="panel">
      <div class="row"><span class="badge can_ap_dung">${e(stages[x.stage])}</span>
      <span class="badge">Radar ${e(x.radar_score)}/10</span><small>${dateText(x.skipped_at,true)}</small></div>
      <h3>${e(x.title)}</h3><p>${e(x.reason)}</p>${link(x.source_url)}
      <div class="row"><button class="primary" data-restore="${i}">Khôi phục 1 bấm</button>
      <button class="danger" data-delete="${i}">Xóa vĩnh viễn</button></div>
    </article>`).join('') || '<p>Chưa có mục bị lọc.</p>');
}
$('#skip').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const {log,drafts} = structuredClone(data);
  const [item] = log.items.splice(Number(button.dataset.restore ?? button.dataset.delete),1);
  if ('delete' in button.dataset) {
    if (confirm(`Xóa vĩnh viễn “${item.title}” khỏi Skip Log?`))
      run('Đang xóa…',()=>commit({log},'Xóa mục khỏi Skip Log'));
    return;
  }
  const original = item.original_draft;
  const entry = original?.entry || original || {
    ...blank(item.title),radar_fit:{score:item.radar_score || 1,reason:item.reason},
    sources:item.source_url ? [{label:'Nguồn gốc',url:item.source_url}] : []
  };
  const draft = {id:uid('draft'),queue_item_id:null,created_at:now(),ai_notes:'Khôi phục từ Skip Log. '+item.reason,
    ...(original?.entry ? original : item.draft_metadata), entry};
  draft.suggested_chapter_id = item.suggested_chapter_id || draft.suggested_chapter_id || 'ch-6';
  if (drafts.drafts.some(d=>d.id===draft.id || d.entry.id===entry.id) || entryById(data.book,entry.id))
    return toast('Mục này đã có trong sách hoặc hàng đợi nháp.',true);
  drafts.drafts.unshift(draft);
  run('Đang khôi phục…',()=>commit({drafts,log},'Khôi phục về bản nháp'));
};

function renderLayout() {
  $('#layout').innerHTML = `<div class="row heading"><h2>Bố cục &amp; Bài viết</h2>
    <button data-action="new" class="primary">+ Thêm mục mới</button></div>
    <p class="muted">Kéo thả bài vào vị trí mới hoặc dùng các nút di chuyển.</p>` +
    layout.chapters.map(c=>`<div class="panel chapter" data-chapter="${e(c.id)}">
    <div class="row heading"><h3>${e(c.title)} · ${c.entries.length}</h3>
    <button data-action="new">+ Thêm mục mới</button></div>
    ${c.entries.map((item,i)=>`<div class="entry" draggable="true" data-index="${i}">
      <span class="handle" aria-hidden="true">⠿</span><strong>${e(item.title)}</strong>
      <div class="row">
        <button data-action="up" ${i===0?'disabled':''}>Lên</button>
        <button data-action="down" ${i===c.entries.length-1?'disabled':''}>Xuống</button>
        <select aria-label="Chuyển chương cho ${e(item.title)}"><option value="">Chuyển chương</option>${chapterOptions('')}</select>
        <button data-action="edit">Sửa</button><button data-action="skip">Đẩy sang Skip Log</button>
        <button data-action="delete" class="danger">Xóa</button>
      </div>
    </div>`).join('') || '<small>Thả bài vào đây.</small>'}</div>`).join('') +
    `<div class="save" ${dirty?'':'hidden'}><button data-action="undo">Hủy thay đổi</button>
      <button class="primary" data-action="save">Lưu bố cục lên GitHub</button></div>`;
}
const layoutElement = $('#layout');
function markDirty() {
  dirty = true;
  renderLayout();
}
function move(from,index,to,position,focus) {
  const source = chapter(layout,from).entries;
  const dest = chapter(layout,to).entries;
  if (!source[index]) return;
  const [item] = source.splice(index,1);
  const target = position ?? dest.length;
  dest.splice(target,0,item);
  markDirty();
  const row = document.querySelectorAll('#layout .chapter')[layout.chapters.findIndex(c=>c.id===to)].querySelectorAll('.entry')[target];
  (row.querySelector(focus+':not(:disabled)') || row.querySelector('select')).focus({preventScroll:true});
  row.scrollIntoView({block:'nearest'});
}
layoutElement.onclick = event => {
  const action = event.target.closest('button')?.dataset.action;
  if (!action) return;
  if (action==='undo') {
    if (confirm('Hủy toàn bộ thay đổi bố cục chưa lưu?')) { resetLayout(); renderLayout(); }
    return;
  }
  if (action==='save') return run('Đang lưu bố cục…',()=>commit({book:structuredClone(layout)},'Cập nhật bố cục và bài viết'));
  const from = event.target.closest('.chapter')?.dataset.chapter || 'ch-1';
  const entries = chapter(layout,from).entries;
  const i = Number(event.target.closest('.entry')?.dataset.index);
  if (action==='up' || action==='down') return move(from,i,from,i+(action==='up'?-1:1),`[data-action="${action}"]`);
  if (action==='delete') {
    if (confirm(`Xóa “${entries[i].title}” khỏi bố cục?`)) { entries.splice(i,1); markDirty(); }
    return;
  }
  if (action==='skip') {
    if (ensureSaved()) askSkip(entries[i],from);
    return;
  }
  const isNew = action==='new';
  const original = isNew ? blank() : entries[i];
  openForm(isNew ? 'Thêm mục mới' : 'Sửa mục sách',entryFields(original,from),'Áp dụng',values=>{
    const target = values.get('chapter');
    const item = readEntry(original,values);
    if (!isNew && target===from) entries[i] = item;
    else {
      if (!isNew) entries.splice(i,1);
      chapter(layout,target).entries.push(item);
    }
    modal.close();
    markDirty();
  });
};
layoutElement.onchange = event => {
  const select = event.target, from = select.closest('.chapter').dataset.chapter;
  if (select.value && select.value!==from) move(from,Number(select.closest('.entry').dataset.index),select.value,null,'select');
  else select.value = '';
};
let drag = null;
function clearDrop() {
  layoutElement.querySelectorAll('.before,.after,.over').forEach(el=>el.classList.remove('before','after','over'));
}
layoutElement.ondragstart = event => {
  const row = event.target.closest('.entry');
  if (!row) return;
  drag = {from:row.closest('.chapter').dataset.chapter,index:Number(row.dataset.index)};
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain',row.querySelector('strong').textContent);
  row.classList.add('dragging');
};
layoutElement.ondragend = () => {
  drag = null;
  clearDrop();
  $('.dragging')?.classList.remove('dragging');
};
function dropTarget(event) {
  const container = event.target.closest('.chapter');
  if (!drag || !container) return;
  event.preventDefault();
  clearDrop();
  const row = event.target.closest('.entry');
  const to = container.dataset.chapter;
  let position = chapter(layout,to).entries.length;
  if (row) {
    const rect = row.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height/2;
    row.classList.add(after?'after':'before');
    position = Number(row.dataset.index)+Number(after);
  } else container.classList.add('over');
  if (event.type === 'drop') {
    if (to===drag.from && position>drag.index) position--;
    move(drag.from,drag.index,to,position,'select');
    drag = null;
  }
}
layoutElement.ondragover = layoutElement.ondrop = dropTarget;

const normalizeTopic = value => String(value ?? '').toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu,'').replace(/đ/g,'d').trim();
const topicStopWords = new Set(('va cua cho voi cac mot trong khi the for with and tai dung cach quy trinh ' +
  'de duoc nhung nay do la tu theo ban co se hay ve tren den bang vao nhu ' +
  'that this from into your you are how use using can will tool cong cu').split(' '));
function normalizeRepoURL(value) {
  if (!value || !URL.canParse(value.trim())) return '';
  const {protocol,hostname,pathname} = new URL(value.trim());
  if (!['http:','https:'].includes(protocol) || !['github.com','www.github.com'].includes(hostname)) return '';
  const [owner,repo] = pathname.toLowerCase().split('/').filter(Boolean);
  return owner && repo ? `${owner}/${repo.replace(/\.git$/,'')}` : '';
}
const overlap = (a,b) => [...a].filter(value=>b.has(value));
const jaccard = (a,b,shared) => shared ? shared / (a.size + b.size - shared) : 0;
function findDuplicateSuggestions(chapters) {
  const entries = chapters.flatMap(chapter => chapter.entries.map(entry => {
    const tags = new Map((entry.tags || []).map(tag=>[normalizeTopic(tag),tag]).filter(([key])=>key));
    const keywords = new Set(normalizeTopic(`${entry.title} ${entry.summary ?? ''}`).split(/[^a-z0-9]+/)
      .filter(word=>word.length >= 3 && /[a-z]/.test(word) && !topicStopWords.has(word)));
    return {entry,chapter,tags,keywords,repo:normalizeRepoURL(entry.repo_info?.url)};
  }));
  const suggestions = [];
  for (const [index,first] of entries.entries()) {
    for (let i = index + 1; i < entries.length; i++) {
      const second = entries[i];
      const sameRepo = first.repo && first.repo === second.repo;
      const tags = overlap(first.tags.keys(),second.tags);
      const keywords = overlap(first.keywords,second.keywords);
      const score = (sameRepo ? 0.65 : 0) + 0.26 * jaccard(first.tags,second.tags,tags.length) +
        0.07 * Math.min(tags.length,2) + 0.45 * jaccard(first.keywords,second.keywords,keywords.length);
      if (score < 0.28 && !sameRepo && tags.length < 2) continue;
      const reasons = [];
      if (sameRepo) reasons.push('Cùng kho GitHub');
      if (tags.length) reasons.push('Trùng tag: ' + tags.map(tag=>first.tags.get(tag)).join(', '));
      if (keywords.length) reasons.push('Cùng từ khóa: ' + keywords.join(', '));
      suggestions.push({first,second,score,reasons});
    }
  }
  return suggestions.sort((a,b)=>b.score-a.score).slice(0,10);
}

function renderMerge() {
  const suggestions = findDuplicateSuggestions(data.book.chapters);
  const cards = suggestions.map(({first,second,score,reasons})=>`
    <article class="panel suggestion-card">
      <span class="badge dang_dung">Độ trùng ${Math.round(Math.min(1,score)*100)}%</span>
      <div class="suggestion-pair">
        ${[first,second].map(({entry,chapter})=>`<div><strong>${e(entry.title)}</strong>
          <small>${e(chapter.title)}</small></div>`).join('')}
      </div>
      <ul>${reasons.map(reason=>`<li>${e(reason)}</li>`).join('')}</ul>
      <button type="button" data-first="${e(first.entry.id)}" data-second="${e(second.entry.id)}">Chọn cặp này để gộp</button>
    </article>`).join('');
  $('#merge').innerHTML = `<section class="suggestions" aria-labelledby="suggestions-title">
    <h2 id="suggestions-title">Gợi ý bài trùng chủ đề</h2>
    ${cards || '<p class="panel">Chưa phát hiện cặp bài nào có dấu hiệu trùng chủ đề. Bạn vẫn có thể tự chọn thủ công bên dưới.</p>'}
    </section><h2>Chọn bài để gộp</h2><p>Chọn ít nhất hai mục để tạo bản gộp và chỉnh sửa trước khi xuất bản.</p>` +
    data.book.chapters.map(c=>`<div class="panel chapter">
      <h3>${e(c.title)}</h3>${c.entries.map(item=>
        `<label class="choice"><input type="checkbox" value="${e(item.id)}">${e(item.title)}</label>`).join('')}
    </div>`).join('') +
    '<div class="save" id="merge-selection"><span>Đã chọn 0 mục</span><button class="primary" data-create-merge disabled>Tạo bản gộp</button></div>' +
    '<div id="merge-editor"></div>';
}
const selectedIds = () => [...document.querySelectorAll('#merge .choice input:checked')].map(el=>el.value);
function updateMergeSelection() {
  const count = selectedIds().length;
  $('#merge-selection span').textContent = `Đã chọn ${count} mục`;
  $('[data-create-merge]').disabled = count < 2;
}
$('#merge').onchange = event => {
  if (event.target.matches('.choice input')) updateMergeSelection();
};
function combine(items) {
  const best = items.reduce((a,b)=>a.radar_fit.score>=b.radar_fit.score ? a : b);
  const collect = key=>unique(items.map(x=>x[key]).filter(Boolean)).join('\n\n');
  const sources = new Map();
  for (const item of items) {
    for (const source of item.sources) sources.set(source.url,source);
    const url = item.repo_info?.url;
    if (url && !sources.has(url)) sources.set(url,{label:'GitHub',url});
  }
  return {...blank(),title:unique(items.map(x=>x.title)).join(' · '),status:best.status,
    summary:collect('summary'),problem:collect('problem'),tags:unique(items.flatMap(x=>x.tags)),
    workflow_steps:items.flatMap(x=>x.workflow_steps),radar_fit:best.radar_fit,
    trust_check:{verdict:unique(items.map(x=>x.trust_check.verdict)).join(' · '),
      notes:unique(items.map(x=>x.trust_check.notes)).join('\n')},
    sources:[...sources.values()],repo_info:items.find(x=>x.repo_info)?.repo_info || null};
}
$('#merge').onclick = event => {
  const button = event.target.closest('button');
  if (!button?.matches('[data-first],[data-create-merge]') || !ensureSaved()) return;
  if ($('#merge-form') && !confirm('Bỏ nội dung đang chỉnh sửa và tạo bản gộp mới?')) return;
  if (button.hasAttribute('data-first')) {
    for (const input of document.querySelectorAll('#merge .choice input')) {
      input.checked = input.value === button.dataset.first || input.value === button.dataset.second;
    }
    updateMergeSelection();
  }
  const ids = selectedIds();
  if (ids.length < 2) return;
  const items = ids.map(id=>entryById(data.book,id));
  const source = data.book.chapters.find(c=>c.entries.includes(items[0]));
  const merged = combine(items);
  const editor = $('#merge-editor');
  editor.innerHTML = `<form id="merge-form" class="panel" aria-labelledby="merge-form-title">
    <h2 id="merge-form-title" tabindex="-1">Bản gộp</h2>
    <p>Bản gộp sẽ thay thế các mục sau.</p>
    <ul>${items.map(item=>`<li>${e(item.title)}</li>`).join('')}</ul>
    ${entryFields(merged,source.id)}
    <div class="row merge-actions"><button type="button" data-cancel-merge>Hủy bản gộp</button>
      <button class="primary">Gộp &amp; Xuất bản lên GitHub</button></div></form>`;
  const mergeForm = $('#merge-form');
  mergeForm.addEventListener('invalid',revealInvalidField,true);
  mergeForm.onclick = event => {
    handleEntryFields(event);
    if (event.target.closest('[data-cancel-merge]')) {
      editor.replaceChildren();
      button.focus();
    }
  };
  mergeForm.onsubmit = event => {
    event.preventDefault();
    if (busy || !ensureSaved()) return;
    const values = new FormData(mergeForm);
    const book = structuredClone(data.book);
    for (const c of book.chapters) c.entries = c.entries.filter(x=>!ids.includes(x.id));
    chapter(book,values.get('chapter')).entries.push(readEntry(merged,values));
    run('Đang gộp bài…',()=>commit({book},'Gộp bài trùng chủ đề'));
  };
  $('#merge-form-title').focus({preventScroll:true});
  mergeForm.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
};
function preview() {
  if ($('#preview').hidden) return;
  $('#preview').innerHTML = radar.value.split('\n').map(line=>{
    const text = e(line).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/`([^`]+)`/g,'<code>$1</code>');
    const heading = text.match(/^(#{1,3}) (.*)/);
    if (heading) return `<h${heading[1].length}>${heading[2]}</h${heading[1].length}>`;
    const bullet = text.match(/^(\s*)[-*] (.*)/);
    if (bullet) return `<p class="${bullet[1]?'sub':''}">• ${bullet[2]}</p>`;
    return text ? `<p>${text}</p>` : '';
  }).join('');
}
$('#preview-toggle').onclick = event => {
  const visible = $('#preview').hidden;
  $('#preview').hidden = !visible;
  event.currentTarget.setAttribute('aria-pressed',visible);
  event.currentTarget.textContent = visible ? 'Ẩn xem trước' : 'Xem trước';
  preview();
};
radar.oninput = preview;
$('#save-radar').onclick = () => {
  if (!radar.value.trim() && !confirm('Lưu Radar trống lên GitHub?')) return;
  run('Đang lưu radar.md…',()=>commit({radar:radar.value},'Cập nhật Radar'));
};
try {
  // Every GitHub Pages project of this account shares one localStorage, so the token stays in this tab only.
  localStorage.removeItem(configKey);
  const saved = JSON.parse(sessionStorage.getItem(configKey));
  if (saved?.token) {
    $('#logout').hidden = false;
    for (const key of ['owner','repo','branch']) login.elements[key].value = saved[key];
    connect(saved);
  }
} catch { toast('Không đọc được cấu hình trong trình duyệt.',true); }
