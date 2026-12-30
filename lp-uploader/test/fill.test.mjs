import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { expandFields, listFields } from '../src/fields.mjs';
import { fillForm } from '../src/fill.mjs';

// Макеты повторяют разметку списков из снимка `npm run menus` от 29.12.2026.
let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium', proxy: { server: 'http://127.0.0.1:9' } });
});
after(() => browser.close());

const answer = (values, calls = []) => async ({ fields }) => {
  calls.push(fields);
  return fields.map((f) => ({ ...f, value: values[f.name] ?? '', reason: 'тест' }));
};
// Шрифт описания проверяет font.test.mjs
const byField = (r) => Object.fromEntries(r.rows.filter((x) => x.field !== 'Шрифт описания').map((x) => [x.field, `${x.status}:${x.value}`]));

const ebayPage = `<input name="title" value="Jeans"><div id="req"></div><h3>Additional (optional)</h3><div id="add"></div>
<button onclick="document.title='PUBLISHED'">List it</button><script>
const F={Brand:Array.from({length:60},(_,i)=>'B'+i).concat('Denham'),Style:['Cropped','Vintage','Sport'],Inseam:['30'],Fit:['Slim','Extra-Slim'],'Leg Style':['Tapered'],Type:['Jeans'],Stuck:['One']};
const val={Type:'Jeans'};let pop;
const shut=()=>{pop?.remove();pop=null};
for(const f in F){const b=document.createElement('button');b.name='attributes.'+f;b.textContent=val[f]??'';b.style='display:block;width:200px;height:30px';
 (['Brand','Style','Inseam'].includes(f)?req:add).append(b);
 b.onclick=()=>{if(pop)return shut();pop=document.createElement('div');pop.className='fake-menu-button__menu';b.after(pop);
  const draw=(q)=>{const all=F[f].filter(x=>x.toLowerCase().includes(q.toLowerCase()));const list=all.slice(0,50);
   pop.querySelector('.l').innerHTML='<div class="clipped">All options (total '+all.length+' options)</div><span name="options-attributes'+f+'"><div role="menu">'+list.map(x=>'<div role="menuitemradio"><span>'+x+'<span class="clipped">hidden words</span></span></div>').join('')+'</div></span>';
   pop.querySelectorAll('[role=menuitemradio]').forEach((e,i)=>e.onclick=()=>{b.textContent=f==='Stuck'?'Other':list[i];shut()})};
  pop.innerHTML='<input name="search-box-x"><div class="l"></div>';pop.querySelector('input').oninput=(e)=>draw(e.target.value);draw('')}}
addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`;

test('eBay: заполняет пустые поля, запрещённые и заполненные не трогает', async () => {
  const tab = await browser.newPage();
  await tab.setContent(ebayPage);
  const calls = [];
  const r = await fillForm(tab, 'ebay', { ask: answer({ Brand: 'denham', Style: 'Cropped', 'Leg Style': 'Tapered', Stuck: 'One' }, calls) });
  assert.equal(r.error, '');
  assert.deepEqual(byField(r), {
    Inseam: 'rule:', Brand: 'filled:denham', Style: 'filled:Cropped', Fit: 'empty:', 'Leg Style': 'filled:Tapered', Stuck: 'check:Other' });
  assert.equal(calls.length, 1);
  const offered = Object.fromEntries(calls[0].map((f) => [f.name, f.options]));
  assert.deepEqual(offered.Style, ['Cropped', 'Sport']); // Vintage не предлагаем
  assert.equal(offered.Brand, undefined); // длинный список: через поиск
  assert.equal(await tab.locator('[name="attributes.Inseam"]').innerText(), '');
  assert.equal(await tab.title(), '');
});

