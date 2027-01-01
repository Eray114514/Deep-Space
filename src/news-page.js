// The page of what is new, and the picture in the corner of the title menu that leads there (src/news.js).
import { NEWS, NewsRead } from './news.js';
import { MenuPage, el } from './menu-page.js';
import { formatPrompt } from './key-glyphs.js';
import { isChinese, lang, onLanguageChange, t } from './i18n/index.js';
import { playedBefore } from './game-prefs.js';

const say = (pair) => pair[isChinese() ? 0 : 1];
const day = (date) => new Intl.DateTimeFormat(lang(), { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(date));

export class NewsPage extends MenuPage {
  constructor(row, read = new NewsRead({ before: playedBefore })) {
    super({ id: 'news', title: 'news.title', label: 'UPDATES' });
    this.row = row; this.read = read; row?.addEventListener('click', () => this.open()); onLanguageChange(() => this.tell()); this.tell();
  }
  /** The newest thing there is, and how much has not been read of. */
  tell() {
    if (!this.row) return; const n = this.read.fresh, [{ items: [{ pic, title }] }] = NEWS, img = this.row.querySelector('img'), src = `/assets/news/${pic}.webp`;
    if (img.getAttribute('src') !== src) img.src = src; this.row.querySelector('b').textContent = say(title);
    this.row.querySelector('small').textContent = n ? `${t('news.title')} · ${t('news.fresh', { n })}` : t('news.title');
  }
  fill() {
    this.was ??= new Set(NEWS.filter(({ version }) => this.read.isNew(version)).map(({ version }) => version));
    this.side.replaceChildren(el('span', '', this.was.size ? t('news.since') : ''));
    this.body.replaceChildren(...NEWS.map(({ version, date, items, also = [] }) => {
      const part = el('section', 'news-part' + (this.was.has(version) ? ' is-new' : '')), when = el('header'), list = el('div'); when.append(el('strong', '', day(date)), el('small', '', version)); if (this.was.has(version)) when.append(el('b', '', t('news.new')));
      for (const { pic, title, text, how } of items) {
        const one = el('article'), words = el('div'), img = el('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.width = 720; img.height = 405; img.src = `/assets/news/${pic}.webp`;
        words.append(el('h3', '', say(title)), el('p', '', say(text))); if (how) { const line = el('p', 'news-how'); line.innerHTML = formatPrompt(say(how)); words.append(line); } one.append(img, words); list.append(one);
      }
      if (also.length) { const rest = el('ul'); rest.append(...also.map((pair) => { const li = el('li'); li.innerHTML = formatPrompt(say(pair)); return li; })); list.append(rest); }
      part.append(when, list); return part;
    }));
    this.read.all(); this.tell();
  }
  key(e) {
    const step = { ArrowDown: 120, ArrowUp: -120, PageDown: this.body.clientHeight * .85, PageUp: -this.body.clientHeight * .85, Home: -1e6, End: 1e6 }[e.key]; if (!step) return false;
    this.body.scrollBy({ top: step, behavior: e.repeat ? 'auto' : 'smooth' }); return true;
  }
  closed() { this.was = null; }
}
