// Recipes: finding one in a page's schema.org data, and scaling it.
// Pure functions; src/content/recipes.js does the page work.

// The recipe-card plugins food blogs use, from Recipe Filter's own list
// (github.com/sean-public/RecipeFilter) plus the ones it lacks. Order matters:
// the first match is the card.
export const CARD_SELECTORS = [
  '.wprm-recipe-container', // WP Recipe Maker
  '.tasty-recipes', // Tasty Recipes
  '.mv-create-card', // Mediavine Create
  '.mv-recipe-card',
  '.recipe-callout',
  '.easyrecipe',
  '.innerrecipe',
  '.recipe-summary.wide', // thepioneerwoman.com
  '.zip-recipe-plugin', // Zip Recipes
  '#zlrecipe-container',
  '.cooked-recipe-info', // Cooked
  '.recipe-content',
  '.simple-recipe-pro',
  'div.recipediv',
  '[itemtype="http://schema.org/Recipe"]',
  '[itemtype="https://schema.org/Recipe"]',
];

// Where the card plugins keep the cook's notes, inside the card.
export const NOTE_SELECTORS = [
  '.wprm-recipe-notes-container',
  '.wprm-recipe-notes',
  '.tasty-recipes-notes',
  '.mv-create-notes',
  '.zlrecipe-notes',
  '#zlrecipe-notes',
  '.cooked-recipe-notes',
  '.recipe-notes',
  '[class*="recipe-notes"]',
  '[class*="recipe-tips"]',
];

// Headings in the post that open the advice a recipe card leaves out: tips,
// notes, swaps, storage, make-ahead, questions. Short headings only, so a
// sentence that happens to say "notes" doesn't count.
const TIP_WORDS = /\b(tips?|notes?|secrets?|tricks?|hints?|advice|substitut\w*|swaps?|variations?|make[- ]ahead|ahead of time|storage|store|storing|freez\w*|reheat\w*|leftovers?|faqs?|frequently asked|questions|troubleshoot\w*|what (?:to|you'?ll) need to know|before you (?:start|begin))\b/i;
const NOT_TIPS = /\b(comments?|reviews?|related|more recipes|you may also|newsletter|subscribe|shop|about me|privacy|footnotes?)\b/i;

export function isTipHeading(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > 2 && t.length <= 80 && TIP_WORDS.test(t) && !NOT_TIPS.test(t);
}

const isType = (node, type) => {
  const t = node?.['@type'];
  const list = Array.isArray(t) ? t : [t];
  return list.some((x) => typeof x === 'string' && (x === type || x.endsWith(`/${type}`)));
};

// Every object in a set of parsed JSON-LD blocks, @graph and arrays opened.
export function flattenJsonLd(blocks) {
  const out = [];
  const walk = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 6) return;
    if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1));
    out.push(node);
    if (node['@graph']) walk(node['@graph'], depth + 1);
    // Some sites nest the recipe under a WebPage's mainEntity.
    if (node.mainEntity && typeof node.mainEntity === 'object') walk(node.mainEntity, depth + 1);
  };
  walk(blocks);
  return out;
}

