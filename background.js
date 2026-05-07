'use strict';

// ============================================================
// CONSTANTS
// ============================================================

const ALARM_NAME = 'macbook-check';
const DEFAULT_INTERVAL_MINUTES = 720; // 12 hours

const BGN_TO_EUR = 1 / 1.95583; // fixed currency board peg

const HARD_MAX_EUR    = 1800;
const SUGGEST_MAX_EUR = 2200;
const TARGET_EUR      = 1600;

// Hard sanity range — a used M1 Max 64GB will never cost outside this
const PRICE_MIN_EUR = 500;
const PRICE_MAX_EUR = 4500;

const US_EBAY_DEADLINE = new Date('2026-07-22T23:59:59Z');

const MONITORED_LISTINGS = [
  {
    url: 'https://flip.bg/magazin/apple/laptopi-apple-macbook-pro-14-2021-m1-max-10-cores-64-gb-24-core-gpu-2tb-silver/75270202/',
    name: 'MacBook Pro 14" M1 Max / 64GB / 2TB / 24C GPU — Silver',
    priority: 'TOP',
    note: 'Top priority: 14" 2TB model'
  },
  {
    url: 'https://flip.bg/magazin/apple/laptopi-apple-macbook-pro-16-2021-m1-max-10-cores-64-gb-32-core-gpu-512gb-space-gray/75270245/',
    name: 'MacBook Pro 16" M1 Max / 64GB / 512GB / 32C GPU — Space Gray',
    priority: 'HIGH',
    note: '16" model'
  },
  {
    url: 'https://flip.bg/magazin/apple/laptopi-apple-macbook-pro-14-2021-m1-max-10-cores-64-gb-32-core-gpu-512gb-silver/75270212/',
    name: 'MacBook Pro 14" M1 Max / 64GB / 512GB / 32C GPU — Silver',
    priority: 'HIGH',
    note: '14" 512GB variant'
  }
];

const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'bg,en;q=0.9'
};

// ============================================================
// HELPERS
// ============================================================

function decodeHtmlEntities(str) {
  return (str || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, function(_, c) { return String.fromCharCode(parseInt(c)); });
}

