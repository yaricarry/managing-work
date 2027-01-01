// Макеты формы LP и ленты Telegram для тестов.
import { colors, f } from '../src/card.mjs';

export const cardTitle = "Women's G-Star Raw Leather Biker Jacket Black Zip Up Size M Slim Fit Moto";
export const cardPage = ({ draft = true, photos = 0, brand = '', title = cardTitle, sku = 'A0181' } = {}) => {
  const t = (n, v = '') => `<textarea name="${n}">${v}</textarea>`;
  const i = (n, v = '') => `<input name="${n}" value="${v}">`;
  const chips = (n, all, on) => `<p>${all.map((x) => `<div data-name="${n}" class="_item${x === on ? 'Active' : ''}_1p" onclick="pick(this)"><span>${x}</span></div>`).join('')}</p>`;
  const labels = ['Chest', 'Length', 'Shoulders', 'Sleeve Length'];
  return `${t(f.title, title)}${t(f.grailed, title.slice(0, 60))}${t(f.ebay, title)}${t(f.brand, brand)}
<div class="tags-input"><tags class="tagify"><span class="tagify__input" contenteditable role="textbox" style="display:inline-block;width:90px;height:20px"></span></tags></div><div id="dd"></div>
${i(f.size)}${chips(f.intended, ['Unisex', 'Men', 'Women', 'Unisex Kids'], 'Men')}${chips(f.condition, ['New', 'Pre-Owned', 'None'], 'Pre-Owned')}${chips(f.used, ['Like New', 'Good', 'Fair'], 'Good')}
${t(f.notes)}${i(f.heading, 'Measurements:')}${f.sizes.map(([a, b], n) => i(a, labels[n] ?? '') + i(b)).join('')}
${t(f.bottom, 'Please check photos before buying\nItem is used\n\nImportant Update')}${i(f.cogs, '5')}${i(f.price, '90')}${i(f.sku, sku).replace('<input', '<input placeholder="SKU"')}
<input type="checkbox" name="${f.draft}" ${draft ? 'checked' : ''}><input type="file" multiple hidden><div id="ph">${'<div class="uploadedImageItem"></div>'.repeat(photos)}</div><button onclick="saved=1;fetch(&quot;/LPSAVED&quot;)">Save &amp; Close</button>
<script>var saved=0;const cs=${JSON.stringify(colors)};
function pick(e){const on=/Active/.test(e.className);document.querySelectorAll('[data-name="'+e.dataset.name+'"]').forEach(x=>x.className='_item_1p');if(!on)e.className='_itemActive_1p'}
const inp=document.querySelector('.tagify__input'),dd=document.getElementById('dd');
inp.oninput=()=>{const q=inp.textContent.toLowerCase();dd.innerHTML=q.length<2?'':cs.filter(c=>c.toLowerCase().startsWith(q)).map(c=>'<div class="tagify__dropdown__item">'+c+'</div>').join('')};
dd.onclick=e=>{const g=document.createElement('tag');g.className='tagify__tag';g.innerHTML='<span class="tagify__tag-text">'+e.target.textContent+'</span>';inp.before(g);inp.textContent='';dd.innerHTML=''};
document.querySelector('[type=file]').onchange=e=>{for(const x of e.target.files)setTimeout(()=>{const d=document.createElement('div');d.className='uploadedImageItem';d.setAttribute('data-image_filename',x.name.replace('.jpg','_LP.jpeg'));document.getElementById('ph').append(d)},100)}</script>`;
};

const doc = (mid) => `<div class="document-container" data-mid="${mid}"><div class="document ext-jpg"><img class="document-thumb" data-n="${mid}" width="60" height="80"><div class="document-name"><span>IMG_${mid}.JPG</span></div></div></div>`;
export const album = (from, n) => `<div class="bubble" data-mid="${from}"><div class="message">${Array.from({ length: n }, (_, i) => doc(from + i)).join('')}</div></div>`;
export const say = (mid, text) => `<div class="bubble" data-mid="${mid}"><div class="message">${text}<span class="time">20:46</span></div></div>`;
// Старая часть ленты подгружается, только когда долистали до верха
export const chatPage = (group, menu = ['Reply', 'Download', 'Delete']) => `<style>.bubbles{height:500px;overflow-y:auto}.document-container{height:90px}.btn-menu{position:fixed;left:300px;top:50px;background:#fff}</style>
<div class="chat-info"><span class="peer-title">${group}</span></div><div class="bubbles"><div id="in">${album(30, 4)}${say(40, 'кожанка G-Star Raw 44, 54.5, 39, 63<br>свитер Sandro 50, 60, 40, 61')}${album(50, 3)}</div></div><div id="m"></div>
<script>window.clicked=[];const box=document.querySelector('.bubbles'),inn=document.getElementById('in');
const paint=()=>document.querySelectorAll('img:not([src])').forEach(i=>{const c=document.createElement('canvas');c.width=60;c.height=80;c.getContext('2d').fillRect(0,0,60,80);c.toBlob(b=>i.src=URL.createObjectURL(b))});paint();
box.scrollTop=1e6;let old=[${JSON.stringify(album(20, 5))},${JSON.stringify(album(5, 3) + say(9, 'куртка Woolrich 58, 68, 54, 70<br>джинсы Denham 40, 78'))}];
box.onscroll=()=>{if(box.scrollTop<5&&old.length)setTimeout(()=>{if(!old.length)return;const h=box.scrollHeight;inn.insertAdjacentHTML('afterbegin',old.shift());paint();box.scrollTop=box.scrollHeight-h},200)};
box.oncontextmenu=e=>{e.preventDefault();const mid=e.target.closest('.document-container').dataset.mid,m=document.getElementById('m');m.innerHTML='<div class="btn-menu">'+${JSON.stringify(menu)}.map(t=>'<div class="btn-menu-item"><span>\ue95b</span><span class="btn-menu-item-text">'+t+'</span></div>').join('')+'</div>';
m.onclick=x=>{const t=x.target.closest('.btn-menu-item').querySelector('.btn-menu-item-text').innerText;clicked.push(t);m.innerHTML='';if(t==='Download'){const a=document.createElement('a');a.download='IMG_'+mid+'.JPG';a.href=URL.createObjectURL(new Blob(['photo '+mid]));a.click()}}};</script>`;

