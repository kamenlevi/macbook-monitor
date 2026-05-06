const BGN_TO_EUR = 1 / 1.95583;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'bg,en;q=0.9',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};

// Max price in BGN: 1800 EUR * 1.95583 = ~3520 BGN, show up to 2200 EUR worth
const MAX_BGN = Math.round(2200 * 1.95583);

function parseOlxNextData(html) {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function extractOlxListingsFromNextData(data) {
  const results = [];
  try {
    // OLX Next.js data path varies — try common paths
    const listings =
      data?.props?.pageProps?.ads ||
      data?.props?.pageProps?.data?.ads ||
      data?.props?.pageProps?.listing?.ads ||
      data?.props?.pageProps?.data?.listing?.ads ||
      [];

    for (const ad of listings) {
      const title = ad.title || '';
      if (!title.toLowerCase().includes('macbook')) continue;
      if (!/m1|max/i.test(title) && !/64\s*gb/i.test(title)) continue;

      const priceObj = ad.price || ad.params?.find(p => p.key === 'price')?.value;
      const rawPrice = priceObj?.value || priceObj?.regularPrice?.value;
      const currency = priceObj?.currency || 'BGN';
      const priceBGN = rawPrice ? parseFloat(rawPrice) : null;

      const url = ad.url ? (ad.url.startsWith('http') ? ad.url : `https://www.olx.bg${ad.url}`) : null;
      const id = ad.id || url;

      const sellerName = ad.user?.name || ad.contact?.name || 'Unknown';
      const sellerSince = ad.user?.created_at || ad.user?.since || null;
      const sellerAds = ad.user?.total_ads_count || ad.user?.ads_count || null;
      const city = ad.location?.city?.name || ad.location?.region?.name || '';

      results.push({
        id: `olx-${id}`,
        source: 'olx.bg',
        sourceLabel: 'OLX Bulgaria',
        name: title,
        url,
        available: true,
        priceEUR: priceBGN ? Math.round(priceBGN * BGN_TO_EUR) : null,
        priceBGN: priceBGN ? Math.round(priceBGN) : null,
        seller: sellerName,
        sellerInfo: buildOlxSellerInfo(sellerName, sellerSince, sellerAds, city),
        city,
        checkedAt: Date.now()
      });
    }
  } catch {}
  return results;
}

function buildOlxSellerInfo(name, since, adsCount, city) {
  const parts = [];
  if (name) parts.push(`Seller: ${name}`);
  if (city) parts.push(`Location: ${city}`);
  if (since) {
    try {
      const year = new Date(since).getFullYear();
      parts.push(`Member since: ${year}`);
    } catch {}
  }
  if (adsCount !== null && adsCount !== undefined) parts.push(`Total ads: ${adsCount}`);
  return parts.join(' · ') || 'Private seller on OLX Bulgaria';
}

function parseOlxHtmlFallback(html) {
  const results = [];
  const seen = new Set();

  // OLX listing links typically: /d/oferta/...
  const linkPattern = /href="(https:\/\/www\.olx\.bg\/d\/oferta\/[^"]+)"/gi;
  let m;
  while ((m = linkPattern.exec(html)) !== null) {
    const url = m[1].split('?')[0];
    if (seen.has(url)) continue;
    seen.add(url);

    const pos = m.index;
    const ctx = html.slice(Math.max(0, pos - 100), pos + 600);

    if (!ctx.toLowerCase().includes('macbook')) continue;
    if (!/m1|max/i.test(ctx) && !/64\s*gb/i.test(ctx)) continue;

    const titleM = ctx.match(/data-cy=["'](?:ad-card-title|listing-ad-title)["'][^>]*>([^<]{5,150})</i);
    const title = titleM?.[1]?.trim() || 'MacBook listing';

    const priceM = ctx.match(/(\d[\d\s]*[,.]?\d*)\s*(?:лв\.?|BGN)/i);
    const priceBGN = priceM ? parseFloat(priceM[1].replace(/\s/g, '').replace(',', '.')) : null;

    const sellerM = ctx.match(/seller[^>]*>([^<]{3,60})</i);

    results.push({
      id: `olx-html-${encodeURIComponent(url)}`,
      source: 'olx.bg',
      sourceLabel: 'OLX Bulgaria',
      name: title,
      url,
      available: true,
      priceEUR: priceBGN ? Math.round(priceBGN * BGN_TO_EUR) : null,
      priceBGN: priceBGN ? Math.round(priceBGN) : null,
      seller: sellerM?.[1]?.trim() || 'Private seller',
      sellerInfo: 'Private seller on OLX Bulgaria',
      checkedAt: Date.now()
    });
  }

  return results;
}

export async function searchOLX() {
  const queries = [
    'macbook-pro-m1-max',
    'macbook-pro-m1-max-64gb'
  ];
  const allResults = [];
  const seen = new Set();

  for (const q of queries) {
    try {
      // OLX search with price filter (max BGN)
      const url = `https://www.olx.bg/d/oglasi/q-${q}/?search%5Bfilter_float_price%3Ato%5D=${MAX_BGN}`;
      const res = await fetch(url, { headers: HEADERS });
      if (!res.ok) continue;
      const html = await res.text();

      let results = [];
      const nextData = parseOlxNextData(html);
      if (nextData) {
        results = extractOlxListingsFromNextData(nextData);
      }
      if (results.length === 0) {
        results = parseOlxHtmlFallback(html);
      }

      for (const r of results) {
        if (!seen.has(r.id)) {
          seen.add(r.id);
          allResults.push(r);
        }
      }
    } catch {}
  }

  return allResults;
}