function stripTags(s) {
  return (s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

// Handles US "1,299.00", European "1.299,00", plain "1299"
function parsePrice(str) {
  if (!str) return null;
  str = String(str).trim().replace(/\s/g, '');
  // European: "1.299,00" — dots are thousands separators
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(str)) {
    return parseFloat(str.replace(/\./g, '').replace(',', '.'));
  }
  // US: "1,299.00"
  return parseFloat(str.replace(/,/g, ''));
}

function convertToEUR(amount, currency, rates) {
  if (amount == null || isNaN(amount)) return null;
  if (currency === 'EUR') return amount;
  if (currency === 'GBP') return amount / ((rates && rates.GBP) || 0.86);
  if (currency === 'USD') return amount / ((rates && rates.USD) || 1.08);
  if (currency === 'BGN') return amount * BGN_TO_EUR;
  return amount;
}

function sanitizePriceEUR(eur) {
  if (eur == null || isNaN(eur)) return null;
  if (eur < PRICE_MIN_EUR || eur > PRICE_MAX_EUR) return null;
  return Math.round(eur);
}

function isUSEbayActive() { return new Date() < US_EBAY_DEADLINE; }

// ============================================================
// FLIP.BG — product page parser
//
// IMPORTANT: flip.bg's JSON-LD structured data has WRONG prices.
// They put a BGN price (e.g. 1489 BGN = €762) in JSON-LD but the
// real displayed price is different (e.g. "от 1.363,99 €").
// The page title and og:title are authoritative — use those for price.
// JSON-LD is only used for availability (which IS correct there).
// ============================================================

function parseEURFromPageText(html) {
  // Remove script/style content to avoid matching prices buried in JS/CSS
  const clean = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');

  // Pattern A: European decimal format with € after  "1.363,99 €"
  const matchA = clean.match(/(\d{1,3}(?:\.\d{3})+,\d{2})\s*€/);
  if (matchA) {
    const p = parsePrice(matchA[1]);
    const eur = sanitizePriceEUR(p);
    if (eur) return eur;
  }

  // Pattern B: € before European format  "€ 1.363,99"
  const matchB = clean.match(/€\s*(\d{1,3}(?:\.\d{3})+,\d{2})/);
  if (matchB) {
    const p = parsePrice(matchB[1]);
    const eur = sanitizePriceEUR(p);
    if (eur) return eur;
  }

  // Pattern C: plain number before €, 4–6 digits  "1364 €"
  const matchC = clean.match(/(\d{4,6}(?:[.,]\d{2})?)\s*€/);
  if (matchC) {
    const p = parsePrice(matchC[1]);
    const eur = sanitizePriceEUR(p);
    if (eur) return eur;
  }

  // Pattern D: € before plain number  "€1364" or "€ 1364"
  const matchD = clean.match(/€\s*(\d{4,6}(?:[.,]\d{2})?)/);
  if (matchD) {
    const p = parsePrice(matchD[1]);
    const eur = sanitizePriceEUR(p);
    if (eur) return eur;
  }

  return null;
}

function parseAvailabilityFromLd(html) {
  const ldBlocks = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (let i = 0; i < ldBlocks.length; i++) {
    try {
      const raw = ldBlocks[i].replace(/<script[^>]*>/i, '').replace(/<\/script>/i, '');
      const data = JSON.parse(raw);
      const nodes = Array.isArray(data) ? data : [data];
      const product = nodes.find(function(n) { return n && n['@type'] === 'Product'; });
      if (!product || !product.offers) continue;
      const offer = Array.isArray(product.offers) ? product.offers[0] : product.offers;
      if (!offer || !offer.availability) continue;
      const av = offer.availability;
      if (/OutOfStock|Discontinued|SoldOut/i.test(av)) return false;
      if (/InStock|OnlineOnly|LimitedAvailability/i.test(av)) return true;
    } catch (_) {}
  }
  return null;
}

function parseFlipProductPage(html) {
  // Price: trust the page display (og:title / page title), not JSON-LD BGN value
  const priceEUR = parseEURFromPageText(html);
  const priceBGN = priceEUR ? Math.round(priceEUR / BGN_TO_EUR) : null;

  // Availability: JSON-LD availability field is correct on flip.bg
  let available = parseAvailabilityFromLd(html);
  if (available === null) {
    if (/изчерпан|няма наличност|out[\s-]of[\s-]stock/i.test(html)) available = false;
    else if (/добави в количката|купи сега/i.test(html)) available = true;
  }

  if (priceEUR === null && available === null) return null;
  return { priceEUR, priceBGN, available };
}

async function checkFlipListing(listing) {
  try {
    const res = await fetch(listing.url, { headers: FETCH_HEADERS });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const html = await res.text();
    const parsed = parseFlipProductPage(html);
    return {
      id: listing.url,
      source: 'flip.bg',
      sourceLabel: 'flip.bg (monitored)',
      name: listing.name,
      url: listing.url,
      priority: listing.priority || 'CUSTOM',
      note: listing.note || '',
      available: parsed ? parsed.available : null,
      priceEUR: parsed ? parsed.priceEUR : null,
      priceBGN: parsed ? parsed.priceBGN : null,
      seller: 'flip.bg',
      sellerInfo: 'Verified Bulgarian refurbished electronics retailer',
      checkedAt: Date.now(),
      error: null
    };
  } catch (e) {
    return {
      id: listing.url, source: 'flip.bg', sourceLabel: 'flip.bg (monitored)',
      name: listing.name, url: listing.url,
      priority: listing.priority || 'CUSTOM', note: listing.note || '',
      available: null, priceEUR: null, priceBGN: null,
      checkedAt: Date.now(), error: e.message
    };
  }
}

// ============================================================
// CUSTOM LISTING CHECKER — works for flip.bg, OLX, eBay, others
// ============================================================

async function checkCustomListing(listing) {
  const url = listing.url;
  try {
    const res = await fetch(url, { headers: FETCH_HEADERS });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const html = await res.text();

    const isFlip  = /flip\.bg/i.test(url);
    const isOlx   = /olx\.bg/i.test(url);
    const isEbay  = /ebay\.(co\.uk|de|com)/i.test(url);

    let priceEUR = null, priceBGN = null, available = null, sellerInfo = '';

    if (isFlip) {
      const parsed = parseFlipProductPage(html);
      if (parsed) { priceEUR = parsed.priceEUR; priceBGN = parsed.priceBGN; available = parsed.available; }
      sellerInfo = 'flip.bg — verified refurbished electronics';

    } else if (isOlx) {
      // OLX listing page: look for JSON-LD or embedded data
      priceEUR = parseEURFromPageText(html);
      if (!priceEUR) {
        // Try BGN price
        const bgnM = html.match(/(\d{3,6}(?:[.,]\d{1,2})?)\s*(?:лв\.?|BGN)/i);
        if (bgnM) priceEUR = sanitizePriceEUR(parsePrice(bgnM[1]) * BGN_TO_EUR);
      }
      priceBGN = priceEUR ? Math.round(priceEUR / BGN_TO_EUR) : null;
      // OLX: if page loads and is not "removed" it's active
      available = !/обявата е изтрита|ad.*removed|обявата не е намерена/i.test(html) ? true : false;
      const sellerM = html.match(/data-cy=["']seller-name["'][^>]*>([^<]{2,60})</i) ||
                      html.match(/"userName"\s*:\s*"([^"]{2,60})"/i);
      sellerInfo = sellerM ? 'Seller: ' + decodeHtmlEntities(sellerM[1].trim()) + ' — OLX Bulgaria' : 'Private seller — OLX Bulgaria';

    } else if (isEbay) {
      // eBay item page
      const rates = (await chrome.storage.local.get('rates')).rates || { USD: 1.08, GBP: 0.86 };
      const currency = /ebay\.co\.uk/i.test(url) ? 'GBP' : /ebay\.de/i.test(url) ? 'EUR' : 'USD';
      priceEUR = parseEURFromPageText(html);
      if (!priceEUR) {
        const priceChunk = html.match(/itemprop=["']price["'][^>]+content=["']([\d.,]+)["']/i);
        if (priceChunk) priceEUR = sanitizePriceEUR(convertToEUR(parsePrice(priceChunk[1]), currency, rates));
      }
      priceBGN = priceEUR ? Math.round(priceEUR / BGN_TO_EUR) : null;
      available = !/sold|verkauft|vendu|item.*ended/i.test(html) ? true : false;
      const sellerM = html.match(/\bfeedback_id=([^&"]{2,40})/i) ||
                      html.match(/seller\.username\s*[=:]\s*["']([^"']{2,40})["']/i);
      const scoreM = html.match(/([\d,]+)\s*feedback/i);
      sellerInfo = (sellerM ? 'Seller: ' + sellerM[1] : 'Unknown seller') +
        (scoreM ? ' · ' + scoreM[1].replace(/,/g,'') + ' feedback' : '') +
        ' — ' + (/ebay\.co\.uk/i.test(url) ? 'eBay UK' : /ebay\.de/i.test(url) ? 'eBay Germany' : 'eBay US');

    } else {
      // Generic: try EUR price extraction
      priceEUR = parseEURFromPageText(html);
      priceBGN = priceEUR ? Math.round(priceEUR / BGN_TO_EUR) : null;
      available = null; // can't determine for unknown sites
      sellerInfo = new URL(url).hostname;
    }

    return {
      id: 'custom-' + url,
      source: 'custom',
      sourceLabel: 'Custom',
      name: listing.name,
      url,
      priority: 'CUSTOM',
      note: listing.note || '',
      available,
      priceEUR,
      priceBGN,
      seller: listing.name,
      sellerInfo,
      checkedAt: Date.now(),
      error: null,
      isCustom: true
    };
  } catch (e) {
    return {
      id: 'custom-' + url, source: 'custom', sourceLabel: 'Custom',
      name: listing.name, url,
      priority: 'CUSTOM', note: listing.note || '',
      available: null, priceEUR: null, priceBGN: null,
      checkedAt: Date.now(), error: e.message, isCustom: true
    };
  }
}

// ============================================================
// FLIP.BG — search
// ============================================================

function parseFlipSearchPage(html) {
  const results = [];
  const seen = {};

  // Try JSON-LD ItemList first
  const ldBlocks = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (let i = 0; i < ldBlocks.length; i++) {
    try {
      const raw = ldBlocks[i].replace(/<script[^>]*>/i, '').replace(/<\/script>/i, '');
      const data = JSON.parse(raw);
      const nodes = Array.isArray(data) ? data : [data];
      for (let j = 0; j < nodes.length; j++) {
        const node = nodes[j];
        if (!node) continue;
        const listItems = node['@type'] === 'ItemList' ? (node.itemListElement || []) : [];
        const products = listItems.map(function(el) { return el.item || el; })
          .filter(function(p) { return p && p['@type'] === 'Product'; });
        if (node['@type'] === 'Product') products.push(node);

        for (let k = 0; k < products.length; k++) {
          const product = products[k];
          const name = product.name || '';
          if (!name || !/macbook/i.test(name)) continue;
          if (!/m1[\s-]?max/i.test(name)) continue;
          if (!/64\s*gb/i.test(name)) continue;

          const url = product.url || product['@id'] || '';
          const id = (url.match(/\/(\d+)\/?$/) || [,''])[1] || url;
          if (!id || seen[id]) continue;
          seen[id] = true;

          // For search results, DON'T use JSON-LD BGN price — it's unreliable on flip.bg
          // Price will be null for search results; user clicks through to see real price
          results.push({
            id: 'flip-' + id,
            source: 'flip.bg', sourceLabel: 'flip.bg',
            name: decodeHtmlEntities(name),
            url: url.startsWith('http') ? url : 'https://flip.bg' + url,
            available: null, priceEUR: null, priceBGN: null,
            seller: 'flip.bg',
            sellerInfo: 'Verified Bulgarian refurbished electronics retailer',
            checkedAt: Date.now()
          });
        }
      }
    } catch (_) {}
  }

  if (results.length > 0) return results;

  // HTML fallback: product links where link text contains the keywords
  const linkRe = /href="(\/magazin\/[^"]+\/(\d+)\/?)"[^>]*>\s*([^<]{10,150})/gi;
  let m;
  while ((m = linkRe.exec(html)) !== null) {
    const path = m[1], id = m[2], linkText = decodeHtmlEntities(m[3].trim());
    if (seen[id]) continue;
    if (!/macbook/i.test(linkText)) continue;
    if (!/m1[\s-]?max/i.test(linkText)) continue;
    if (!/64\s*gb/i.test(linkText)) continue;
    seen[id] = true;
    results.push({
      id: 'flip-' + id, source: 'flip.bg', sourceLabel: 'flip.bg',
      name: linkText, url: 'https://flip.bg' + path,
      available: null, priceEUR: null, priceBGN: null,
      seller: 'flip.bg',
      sellerInfo: 'Verified Bulgarian refurbished electronics retailer',
      checkedAt: Date.now()
    });
  }
  return results;
}

async function searchFlip() {
  const queries = ['macbook+pro+m1+max+64gb', 'macbook+pro+m1+max+64'];
  const allResults = [], seen = {};
  for (let qi = 0; qi < queries.length; qi++) {
    try {
      const res = await fetch('https://flip.bg/search/?q=' + queries[qi], { headers: FETCH_HEADERS });
      if (!res.ok) continue;
      const items = parseFlipSearchPage(await res.text());
      for (let i = 0; i < items.length; i++) {
        if (!seen[items[i].id]) { seen[items[i].id] = true; allResults.push(items[i]); }
      }
    } catch (_) {}
  }
  return allResults;
}

// ============================================================
// OLX BULGARIA — search
// ============================================================

const MAX_OLX_BGN = Math.round(SUGGEST_MAX_EUR * 1.95583);

function buildOlxSellerInfo(name, since, adsCount, city) {
  const parts = [];
  if (name) parts.push('Seller: ' + name);
  if (city) parts.push('Location: ' + city);
  if (since) { try { parts.push('Member since: ' + new Date(since).getFullYear()); } catch (_) {} }
  if (adsCount != null) parts.push('Total ads: ' + adsCount);
  return parts.join(' · ') || 'Private seller on OLX Bulgaria';
}

function parseOlxNextData(html) {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return [];
  let data;
  try { data = JSON.parse(m[1]); } catch (_) { return []; }

  const pp = data && data.props && data.props.pageProps;
  const ads = (pp && pp.ads) ||
    (pp && pp.data && pp.data.ads) ||
    (pp && pp.listing && pp.listing.ads) ||
    (pp && pp.data && pp.data.listing && pp.data.listing.ads) || [];
  if (!Array.isArray(ads)) return [];

  const results = [];
  for (let i = 0; i < ads.length; i++) {
    const ad = ads[i];
    const title = (ad.title || '').trim();
    if (!title.toLowerCase().includes('macbook')) continue;
    if (!/m1[\s-]?max/i.test(title)) continue;
    if (!/64\s*gb/i.test(title)) continue;

    const priceObj = ad.price || {};
    const rawPriceStr = String(
      priceObj.value ||
      (priceObj.regularPrice && priceObj.regularPrice.value) ||
      ((ad.params && ad.params.find && (ad.params.find(function(p) { return p.key === 'price'; }) || {}).value)) ||
      ''
    );
    const priceBGN = rawPriceStr ? parsePrice(rawPriceStr) : null;
    const priceEUR = priceBGN ? sanitizePriceEUR(priceBGN * BGN_TO_EUR) : null;
    if (priceBGN !== null && priceEUR === null) continue;

    const adUrl = ad.url ? (ad.url.startsWith('http') ? ad.url : 'https://www.olx.bg' + ad.url) : null;
    if (!adUrl) continue;

    const user = ad.user || {};
    const loc = (ad.location && ad.location.city && ad.location.city.name) ||
                (ad.location && ad.location.region && ad.location.region.name) || '';

    results.push({
      id: 'olx-' + (ad.id || adUrl),
      source: 'olx.bg', sourceLabel: 'OLX Bulgaria',
      name: decodeHtmlEntities(title), url: adUrl,
      available: true,
      priceEUR, priceBGN: priceBGN ? Math.round(priceBGN) : null,
      seller: user.name || 'Private seller',
      sellerInfo: buildOlxSellerInfo(
        user.name, user.created_at || user.since,
        user.total_ads_count != null ? user.total_ads_count : user.ads_count, loc
      ),
      city: loc, checkedAt: Date.now()
    });
  }
  return results;
}

async function searchOLX() {
  const queries = ['macbook-pro-m1-max', 'macbook-pro-m1-max-64gb'];
  const allResults = [], seen = {};
  for (let qi = 0; qi < queries.length; qi++) {
    try {
      const url = 'https://www.olx.bg/d/oglasi/q-' + queries[qi] +
        '/?search%5Bfilter_float_price%3Ato%5D=' + MAX_OLX_BGN;
      const res = await fetch(url, { headers: FETCH_HEADERS });
      if (!res.ok) continue;
      const items = parseOlxNextData(await res.text());
      for (let i = 0; i < items.length; i++) {
        if (!seen[items[i].id]) { seen[items[i].id] = true; allResults.push(items[i]); }
      }
    } catch (_) {}
  }
  return allResults;
}

// ============================================================
// EBAY — UK, DE, US
// ============================================================

const EBAY_SITES = {
  uk: { label: 'eBay UK',      currency: 'GBP', searchUrl: 'https://www.ebay.co.uk/sch/i.html?_nkw=macbook+pro+m1+max+64gb&_sop=15&LH_ItemCondition=3000%7C2000%7C1000&LH_BIN=1' },
  de: { label: 'eBay Germany', currency: 'EUR', searchUrl: 'https://www.ebay.de/sch/i.html?_nkw=macbook+pro+m1+max+64gb&_sop=15&LH_ItemCondition=3000%7C2000%7C1000&LH_BIN=1' },
  us: { label: 'eBay US',      currency: 'USD', searchUrl: 'https://www.ebay.com/sch/i.html?_nkw=macbook+pro+m1+max+64gb&_sop=15&LH_ItemCondition=3000%7C2000%7C1000&LH_BIN=1' }
};

function buildEbaySellerInfo(name, score, pct, location, sourceLabel) {
  const parts = [];
  if (name && name !== 'Unknown') parts.push('Seller: ' + name);
  if (score) parts.push('Feedback: ' + score);
  if (pct) {
    const n = parseFloat(pct);
    const tag = n >= 99 ? ' ⭐ Top Rated' : n >= 97 ? ' ✓ Good' : n < 95 ? ' ⚠ Check reviews' : '';
    parts.push(pct + '% positive' + tag);
  }
  if (location) parts.push('Ships from: ' + location);
  parts.push('via ' + sourceLabel);
  return parts.join(' · ');
}

function extractEbayPrice(block, fallbackCurrency) {
  const priceStart = block.match(/class="s-item__price[^"]*"[^>]*>/i);
  if (!priceStart) return { raw: null, currency: fallbackCurrency };
  const startIdx = priceStart.index + priceStart[0].length;
  const rawChunk = stripTags(block.slice(startIdx, startIdx + 500));
  // Match: optional currency symbol, number
  const m = rawChunk.match(/^\s*([€£$])?\s*([\d.,]{3,})\s*([€£$]|EUR|GBP|USD)?/i);
  if (!m) return { raw: null, currency: fallbackCurrency };
  const sym = (m[1] || m[3] || '').trim().toUpperCase();
  const raw = parsePrice(m[2]);
  if (!raw || isNaN(raw) || raw <= 0) return { raw: null, currency: fallbackCurrency };
  let currency = fallbackCurrency;
  if (sym === '£' || sym === 'GBP') currency = 'GBP';
  else if (sym === '€' || sym === 'EUR') currency = 'EUR';
  else if (sym === '$' || sym === 'USD') currency = 'USD';
  return { raw, currency };
}

function parseEbaySite(html, siteKey, rates) {
  const site = EBAY_SITES[siteKey];
  const results = [], seen = {};
  const blocks = html.split(/(?=<li[^>]+s-item[^>]*>)/gi).slice(1);

  for (let bi = 0; bi < blocks.length; bi++) {
    const block = blocks[bi];
    try {
      const titleM = block.match(/class="s-item__title[^"]*"[^>]*>([\s\S]{1,500}?)<\/(?:h3|span|div)/i);
      if (!titleM) continue;
      const title = decodeHtmlEntities(stripTags(titleM[1])).replace(/^NEW LISTING\s*/i, '').trim();
      if (!/macbook/i.test(title)) continue;
      if (!/m1[\s-]?max|m1max/i.test(title)) continue;
      if (!/64\s*gb/i.test(title)) continue;

      const linkM = block.match(/class="s-item__link"[^>]+href="([^"]+)"/i) ||
                    block.match(/href="(https?:\/\/www\.ebay\.[a-z.]+\/itm\/\d+[^"]*)/i);
      if (!linkM) continue;
      const url = linkM[1].split('?')[0];
      const itemId = (url.match(/\/itm\/(\d+)/) || ['', url])[1];
      if (seen[itemId]) continue;
      seen[itemId] = true;

      const { raw: rawPrice, currency: priceCurrency } = extractEbayPrice(block, site.currency);

      let shippingCost = 0;
      const shipStart = block.match(/class="s-item__shipping[^"]*"[^>]*>/i);
      if (shipStart) {
        const shipText = stripTags(block.slice(shipStart.index, shipStart.index + 200));
        if (!/free|kostenlos|gratuit|gratis/i.test(shipText)) {
          const sn = shipText.match(/([\d.,]+)/);
          if (sn) shippingCost = parsePrice(sn[1]) || 0;
        }
      }

      const totalRaw = rawPrice !== null ? rawPrice + shippingCost : null;
      const priceEUR = sanitizePriceEUR(convertToEUR(totalRaw, priceCurrency, rates));
      if (totalRaw !== null && priceEUR === null) continue;

      const sellerM = block.match(/class="s-item__seller-info-text[^"]*"[^>]*>([^<]{2,60})</i);
      const sellerName = sellerM ? decodeHtmlEntities(sellerM[1].trim()) : 'Unknown';
      const scoreM = block.match(/([\d,]+)\s*feedback/i);
      const feedbackScore = scoreM ? scoreM[1].replace(/,/g, '') : null;
      const pctM = block.match(/([\d.]+)%\s*positive/i);
      const feedbackPct = pctM ? pctM[1] : null;
      const locM = block.match(/class="s-item__location[^"]*"[^>]*>([^<]{3,80})</i);
      const location = locM ? decodeHtmlEntities(locM[1].trim()) : '';
      const condM = block.match(/class="(?:SECONDARY_INFO|s-item__subtitle|s-item__condition)[^"]*"[^>]*>([^<]{2,80})</i);
      const condition = condM ? decodeHtmlEntities(condM[1].trim()) : '';

      results.push({
        id: 'ebay-' + itemId,
        source: site.label.toLowerCase().replace(' ', '-'), sourceLabel: site.label,
        name: title, url, available: true,
        priceEUR, priceRaw: totalRaw, priceCurrency, condition,
        seller: sellerName,
        sellerInfo: buildEbaySellerInfo(sellerName, feedbackScore, feedbackPct, location, site.label),
        feedbackScore, feedbackPct, location, checkedAt: Date.now()
      });
    } catch (_) {}
  }
  return results;
}

async function searchEbay(rates) {
  const keys = ['uk', 'de'];
  if (isUSEbayActive()) keys.push('us');
  const arrays = await Promise.all(keys.map(function(key) {
    return fetch(EBAY_SITES[key].searchUrl, { headers: FETCH_HEADERS })
      .then(function(res) { return res.ok ? res.text() : ''; })
      .then(function(html) { return parseEbaySite(html, key, rates); })
      .catch(function() { return []; });
  }));
  const all = [], seen = {};
  for (let i = 0; i < arrays.length; i++)
    for (let j = 0; j < arrays[i].length; j++) {
      const r = arrays[i][j];
      if (!seen[r.id]) { seen[r.id] = true; all.push(r); }
    }
  return all;
}

// ============================================================
// EXCHANGE RATES
// ============================================================

async function fetchExchangeRates() {
  try {
    const res = await fetch('https://api.frankfurter.app/latest?from=EUR&to=USD,GBP');
    const data = await res.json();
    if (data && data.rates) return data.rates;
  } catch (_) {}
  return { USD: 1.08, GBP: 0.86 };
}

// ============================================================
// NOTIFICATIONS
// ============================================================

async function notifyNewFindings(monitoredResults, searchResults, prev) {
  const stored = await chrome.storage.local.get('notifiedIds');
  const notifiedIds = stored.notifiedIds || [];
  const newIds = notifiedIds.slice();

  for (let i = 0; i < monitoredResults.length; i++) {
    const r = monitoredResults[i];
    if (r.available !== true) continue;
    const nid = 'mon-' + r.url + '-' + r.priceEUR;
    if (newIds.indexOf(nid) !== -1) continue;
    const wasUnavailable = !prev.monitored.some(function(p) { return p.url === r.url && p.available === true; });
    if (!wasUnavailable) continue;
    newIds.push(nid);
    const over = r.priceEUR && r.priceEUR > HARD_MAX_EUR;
    chrome.notifications.create('mon-' + Date.now(), {
      type: 'basic', iconUrl: 'icons/icon48.png',
      title: (over ? '⚠ ' : '✅ ') + (r.priority === 'TOP' ? '🔥 TOP PICK — ' : '') + 'Back in stock!',
      message: r.name + '\n' + (r.priceEUR ? '€' + r.priceEUR : 'Price TBD'),
      priority: 2
    });
  }

  const prevIds = {};
  (prev.search || []).forEach(function(r) { prevIds[r.id] = true; });
  for (let i = 0; i < searchResults.length; i++) {
    const r = searchResults[i];
    if (!r.priceEUR || r.priceEUR > HARD_MAX_EUR) continue;
    const nid = 'srch-' + r.id;
    if (newIds.indexOf(nid) !== -1 || prevIds[r.id]) continue;
    newIds.push(nid);
    chrome.notifications.create('srch-' + Date.now() + '-' + i, {
      type: 'basic', iconUrl: 'icons/icon48.png',
      title: (r.priceEUR <= TARGET_EUR ? '🔥 Great deal — ' : '') + r.sourceLabel,
      message: r.name + '\n€' + r.priceEUR + (r.seller ? ' — ' + r.seller : ''),
      priority: 2
    });
  }
  await chrome.storage.local.set({ notifiedIds: newIds.slice(-500) });
}

// ============================================================
// MAIN CHECK
// ============================================================

async function runAllChecks() {
  const stored = await chrome.storage.local.get(['rates', 'ratesFetchedAt', 'state', 'customListings']);
  let rates = stored.rates;
  if (!rates || Date.now() - (stored.ratesFetchedAt || 0) > 86400000) {
    rates = await fetchExchangeRates();
    await chrome.storage.local.set({ rates, ratesFetchedAt: Date.now() });
  }

  const prevState = stored.state || {};
  const prev = { monitored: prevState.monitoredListings || [], search: prevState.searchResults || [] };
  const customListings = stored.customListings || [];

  const allMonitored = MONITORED_LISTINGS.concat(customListings);

  const [monitoredResults, flipResults, olxResults, ebayResults] = await Promise.all([
    Promise.all(allMonitored.map(function(l) {
      return l.isCustom ? checkCustomListing(l) : checkFlipListing(l);
    })),
    searchFlip(),
    searchOLX(),
    searchEbay(rates)
  ]);

  const searchResults = flipResults.concat(olxResults).concat(ebayResults)
    .filter(function(r) { return r.priceEUR == null || r.priceEUR <= SUGGEST_MAX_EUR; })
    .sort(function(a, b) {
      if (a.priceEUR == null) return 1;
      if (b.priceEUR == null) return -1;
      return a.priceEUR - b.priceEUR;
    });

  const state = {
    monitoredListings: monitoredResults,
    searchResults,
    lastChecked: Date.now(),
    usEbayActive: isUSEbayActive(),
    usEbayDeadline: US_EBAY_DEADLINE.toISOString(),
    rates
  };

  await chrome.storage.local.set({ state });
  await notifyNewFindings(monitoredResults, searchResults, prev);
}

// ============================================================
// ALARM & MESSAGE HANDLING
// ============================================================

chrome.runtime.onInstalled.addListener(function() {
  chrome.storage.local.get('intervalMinutes', function(data) {
    const mins = data.intervalMinutes || DEFAULT_INTERVAL_MINUTES;
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: mins, delayInMinutes: 0.1 });
  });
});

