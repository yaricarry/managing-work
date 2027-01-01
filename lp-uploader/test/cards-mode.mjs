// Макет для третьей команды: чат с двумя вещами и их карточки в LP. titles — как в app-sites.
import { album, cardPage, chatPage } from './pages.mjs';

export const cardItems = ['A0175', 'A0166'];
const titles = ["Men's Stone Island Cream Denim 32", "Men's Prada Gray Chino Pants 31", "Men's Denham Cropped Selvedge 32"];
export const cardMode = { draft: [true, true, true] };
export const sitePage = (u) => {
  if (u.hostname === 'web.telegram.org') return chatPage(cardMode.group ?? 'Фотки на вещи').replace(
    'кожанка G-Star Raw 44, 54.5, 39, 63<br>свитер Sandro 50, 60, 40, 61', 'джинсы Stone Island 40, 78, 20<br>брюки Prada 41, 80, 19')
    // Каждому фото свой цвет, а скачивается настоящая картинка
    .replace("fillRect(0,0,60,80)", "fillRect(0,0,60,80);const g=c.getContext('2d'),n=+i.dataset.n;g.fillStyle='hsl('+(n<30?40:210)+' 18% '+(30+n%10*6)+'%)';g.fillRect(4,4,52,72)")
    .replace("new Blob(['photo '+mid])", 'pic')
    .replace('<script>', "<script>let pic;{const c=document.createElement('canvas');c.width=300;c.height=400;c.getContext('2d').fillRect(0,0,300,400);c.toBlob(b=>pic=b)}");
  const n = u.pathname.match(/^\/listings\/edit\/(\d)/)?.[1];
  return n ? cardPage({ title: titles[n], sku: ['A0175', 'A0166', 'A0223'][n], draft: cardMode.draft[n] }) : '';
};
// ИИ-заглушка: 9 фото, вещи начинаются с 1-го и 6-го
export const fakeLook = async (prompt, dir, { schema }) => {
  cardMode.calls = [...(cardMode.calls ?? []), prompt];
  if (schema.properties.items) return { items: [[1, 1, 'A0175'], [6, 2, 'A0166']].map(([first, line, sku]) =>
    ({ first, line, sku: prompt.includes(`${sku}:`) ? sku : '', sure: !cardMode.unsure?.includes(sku), seen: 'брюки', labels: [], defects: [], spare: [] })) };
  const jeans = prompt.includes('Stone Island');
  return { sameItem: true, brand: jeans ? 'Stone Island' : 'Prada', size: jeans ? '32' : '31', colors: [jeans ? 'White' : 'Gray'], condition: 'Good', defects: [], missing: '', box: false, grailed: '', ebay: '' };
};
