const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};

// US eBay is only searched until this date (2.5 months from May 2026)
export const US_EBAY_DEADLINE = new Date('2026-07-22T23:59:59Z');

export function isUSEbayActive() {
  return new Date() < US_EBAY_DEADLINE;
}

const SITES = {
  uk: {
    base: 'https://www.ebay.co.uk',
    label: 'eBay UK',
    currency: 'GBP',
    searchUrl: (q) => `https://www.ebay.co.uk/sch/i.html?_nkw=${q}&_sop=15&LH_ItemCondition=3000%7C2000%7C1000`,
  },
  de: {
    base: 'https://www.ebay.de',
    label: 'eBay Germany',
    currency: 'EUR',
    searchUrl: (q) => `https://www.ebay.de/sch/i.html?_nkw=${q}&_sop=15&LH_ItemCondition=3000%7C2000%7C1000`,
  },
  us: {
    base: 'https://www.ebay.com',
    label: 'eBay US',
    currency: 'USD',
    searchUrl: (q) => `https://www.ebay.com/sch/i.html?_nkw=${q}&_sop=15&LH_ItemCondition=3000%7C2000%7C1000`,
  }
};

function decodeHtmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code)));
}

// Parse a price string handling both US (1,299.00) and European (1.299,00) formats
function parsePrice(str) {
  if (!str) return null;
  str = str.trim();
  // European format: has dot as thousands sep and comma as decimal (e.g. "1.299,00")
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(str)) {
    return parseFloat(str.replace(/\./g, '').replace(',', '.'));
  }
  // US format or plain number: remove thousand commas
  return parseFloat(str.replace(/,/g, ''));
}