const grailedPage = `<input name="title" value="Jeans"><textarea name="description">d</textarea>
<button class="DropdownMenu-module__trigger___J" id="c">Department / Category</button>
<button class="DropdownMenu-module__trigger___J" id="s" disabled>Sub-category (Select category first)</button>
<input id="designer-autocomplete" disabled><span id="x"></span>
<button class="DropdownMenu-module__trigger___J" id="z" disabled>Select Size (Select category first)</button>
<button class="DropdownMenu-module__trigger___J" id="k">Blue</button><button class="DropdownMenu-module__trigger___J" id="u">Used</button>
<button class="DropdownMenu-module__trigger___J" id="y">Select a Style</button><input id="country-of-origin">
<button onclick="document.title='PUBLISHED'">PUBLISH</button><div id="m"></div><script>
const D=document.querySelector('#designer-autocomplete'),shut=()=>m.innerHTML='';
const menu=(items,pick,back)=>{m.innerHTML='<div role="menu" data-radix-menu-content>'+(back?'<div>MENSWEAR<button data-testid="back-button">&lt;</button></div>':'')+items.map(i=>'<div role="menuitem">'+i+'</div>').join('')+'</div>';
 m.querySelectorAll('[role=menuitem]').forEach((e,i)=>e.onclick=()=>pick(items[i]));if(back)m.querySelector('button').onclick=back};
const top1=()=>menu(['Menswear','Womenswear'],d=>menu(d==='Menswear'?['Tops','Bottoms']:['Dresses'],v=>{c.textContent=d+' / '+v;shut();s.disabled=z.disabled=D.disabled=false;s.textContent='Sub-category';z.textContent='Select Size'},top1));
c.onclick=top1;const simple=(b,l)=>b.onclick=()=>menu(l,v=>{b.textContent=v;shut()});
simple(s,['Denim','Shorts']);simple(z,['US 31','US 32 / EU 48']);simple(y,['None','Basics']);
D.oninput=()=>{m.innerHTML='<ul class="Designers-module__suggestionsContainer___Z">'+['Designer not listed','Denham Goods','Denham'].filter(t=>t.includes(D.value)).map(t=>'<li role="menuitem">'+t+'</li>').join('')+'</ul>';
 m.querySelectorAll('li').forEach(e=>e.onclick=()=>{D.value=e.textContent;x.innerHTML='<button aria-label="Clear selected designer"></button>';shut()})};
const O=document.querySelector('#country-of-origin');
O.oninput=()=>{m.innerHTML='<ul class="CountryOfOrigin-module__list___Q">'+['Italy','Türkiye'].filter(t=>O.value&&t.toLowerCase().startsWith(O.value.toLowerCase())).map(t=>'<li>'+t+'</li>').join('')+'</ul>';
 m.querySelectorAll('li').forEach(e=>e.onclick=()=>{O.value=e.textContent;shut()})};
addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`;

test('Grailed: категория, затем зависимые поля', async () => {
  const tab = await browser.newPage();
  await tab.setContent(grailedPage);
  const calls = [];
  const r = await fillForm(tab, 'grailed', { ask: answer({
    'Department / Category': 'Menswear / Bottoms', 'Sub-category': 'Denim', Designer: 'Denham', Size: 'US 32 / EU 48', 'Country of origin': 'Turkey' }, calls) });
  assert.equal(r.error, '');
  assert.deepEqual(byField(r), { 'Country of origin': 'filled:Türkiye', 'Department / Category': 'filled:Menswear / Bottoms', Style: 'empty:',
    'Sub-category': 'filled:Denim', Designer: 'filled:Denham', Size: 'filled:US 32 / EU 48' });
  assert.deepEqual(calls[0][0].options, ['Menswear / Tops', 'Menswear / Bottoms', 'Womenswear / Dresses']);
  assert.equal(calls.length, 2);
  assert.equal(await tab.title(), '');
});

test('Grailed: неизвестного дизайнера не оставляет, без категории дальше не идёт, сбой ИИ не роняет', async () => {
  const tab = await browser.newPage();
  await tab.setContent(grailedPage);
  assert.equal(byField(await fillForm(tab, 'grailed', { ask: answer({}) })).Size, 'empty:');
  const r = byField(await fillForm(tab, 'grailed', { ask: answer({ 'Department / Category': 'Menswear / Tops', Designer: 'Nobody', 'Country of origin': 'Narnia' }) }));
  assert.equal(r.Designer, 'empty:');
  assert.equal(r['Country of origin'], 'empty:');
  assert.equal(await tab.locator('#country-of-origin').inputValue(), '');
  assert.equal(await tab.locator('#designer-autocomplete').inputValue(), '');
  const e = await fillForm(tab, 'grailed', { ask: async () => { throw new Error('лимит'); } });
  assert.equal(e.error, 'лимит');
});

