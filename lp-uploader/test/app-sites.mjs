// Макеты LP, eBay и Grailed для проверки приложения. Настоящие сайты не открываются.
import { launchChrome, openPlainChrome } from '../src/chrome.mjs';

const executablePath = process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium';
const extraArgs = ['--no-sandbox', '--headless=new', '--disable-popup-blocking', '--proxy-server=127.0.0.1:9'];
export const mockPlain = (profile) => (urls) => openPlainChrome(profile, urls, { executablePath, extraArgs: extraArgs.filter((a) => !a.includes('headless')) });
export const settings = { challengeMs: 1200, stepTimeout: 1500, tabTimeout: 3000, fillTimeout: 4000, stableMs: 500, saveTimeout: 2000, searchPause: 150, quiet: 250, formQuiet: 400 };
export const skus = ['A0175', 'A0166', 'A0223'];
const titles = { A0175: "Men's Stone Island Cream Denim 32", A0166: "Men's Prada Gray Chino Pants 31", A0223: "Men's Denham Cropped Selvedge 32" };

export function mockLaunch(profile, hits, mode = {}) {
  return async () => {
    const context = await launchChrome(profile, { executablePath, extraArgs });
    mode.context = context;
    context.request.get = async (url) => ({
      ok: () => true, headers: () => ({ 'content-type': mode.type ?? 'image/png' }),
      body: () => mode.image?.(new URL(url).pathname.slice(1)) ?? Buffer.from('89504e470d0a1a0a00', 'hex'),
    });
    await context.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      const html = (body) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><body>${body}` });
      hits.push(u.hostname + u.pathname);
      const own = mode.page?.(u);
      if (own) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: own });
      const sku = u.searchParams.get('s') ?? skus[u.pathname.match(/\/listings\/view\/(\d)/)?.[1]];
      if (u.pathname === '/listings') return html(`<input class="_myInput_x"><table>${skus.map((s, i) =>
        `<tr><td><img src="https://s3.amazonaws.com/${s}"></td><td><a href="/listings/view/${i}">${titles[s]}</a></td><td>${s}</td></tr>`).join('')}</table>`);
      if (/^\/listings\/view/.test(u.pathname)) return html(`<p>SKU ${sku}</p><img src="https://s3.amazonaws.com/icon" width="20" height="20"><img src="https://s3.amazonaws.com/big" width="300" height="400"><button onclick="d.hidden=false">Crosslist</button>
        <div id="d" hidden style="position:fixed;inset:0;background:#fff"><h1>1 Item Selected</h1>${['ebay', 'grailed'].map((m) =>
        `<button class="market" id="m_${m}" style="width:70px;height:70px;background-image:url(chrome-extension://x/${m}.svg)" onclick="this.classList.toggle('checked')"></button>`).join('')}
        <button onclick="const on=(m)=>document.getElementById('m_'+m).classList.contains('checked');
          if(on('ebay'))window.open('https://www.ebay.com/lstng?s=${sku}');if(on('grailed'))window.open('https://www.grailed.com/drafts/7/edit?s=${sku}')">Crosslist</button></div>`);
      if (/^\/listings\/edit/.test(u.pathname)) return html('<label for="t">Title</label><input id="t" value="SECRET"><input type="file" multiple hidden>' + '<input>'.repeat(6) + '<div class="cap">Intended For</div><div><div><div><div><div><div><input role="combobox" id="kind" onkeydown="if(event.key===`ArrowDown`)m.hidden=false;if(event.key===`Escape`)m.hidden=true"><div id="m" hidden><div role="option" onclick="fetch(`/PICKED`)">Clothes</div></div></div></div></div></div></div></div>' + '<button onclick="fetch(`/LPSAVED`)">Save & Close</button>');
      if (mode.guard && u.hostname.includes('grailed')) return html('<script>window._cf_chl_opt={}</script>Один момент');
      const ebay = u.hostname.includes('ebay');
      if (u.pathname === '/lstng' || u.pathname === '/drafts/7/edit') {
        if (mode.slowForm) await new Promise((r) => setTimeout(r, mode.slowForm));
        return html(`<input name="title" value="${titles[sku]}"><textarea name="description" id="description">${sku}</textarea>
          ${ebay ? '<button id="uploader-thumbnails-ux__image0" aria-label="Edit or view photo 1">p</button>' : '<button title="Remove Photo">x</button>'}
          <button onclick="fetch('/PUBLISHED')">${ebay ? 'List it' : 'PUBLISH'}</button>
          <button onclick="fetch('/SAVED').finally(()=>location='${ebay ? '/sh/lst/drafts' : '/sell/drafts'}?s=${sku}')">${ebay ? 'Save for later' : 'Save edits'}</button>`);
      }
      if (/drafts\/?$/.test(u.pathname)) return html(`<p>${titles[sku]}</p>`);
      return html('');
    });
    return context;
  };
}