// Strip HTML tags from a string
function stripTags(s) {
  return s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseEbayItems(html, site, rates) {
  const results = [];
  const { label, currency, base } = site;

  const itemBlocks = html.split(/(?=<li[^>]+s-item[^>]*>)/gi).slice(1);

  for (const block of itemBlocks) {
    try {
      // Title — strip any inner spans (e.g. SPONSORED badge)
      const titleM = block.match(/class="s-item__title[^"]*"[^>]*>([\s\S]{10,400}?)<\/(?:h3|span|div)/i);
      if (!titleM) continue;
      const title = decodeHtmlEntities(stripTags(titleM[1])).replace(/^NEW LISTING\s*/i, '').trim();

      if (!title.toLowerCase().includes('macbook')) continue;
      if (!/m1\s*max|m1max/i.test(title)) continue;
      if (!/64\s*gb/i.test(title)) continue;

      // Link
      const linkM = block.match(/class="s-item__link"[^>]+href="([^"]+)"/i) ||
                    block.match(/href="(https?:\/\/www\.ebay\.[a-z.]+\/itm\/[^"?]+)/i);
      const url = linkM ? linkM[1].split('?')[0] : null;
      if (!url) continue;

      const itemId = url.match(/\/itm\/(\d+)/)?.[1] || url;

      // Price — extract raw text from s-item__price block, strip tags, then parse
      let rawPrice = null;
      let priceCurrency = currency;

      const priceBlockM = block.match(/class="s-item__price[^"]*"[^>]*>([\s\S]{1,200}?)<\/(?:span|div)/i);
      const priceText = priceBlockM ? stripTags(priceBlockM[1]) : '';

      // Match number + symbol (handles £1,299.00 or EUR 1.299,00 or $1,299.00)
      const priceNumM = priceText.match(/([€£$])?\s*([\d.,]+)\s*([€£$]|EUR|GBP|USD)?/i);
      if (priceNumM) {
        const sym = (priceNumM[1] || priceNumM[3] || '').toUpperCase();
        rawPrice = parsePrice(priceNumM[2]);
        if (sym === '£' || sym === 'GBP') priceCurrency = 'GBP';
        else if (sym === '€' || sym === 'EUR') priceCurrency = 'EUR';
        else if (sym === '$' || sym === 'USD') priceCurrency = 'USD';
      }

      // Shipping — look for shipping block, default 0 if "free" or not found
      let shippingCost = 0;
      const shipBlockM = block.match(/class="s-item__shipping[^"]*"[^>]*>([\s\S]{1,200}?)<\/(?:span|div)/i);
      if (shipBlockM) {
        const shipText = stripTags(shipBlockM[1]);
        if (!/free|kostenlos|gratuit/i.test(shipText)) {
          const shipNumM = shipText.match(/([\d.,]+)/);
          if (shipNumM) shippingCost = parsePrice(shipNumM[1]) || 0;
        }
      }

      const totalRaw = rawPrice !== null ? rawPrice + shippingCost : null;
      const totalRaw = rawPrice !== null ? rawPrice + shippingCost : null;

      const priceEUR = totalRaw !== null ? convertToEUR(totalRaw, priceCurrency, rates) : null;

      // Seller info
      const sellerNameM = block.match(/class="s-item__seller-info-text[^"]*"[^>]*>([^<]+)</i) ||
                          block.match(/seller=([^&"]{2,40})/i);
      const sellerName = sellerNameM ? decodeHtmlEntities(sellerNameM[1].trim()) : 'Unknown';

      // Feedback score
      const feedbackScoreM = block.match(/([\d,]+)\s*(?:feedback|bewertung)/i) ||
                             block.match(/class="s-item__reviews-count[^"]*"[^>]*>([\d,]+)/i);
      const feedbackScore = feedbackScoreM ? feedbackScoreM[1].replace(/,/g, '') : null;

      // Feedback percentage
      const feedbackPctM = block.match(/([\d.]+)%\s*(?:positive|positiv)/i);
      const feedbackPct = feedbackPctM ? feedbackPctM[1] : null;

      // Item location
      const locationM = block.match(/class="s-item__location[^"]*"[^>]*>([^<]{3,80})</i) ||
                        block.match(/(?:location|located)[:\s]*([^<\n]{5,60})/i);
      const location = locationM ? decodeHtmlEntities(locationM[1].trim()) : '';

      // Condition
      const conditionM = block.match(/class="(?:SECONDARY_INFO|s-item__subtitle)[^"]*"[^>]*>([^<]+)</i) ||
                         block.match(/class="s-item__condition[^"]*"[^>]*>([^<]+)</i);
      const condition = conditionM ? decodeHtmlEntities(conditionM[1].trim()) : '';

      const sellerInfo = buildEbaySellerInfo(sellerName, feedbackScore, feedbackPct, location, label);

      results.push({
        id: `ebay-${itemId}`,
        source: label.toLowerCase().replace(' ', '-'),
        sourceLabel: label,
        name: title,
        url,
        available: true,
        priceEUR: priceEUR !== null ? Math.round(priceEUR) : null,
        priceRaw: totalRaw,
        priceCurrency,
        shippingIncluded: shippingCost > 0,
        condition,
        seller: sellerName,
        sellerInfo,
        feedbackScore,
        feedbackPct,
        location,
        checkedAt: Date.now()
      });
    } catch {}
  }

  return results;
}

function convertToEUR(amount, currency, rates) {
  if (!amount) return null;
  if (currency === 'EUR') return amount;
  if (currency === 'GBP' && rates?.GBP) return amount / rates.GBP;
  if (currency === 'USD' && rates?.USD) return amount / rates.USD;
  // Fallback rates if live rates unavailable
  if (currency === 'GBP') return amount / 0.86;
  if (currency === 'USD') return amount / 1.08;
  return amount;
}

function buildEbaySellerInfo(name, score, pct, location, source) {
  const parts = [];
  parts.push(`Seller: ${name}`);
  if (score) parts.push(`Feedback: ${score} ratings`);
  if (pct) {
    const pctNum = parseFloat(pct);
    const badge = pctNum >= 99 ? '⭐ Top Rated' : pctNum >= 97 ? '✓ Good' : pctNum < 95 ? '⚠ Check reviews' : '';
    parts.push(`${pct}% positive${badge ? ' ' + badge : ''}`);
  }
  if (location) parts.push(`Ships from: ${location}`);
  parts.push(`via ${source}`);
  return parts.join(' · ');
}

export async function searchEbay(rates) {
  const query = 'macbook+pro+m1+max+64gb';
  const allResults = [];
  const seen = new Set();

  const sitesToSearch = ['uk', 'de'];
  if (isUSEbayActive()) sitesToSearch.push('us');

  await Promise.allSettled(
    sitesToSearch.map(async (key) => {
      const site = SITES[key];
      try {
        const url = site.searchUrl(query);
        const res = await fetch(url, { headers: HEADERS });
        if (!res.ok) return;
        const html = await res.text();
        const items = parseEbayItems(html, site, rates);
        for (const item of items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            allResults.push(item);
          }
        }
      } catch {}
    })
  );

  return allResults;
}