test('eBay: раскрывает Show more только у характеристик', async () => {
  const tab = await browser.newPage();
  const f = (n, v = '') => `<button name="attributes.${n}" style="display:block;width:99px;height:20px">${v}</button>`;
  await tab.setContent(`<button onclick="document.title='WRONG'">Show more</button><button name="categoryId">Jeans</button>${f('Brand', 'X')}
    <h3>Additional (optional)</h3>${f('Fit')}<div id="hid" hidden>${f('Fabric Type')}${f('Closure')}<input name="attributes.Note"></div>
    <button id="b" onclick="hid.hidden=!hid.hidden;b.textContent=hid.hidden?'Show more':'Show less'">Show more</button>
    <h2>CONDITION</h2><button onclick="document.title='WRONG'">Show more</button>`);
  await expandFields(tab, 'ebay');
  await expandFields(tab, 'ebay'); // повтор не сворачивает обратно
  const r = await listFields(tab, 'ebay');
  assert.equal(r.category, 'Jeans');
  assert.deepEqual(r.fields.map((x) => [x.name, x.required, x.filled, x.kind]), [
    ['Brand', true, true, 'список'], ['Fit', false, false, 'список'], ['Fabric Type', false, false, 'список'],
    ['Closure', false, false, 'список'], ['Note', false, false, 'ввод вручную']]);
  assert.equal(await tab.title(), '');
});

test('Grailed: замеры с подписями; в категории без размера цвет не задет', async () => {
  const tab = await browser.newPage();
  const m = (n) => `<div><div><span>${n}</span></div><div><input class="MeasurementInput-module__input___D" value=""><span>CM</span></div></div>`;
  const t = (x) => `<button class="DropdownMenu-module__trigger___J" onclick="document.title+='${x}'">${x}</button>`;
  await tab.setContent(`<input name="title" value="Bag"><textarea name="description"></textarea>${t('Womenswear / Bags')}${t('Totes')}
    <input id="designer-autocomplete" value="Prada">${t('Blue')}${t('Used')}${t('Select a Style')}<div>${m('Waist')}${m('Front Rise')}</div>`);
  const r = await listFields(tab, 'grailed');
  assert.equal(r.category, 'Womenswear / Bags / Totes');
  assert.deepEqual(r.fields.filter((x) => x.kind === 'замер').map((x) => x.name), ['Waist', 'Front Rise']);
  const f = await fillForm(tab, 'grailed', { ask: answer({ Style: 'Basics' }) });
  assert.deepEqual(byField(f), { Style: 'empty:', 'Замер: Waist': 'empty:', 'Замер: Front Rise': 'empty:' }); // список макета не раскрывается
  assert.equal(await tab.title(), 'Select a Style');
});

// Настоящую разметку кнопок Yes / No мы не видели, поэтому проверяем три вероятных вида.
const pair = {
  кнопки: (n) => `<div class="row"><div><button class="fake-link">${n}</button><span>~ 2.6K searches</span></div><div>${['Yes', 'No'].map((v) =>
    `<button aria-pressed="false" onclick="this.setAttribute('aria-pressed',true)">${v}</button>`).join('')}</div></div>`,
  радио: (n) => `<div class="row"><p>${n}</p><p>Trending</p><div>${['Yes', 'No'].map((v) => `<label><input type="radio" name="${n}" value="${v}">${v}</label>`).join('')}</div></div>`,
  классы: (n) => `<div class="row"><p>${n}</p>${['Yes', 'No'].map((v) => `<button class="chip" onclick="this.className='chip chip--selected'">${v}</button>`).join('')}</div>`,
};
for (const [kind, html] of Object.entries(pair))
  test(`eBay Yes / No: ${kind}`, async () => {
    const tab = await browser.newPage();
    await tab.setContent(`<input name="title" value="J">${['Yes', 'No'].map((v) => `<button onclick="document.title='WRONG'">${v}</button>`).join('')}
      <button name="attributes.Type">Jeans</button>${html('Vintage')}${html('Handmade')}${html('Personalize')}
      <h2>CONDITION</h2><div><p>Allow offers</p><button onclick="document.title='WRONG'">Yes</button><button onclick="document.title='WRONG'">No</button></div>`);
    const calls = [];
    const r = await fillForm(tab, 'ebay', { ask: answer({ Handmade: 'No' }, calls) });
    assert.deepEqual(byField(r), { Personalize: 'filled:No', Vintage: 'rule:', Handmade: 'filled:No' });
    assert.deepEqual(calls[0].map((x) => x.name), ['Handmade']);
    assert.equal(await tab.title(), '');
    const again = (await listFields(tab, 'ebay')).fields.filter((x) => x.kind === 'Yes / No').map((x) => [x.name, x.filled]);
    assert.deepEqual(again, [['Vintage', false], ['Handmade', true], ['Personalize', true]]);
  });