chrome.alarms.onAlarm.addListener(function(alarm) {
  if (alarm.name === ALARM_NAME) runAllChecks().catch(console.error);
});

chrome.runtime.onMessage.addListener(function(msg, _sender, sendResponse) {
  if (msg.action === 'checkNow') {
    runAllChecks()
      .then(function() { sendResponse({ ok: true }); })
      .catch(function(e) { sendResponse({ ok: false, error: e.message }); });
    return true;
  }

  if (msg.action === 'setInterval') {
    const mins = parseInt(msg.minutes);
    if (mins >= 60 && mins <= 1440) {
      chrome.storage.local.set({ intervalMinutes: mins });
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: mins });
      sendResponse({ ok: true });
    }
    return false;
  }

  if (msg.action === 'addCustomListing') {
    chrome.storage.local.get('customListings', function(data) {
      const list = data.customListings || [];
      // Don't add duplicates
      if (list.some(function(l) { return l.url === msg.url; })) {
        sendResponse({ ok: false, reason: 'already_monitored' });
        return;
      }
      list.push({ url: msg.url, name: msg.name, note: msg.note || '', isCustom: true, addedAt: Date.now() });
      chrome.storage.local.set({ customListings: list }, function() {
        sendResponse({ ok: true });
      });
    });
    return true;
  }

  if (msg.action === 'removeCustomListing') {
    chrome.storage.local.get('customListings', function(data) {
      const list = (data.customListings || []).filter(function(l) { return l.url !== msg.url; });
      chrome.storage.local.set({ customListings: list }, function() {
        sendResponse({ ok: true });
      });
    });
    return true;
  }
});