export function findOfType(blocks, type) {
  const seen = new Set();
  return flattenJsonLd(blocks).filter((n) => {
    if (!isType(n, type)) return false;
    const key = n['@id'] ?? n.name ?? JSON.stringify(n).slice(0, 200);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Strips the tags and entities that some plugins leave in their JSON-LD.
export function plain(value) {
  if (value == null) return '';
  return String(value)
    .replace(/<\/?(?:b|i|em|strong|a|span|sup|sub|u|small|mark)\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&#8217;/g, '’')
    .replace(/&#8211;/g, '–')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

// ISO 8601 durations as schema.org uses them: PT1H30M, P0DT0H20M, PT90M.
export function parseDuration(value) {
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(String(value ?? '').trim());
  if (!m || m[0] === 'P' || m[0] === 'PT') return null;
  const [, d = 0, h = 0, min = 0, s = 0] = m.map((x) => Number(x) || 0);
  const total = Math.round(d * 1440 + h * 60 + min + s / 60);
  return total > 0 ? total : null;
}

export function formatMinutes(min) {
  if (!min) return '';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} hr${m ? ` ${m} min` : ''}` : `${m} min`;
}

// "4 servings", ["4", "4 servings"], 4 → 4.
export function parseServings(value) {
  for (const v of Array.isArray(value) ? value : [value]) {
    const m = /(\d+(?:\.\d+)?)/.exec(String(v ?? ''));
    if (m) return Number(m[1]);
  }
  return null;
}

function steps(instructions, tips = []) {
  const out = [];
  const walk = (node, section) => {
    if (!node) return;
    if (typeof node === 'string') {
      // One string can hold every step, split by line or by number.
      for (const p of node.replace(/<\/(p|li)>|<br\s*\/?>/gi, '\n').split(/\n+/).map(plain).filter(Boolean)) out.push({ section, text: p });
      return;
    }
    if (Array.isArray(node)) return node.forEach((n) => walk(n, section));
    if (isType(node, 'HowToSection')) return walk(node.itemListElement, plain(node.name) || section);
    // schema.org's HowToTip: advice between the steps, not a step.
    if (isType(node, 'HowToTip')) return void (node.text || node.name ? tips.push(plain(node.text ?? node.name)) : null);
    if (node.text || node.name) out.push({ section, text: plain(node.text ?? node.name) });
    else if (node.itemListElement) walk(node.itemListElement, section);
  };
  walk(instructions, '');
  return out;
}

function image(value) {
  const first = Array.isArray(value) ? value[0] : value;
  if (!first) return '';
  return typeof first === 'string' ? first : first.url ?? first.contentUrl ?? '';
}

export function normalizeRecipe(r) {
  const tips = [];
  const author = Array.isArray(r.author) ? r.author[0] : r.author;
  return {
    name: plain(r.name) || 'Recipe',
    description: plain(r.description).slice(0, 400),
    image: image(r.image),
    author: plain(typeof author === 'string' ? author : author?.name),
    servings: parseServings(r.recipeYield),
    yieldText: plain(Array.isArray(r.recipeYield) ? r.recipeYield.at(-1) : r.recipeYield),
    prep: parseDuration(r.prepTime),
    cook: parseDuration(r.cookTime),
    total: parseDuration(r.totalTime) ?? ((parseDuration(r.prepTime) ?? 0) + (parseDuration(r.cookTime) ?? 0) || null),
    ingredients: (Array.isArray(r.recipeIngredient ?? r.ingredients) ? r.recipeIngredient ?? r.ingredients : [r.recipeIngredient ?? r.ingredients]).map(plain).filter(Boolean),
    steps: steps(r.recipeInstructions, tips),
    tips,
    rating: r.aggregateRating ? { value: Number(r.aggregateRating.ratingValue) || null, count: Number(r.aggregateRating.ratingCount ?? r.aggregateRating.reviewCount) || null } : null,
    calories: plain(r.nutrition?.calories),
  };
}

// The page's one recipe, or null when there are none or several (an index
// page or a roundup, where moving one to the top would mislead).
export function pickRecipe(blocks) {
  const found = findOfType(blocks, 'Recipe').map(normalizeRecipe).filter((r) => r.ingredients.length || r.steps.length);
  return found.length === 1 ? found[0] : null;
}

// --- Scaling ---------------------------------------------------------------

const VULGAR = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅕': 0.2, '⅙': 1 / 6 };
const NUM = String.raw`(?:\d+\s+\d+\s*/\s*\d+|\d+\s*[¼½¾⅓⅔⅛⅜⅝⅞⅕⅙]|\d+\s*/\s*\d+|\d+(?:[.,]\d+)?|[¼½¾⅓⅔⅛⅜⅝⅞⅕⅙])`;
const LEAD = new RegExp(String.raw`^(\s*[-•*]?\s*)(${NUM})(?:(\s*(?:-|–|to)\s*)(${NUM}))?`);

export function parseQuantity(s) {
  s = s.trim();
  let m;
  if ((m = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s))) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  if ((m = /^(\d+)\s*([¼½¾⅓⅔⅛⅜⅝⅞⅕⅙])$/.exec(s))) return Number(m[1]) + VULGAR[m[2]];
  if ((m = /^(\d+)\s*\/\s*(\d+)$/.exec(s))) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : null;
  if (VULGAR[s] != null) return VULGAR[s];
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// Kitchen fractions: eighths and thirds, the way a recipe would print them.
export function formatQuantity(n) {
  if (!Number.isFinite(n) || n <= 0) return String(n);
  const whole = Math.floor(n + 1e-9);
  const frac = n - whole;
  const options = [[0, ''], [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'], [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞'], [1, '']];
  let best = options[0];
  for (const o of options) if (Math.abs(frac - o[0]) < Math.abs(frac - best[0])) best = o;
  if (Math.abs(frac - best[0]) > 0.04 && n < 10) return String(Math.round(n * 100) / 100);
  const w = best[0] === 1 ? whole + 1 : whole;
  if (n >= 10 && !best[1]) return String(Math.round(n));
  return w && best[1] ? `${w}${best[1]}` : best[1] || String(w);
}

// Scales the quantity an ingredient line starts with; a line without one
// ("salt to taste") comes back as it was.
export function scaleIngredient(text, factor) {
  if (!factor || factor === 1) return text;
  const m = LEAD.exec(text);
  if (!m) return text;
  const a = parseQuantity(m[2]);
  if (a == null) return text;
  const b = m[4] ? parseQuantity(m[4]) : null;
  const scaled = `${m[1]}${formatQuantity(a * factor)}${m[4] && b != null ? `${m[3]}${formatQuantity(b * factor)}` : ''}`;
  return scaled + text.slice(m[0].length);
}