test('eBay Yes / No: непонятное состояние — «проверьте», а не «заполнено»', async () => {
  const tab = await browser.newPage();
  await tab.setContent('<input name="title" value="J"><button name="attributes.Type">Jeans</button><div><p>Handmade</p><button>Yes</button><button>No</button></div>');
  const r = await fillForm(tab, 'ebay', { ask: answer({ Handmade: 'No' }) });
  assert.deepEqual(byField(r), { Handmade: 'check:' });
  assert.match(r.debug, /Yes/);
});

test('eBay: несколько значений и страна под другим именем', async () => {
  const tab = await browser.newPage();
  await tab.setContent(`<input name="title" value="J"><button name="attributes.Features" style="width:99px;height:20px"></button><button name="attributes.Country of Origin" style="width:99px;height:20px"></button><script>
  const all={Features:['Pockets','Stretch','Lined'],'Country of Origin':Array.from({length:60},(_,i)=>'C'+i).concat('Türkiye')},sel=new Set();let pop;
  const shut=()=>{pop?.remove();pop=null};
  document.querySelectorAll('[name^="attributes."]').forEach(b=>b.onclick=()=>{if(pop)return shut();const n=b.name.slice(11),multi=n==='Features';pop=document.createElement('div');pop.className='fake-menu-button__menu';b.after(pop);
   pop.innerHTML='<input name="search-box-x"><div class="l"></div>';
   const draw=()=>{const l=all[n].filter(x=>x.toLowerCase().includes(pop.querySelector('input').value.toLowerCase()));
    pop.querySelector('.l').innerHTML='<p>All options (total '+l.length+' options)</p><span name="options-x">'+l.slice(0,50).map(x=>'<div role="menuitem'+(multi?'checkbox':'radio')+'" aria-checked="'+sel.has(x)+'">'+x+'</div>').join('')+'</span>';
    pop.querySelectorAll('[role^=menuitem]').forEach(e=>e.onclick=()=>{const v=e.textContent;if(multi){sel.has(v)?sel.delete(v):sel.add(v);b.textContent=sel.size+' selected';draw()}else{b.textContent=v;shut()}})};
   pop.querySelector('input').oninput=draw;draw()});
  addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`);
  const r = await fillForm(tab, 'ebay', { ask: answer({ Features: 'Pockets | Lined', 'Country of Origin': 'Turkey' }) });
  assert.deepEqual(byField(r), { Features: 'filled:Pockets | Lined', 'Country of Origin': 'filled:Türkiye' });
});

// Длинный список: 50 вариантов сразу, остальные при прокрутке; поиск кладёт найденное в раздел с другим именем.
for (const [size, how] of [[120, 'прокрутка'], [900, 'поиск']])
  test(`eBay: вариант из конца длинного списка, ${how}`, async () => {
    const tab = await browser.newPage();
    await tab.setContent(`<input name="title" value="Vintage J"><button name="attributes.Theme" style="width:99px;height:20px"></button><script>
    const all=Array.from({length:${size}},(_,i)=>'T'+i).concat('Vintage','Classic');let pop;const b=document.querySelector('button');
    const shut=()=>{pop?.remove();pop=null};
    b.onclick=()=>{if(pop)return shut();let n=50;pop=document.createElement('div');pop.className='fake-menu-button__menu';b.after(pop);
     pop.innerHTML='<input name="search-box-x"><div class="s" style="height:100px;overflow:auto"></div>';const s=pop.querySelector('.s'),q=pop.querySelector('input');
     const draw=()=>{const l=q.value?all.filter(x=>x===q.value):all;
      s.innerHTML='<p>All options (total '+l.length+' options)</p><span name="'+(q.value?'results':'options-x')+'">'+l.slice(0,n).map(x=>'<div role="menuitemradio">'+x+'</div>').join('')+'</span>';
      s.querySelectorAll('[role]').forEach(e=>e.onclick=()=>{b.textContent=e.textContent;shut()})};
     s.onscroll=()=>{if(!q.value&&n<all.length&&s.scrollTop+s.clientHeight>=s.scrollHeight-5){n+=50;draw()}};q.onkeyup=draw;draw()};
    addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`);
    const calls = [];
    const r = await fillForm(tab, 'ebay', { ask: answer({ Theme: 'Classic' }, calls) });
    assert.deepEqual(byField(r), { Theme: 'filled:Classic' });
    assert.equal(calls[0][0].options?.length, how === 'прокрутка' ? 122 : undefined);
  });

// Так вели себя Features на настоящем eBay: до прокрутки варианты есть, после — пусто.
for (const [how, broken] of [['стирает варианты', "pop.querySelector('.s').innerHTML=''"], ['закрывает меню', 'shut()']])
  test(`eBay Features: прокрутка ${how}, но поле заполняется`, async () => {
    const tab = await browser.newPage();
    await tab.setContent(`<input name="title" value="J"><button name="attributes.Features" style="width:99px;height:20px"></button><script>
    const all=['Comfort','Logo'].concat(Array.from({length:70},(_,i)=>'F'+i),'Pockets');const sel=new Set();let pop;const b=document.querySelector('button');
    const shut=()=>{pop?.remove();pop=null};
    b.onclick=()=>{if(pop)return shut();pop=document.createElement('div');pop.className='fake-menu-button__menu';b.after(pop);
     pop.innerHTML='<input name="search-box-x"><div class="s" style="height:100px;overflow:auto"></div>';const s=pop.querySelector('.s'),q=pop.querySelector('input');
     const draw=()=>{const l=all.filter(x=>x.toLowerCase().includes(q.value.toLowerCase()));
      s.innerHTML='<span name="selectedOptions-x">'+[...sel].map(x=>'<div role="menuitemcheckbox" aria-checked="true">'+x+'</div>').join('')+'</span><p>All options (total '+l.length+' options)</p><span name="options-x">'+l.slice(0,50).map(x=>'<div role="menuitemcheckbox" aria-checked="'+sel.has(x)+'">'+x+'</div>').join('')+'</span>';
      s.querySelectorAll('[role]').forEach(e=>e.onclick=()=>{const v=e.textContent;sel.has(v)?sel.delete(v):sel.add(v);b.textContent=sel.size+' selected';draw()})};
     s.onscroll=()=>{if(s.scrollTop+s.clientHeight>=s.scrollHeight-5&&s.scrollHeight>500){${broken}}};q.oninput=draw;draw()};
    addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`);
    const calls = [];
    const ask = async (form) => { calls.push(form.fields); return form.fields.map((f) => ({ ...f, value: 'Comfort | Logo | Pockets', reason: '' })); };
    const r = await fillForm(tab, 'ebay', { ask });
    assert.deepEqual(byField(r), { Features: 'filled:Comfort | Logo | Pockets' });
    assert.equal(calls[0][0].options, undefined);
    assert.equal(calls[0][0].examples.length, 50);
  });

// Список стран на настоящем eBay закрывался сам, пока скрипт его читал.
for (const [how, code] of [['закрывается сам при первых открытиях', 'if(++opened<3)setTimeout(shut,250)'], ['закрывается при прокрутке', "pop.querySelector('.s').onscroll=shut"], ['работает спокойно', '']])
  test(`eBay Country of Origin: список ${how}`, async () => {
    const tab = await browser.newPage();
    await tab.setContent(`<input name="title" value="J"><button name="attributes.Country of Origin" style="width:99px;height:20px"></button><script>
    let pop,opened=0;const b=document.querySelector('button'),all=Array.from({length:200},(_,i)=>'C'+i).concat('Romania');const shut=()=>{pop?.remove();pop=null};
    b.onclick=()=>{if(pop)return shut();pop=document.createElement('div');pop.className='fake-menu-button__menu';b.after(pop);
     pop.innerHTML='<input name="search-box-x"><div class="s" style="height:90px;overflow:auto"></div>';const q=pop.querySelector('input');
     const draw=()=>{pop.querySelector('.s').innerHTML='<span name="options-x">'+all.filter(x=>x.toLowerCase().includes(q.value.toLowerCase())).slice(0,50).map(x=>'<div role="menuitemradio">'+x+'</div>').join('')+'</span>';
      pop.querySelectorAll('[role]').forEach(e=>e.onclick=()=>{b.textContent=e.textContent;shut()})};q.oninput=draw;draw();${code}};
    addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`);
    assert.deepEqual(byField(await fillForm(tab, 'ebay', { ask: answer({ 'Country of Origin': 'Romania' }) })), { 'Country of Origin': 'filled:Romania' });
  });
test('eBay Country of Origin: страны нет — пусто и подробный журнал', async () => {
  const tab = await browser.newPage();
  await tab.setContent(`<input name="title" value="J"><button name="attributes.Country of Origin" style="width:99px;height:20px" onclick="m.hidden=!m.hidden"></button>
    <div id="m" class="fake-menu-button__menu" hidden><input name="search-box-x"><span name="options-x"><div role="menuitemradio">Italy</div></span></div><script>addEventListener('keydown',e=>{if(e.key==='Escape')m.hidden=true})</script>`);
  const r = await fillForm(tab, 'ebay', { ask: answer({ 'Country of Origin': 'Romania' }) });
  assert.deepEqual(byField(r), { 'Country of Origin': 'empty:' });
  assert.ok(r.debug.trace.length > 4);
  assert.match(r.debug.html, /Italy/);
});

// Обувь: LP вписал EU 36 в US Shoe Size, остальные размеры и материалы пустые
const shoePage = `<input name="title" value="Women's ASH Limited Gray Metallic Triple Strap Sneakers Size EU 36"><div id="a"></div><script>
const n=(a,b)=>Array.from({length:(b-a)*2+1},(_,i)=>String(a+i/2));
const F={'US Shoe Size':n(4,13),'UK Shoe Size':n(2,11),'EU Shoe Size':n(34,44),Department:['Women'],'Insole Material':['Leather','Textile'],'Outsole Material':['Rubber'],'Lining Material':['Leather'],'Upper Material':['Leather'],'Fabric Type':['Canvas']};
const val={'US Shoe Size':'EU 36',Department:'Women'};let pop;const shut=()=>{pop?.remove();pop=null};
for(const f in F){const b=document.createElement('button');b.name='attributes.'+f;b.textContent=val[f]??'';b.style='display:block;width:200px;height:20px';a.append(b);
 b.onclick=()=>{if(pop)return shut();pop=document.createElement('div');pop.className='fake-menu-button__menu';b.after(pop);
  pop.innerHTML='<span name="options-x">'+F[f].map(x=>'<div role="menuitemradio">'+x+'</div>').join('')+'</span>';
  pop.querySelectorAll('[role]').forEach(e=>e.onclick=()=>{b.textContent=e.textContent;shut()})}}
addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`;

test('eBay обувь: размеры во всех системах, материалы по фото', async () => {
  const tab = await browser.newPage();
  await tab.setContent(shoePage);
  const calls = [];
  const r = await fillForm(tab, 'ebay', { ask: answer({ 'US Shoe Size': '5.5', 'UK Shoe Size': '11', 'Insole Material': 'Leather',
    'Outsole Material': 'Rubber', 'Lining Material': 'Leather', 'Upper Material': 'Leather' }, calls) });
  assert.equal(r.error, '');
  assert.deepEqual(byField(r), { 'EU Shoe Size': 'filled:36', 'US Shoe Size': 'filled:5.5', 'UK Shoe Size': 'filled:3', // 11 — явная ошибка ИИ
    'Insole Material': 'filled:Leather', 'Outsole Material': 'filled:Rubber', 'Lining Material': 'filled:Leather',
    'Upper Material': 'filled:Leather', 'Fabric Type': 'rule:' });
  assert.ok(!calls[0].some((f) => f.name === 'EU Shoe Size'));
});

test('список не закрывается по Escape: щелчок мимо закрывает', async () => {
  const tab = await browser.newPage();
  await tab.setContent(grailedPage.replace("addEventListener('keydown',e=>e.key==='Escape'&&shut())", "addEventListener('mousedown',e=>e.target.name==='title'&&shut())"));
  const r = await fillForm(tab, 'grailed', { ask: answer({ Style: 'Basics' }) });
  assert.equal(r.error, '');
  assert.equal(byField(r).Style, 'filled:Basics');
});

// Сетка размеров повторяет разметку из снимка меню; one — одно значение, many — новое добавляется к старому
for (const [how, many] of [['новый размер заменяет старый', false], ['старый размер остаётся рядом', true]])
  test(`eBay обувь: сетка кнопок, ${how}`, async () => {
    const tab = await browser.newPage();
    await tab.setContent(`<input name="title" value="Women's ASH Sneakers Size EU 36"><div id="a"></div><script>
    const n=(a,b)=>Array.from({length:(b-a)*2+1},(_,i)=>String(a+i/2)),F={'US Shoe Size':n(4,13),'UK Shoe Size':n(2,11),'EU Shoe Size':n(34,44)},val={'US Shoe Size':['EU 36']};let pop;const shut=()=>{pop?.remove();pop=null};
    for(const f in F){val[f]??=[];const b=document.createElement('button');b.name='attributes.'+f;b.style='display:block;width:200px;height:20px';a.append(b);
     const show=()=>b.textContent=val[f][0]?val[f][0]+(val[f].length>1?' (+'+(val[f].length-1)+')':''):'';show();
     b.onclick=()=>{if(pop)return shut();pop=document.createElement('div');pop.className='fake-menu-button__menu';b.after(pop);
      pop.innerHTML='<input name="search-box-x">'+(val[f].length?'<button class="se-filter-menu-button__clear">Clear</button><div class="selected-value">'+val[f]+'</div>':'')+
       ['Wide','Regular'].map(s=>'<details '+(s==='Wide'?'open':'')+'><summary><h4>'+s+'</h4></summary><ul>'+F[f].map(x=>'<li><button type="button" class="toggle-button" data-s="'+s+'" aria-label="'+x+'"><span>'+x+'</span></button></li>').join('')+'</ul></details>').join('');
      pop.querySelector('.se-filter-menu-button__clear')?.addEventListener('click',()=>{val[f]=[];show()});
      pop.querySelectorAll('.toggle-button').forEach(e=>e.onclick=()=>{if(e.dataset.s==='Wide')document.title='WIDE';val[f]=${many}?[...val[f],e.ariaLabel]:[e.ariaLabel];show()})}}
    addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`);
    const calls = [];
    const r = await fillForm(tab, 'ebay', { ask: answer({ 'US Shoe Size': '6', 'UK Shoe Size': '3' }, calls) });
    assert.equal(r.error, '');
    assert.deepEqual(byField(r), { 'EU Shoe Size': 'filled:36', 'US Shoe Size': 'filled:6', 'UK Shoe Size': 'filled:3' });
    assert.deepEqual(await tab.locator('[name^="attributes."]').allInnerTexts(), ['6', '3', '36']);
    assert.equal(calls[0][0].options.length, 19);
    assert.equal(await tab.title(), '');
  });

test('eBay рубашка: размер ворота в Size заменяется буквенным, Neck Size не трогает', async () => {
  const tab = await browser.newPage();
  await tab.setContent(`<input name="title" value="Men's Stefano Ricci Dress Shirt Neck Size 16 in"><button name="attributes.Size" id="b" style="width:99px;height:20px">16 in</button><button name="attributes.Neck Size" style="width:99px;height:20px"></button><script>
  let pop,val='16 in';const shut=()=>{pop?.remove();pop=null};
  b.onclick=()=>{if(pop)return shut();pop=document.createElement('div');pop.className='fake-menu-button__menu';b.after(pop);
   pop.innerHTML=['Big & Tall','Regular'].map(s=>'<details open><summary><h4>'+s+'</h4></summary>'+['S','M','L','XL','32'].map(x=>'<button type="button" class="toggle-button" data-s="'+s+'" aria-label="'+x+'">'+x+'</button>').join('')+'</details>').join('');
   pop.querySelectorAll('.toggle-button').forEach(e=>e.onclick=()=>{b.textContent=e.dataset.s+' - '+e.ariaLabel})};
  addEventListener('keydown',e=>e.key==='Escape'&&shut());</script>`);
  const calls = [];
  const r = await fillForm(tab, 'ebay', { ask: answer({ Size: '' }, calls) });
  assert.equal(r.error, '');
  assert.deepEqual(byField(r), { 'Neck Size': 'rule:', Size: 'filled:L' });
  assert.equal(await tab.locator('#b').innerText(), 'Regular - L');
  assert.match(calls[0][0].hint, /16 in/);
});
