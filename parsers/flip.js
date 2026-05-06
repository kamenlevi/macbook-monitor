const BGN_TO_EUR = 1 / 1.95583;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'bg,en;q=0.9',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};

function extractJsonLd(html) {
  const matches = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of matches) {
    try {
      const data = JSON.parse(m[1].trim());
      const items = Array.isArray(data) ? data : [data];
      const product = items.find(d => d['@type'] === 'Product');
      if (product) return product;
    } catch {}
  }
  return null;
}

function parseFlipPrice(html) {
  // JSON-LD first
  const product = extractJsonLd(html);
  if (product?.offers) {
    const offer = Array.isArray(product.offers) ? product.offers[0] : product.offers;
    if (offer?.price) {
      return {
        priceBGN: parseFloat(offer.price),
        priceEUR: parseFloat(offer.price) * BGN_TO_EUR,
        currency: offer.priceCurrency || 'BGN',
        availability: offer.availability || ''
      };
    }
  }

  // Fallback: meta tags
  const metaPrice = html.match(/<meta[^>]+property=["']product:price:amount["'][^>]+content=["']([^"']+)["']/i);
  const metaCurrency = html.match(/<meta[^>]+property=["']product:price:currency["'][^>]+content=["']([^"']+)["']/i);
  if (metaPrice) {
    const price = parseFloat(metaPrice[1]);
    return { priceBGN: price, priceEUR: price * BGN_TO_EUR, currency: metaCurrency?.[1] || 'BGN', availability: '' };
  }

  // Last resort: price regex
  const priceMatch = html.match(/(\d[\d\s]*[,.]?\d*)\s*(?:лв\.?|BGN)/i);
  if (priceMatch) {
    const price = parseFloat(priceMatch[1].replace(/\s/g, '').replace(',', '.'));
    return { priceBGN: price, priceEUR: price * BGN_TO_EUR, currency: 'BGN', availability: '' };
  }

  return null;
}

function isAvailable(html, priceInfo) {
  const lc = html.toLowerCase();
  if (/изчерпан|няма наличност|out of stock|unavailable/i.test(html)) return false;
  if (/добави в количката|купи|add to cart|buy now/i.test(html)) return true;
  if (priceInfo?.availability) {
    return /instock|onlineonly|presale/i.test(priceInfo.availability);
  }
  // If we found a price and no out-of-stock signal, assume available
  return !!priceInfo?.priceBGN;
}

export async function checkFlipListing(listing) {
  try {
    const res = await fetch(listing.url, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();

    const priceInfo = parseFlipPrice(html);
    const available = isAvailable(html, priceInfo);

    // Extract seller/store info if present
    const sellerMatch = html.match(/(?:продавач|магазин|seller)[:\s]*([^<\n]{3,60})/i);

    return {
      id: listing.url,
      source: 'flip.bg',
      sourceLabel: 'flip.bg (monitored)',
      name: listing.name,
      url: listing.url,
      priority: listing.priority,
      available,
      priceEUR: priceInfo ? Math.round(priceInfo.priceEUR) : null,
      priceBGN: priceInfo ? Math.round(priceInfo.priceBGN) : null,
      seller: sellerMatch ? sellerMatch[1].trim() : 'flip.bg',
      sellerInfo: 'Verified Bulgarian electronics retailer',
      checkedAt: Date.now(),
      error: null
    };
  } catch (e) {
    return {
      id: listing.url,
      source: 'flip.bg',
      sourceLabel: 'flip.bg (monitored)',
      name: listing.name,
      url: listing.url,
      priority: listing.priority,
      available: false,
      priceEUR: null,
      priceBGN: null,
      checkedAt: Date.now(),
      error: e.message
    };
  }
}

export async function searchFlip() {
  const results = [];
  const queries = [
    'macbook+pro+m1+max+64gb',
    'macbook+pro+m1+max+64'
  ];
  const seen = new Set();

  for (const q of queries) {
    try {
      const url = `https://flip.bg/search/?q=${q}`;
      const res = await fetch(url, { headers: HEADERS });
      if (!res.ok) continue;
      const html = await res.text();

      // Extract product cards — flip.bg uses hrefs like /magazin/...
      const linkPattern = /href="(\/magazin\/[^"]+\/(\d+)\/?)"/gi;
      let m;
      while ((m = linkPattern.exec(html)) !== null) {
        const path = m[1];
        const id = m[2];
        if (seen.has(id)) continue;
        seen.add(id);

        // Extract surrounding context (title, price)
        const pos = m.index;
        const ctx = html.slice(Math.max(0, pos - 50), pos + 400);

        const titleM = ctx.match(/title=["']([^"']{10,120})["']|alt=["']([^"']{10,120})["']|<h\d[^>]*>([^<]{10,120})<\/h\d>/i);
        const title = (titleM?.[1] || titleM?.[2] || titleM?.[3] || '').trim();

        if (!title.toLowerCase().includes('macbook') && !ctx.toLowerCase().includes('macbook')) continue;
        if (!ctx.toLowerCase().includes('m1') && !ctx.toLowerCase().includes('max')) continue;

        const priceM = ctx.match(/(\d[\d\s]{1,6}[,.]?\d*)\s*(?:лв\.?|BGN)/i);
        const priceBGN = priceM ? parseFloat(priceM[1].replace(/\s/g, '').replace(',', '.')) : null;

        results.push({
          id: `flip-search-${id}`,
          source: 'flip.bg',
          sourceLabel: 'flip.bg',
          name: title || `flip.bg listing #${id}`,
          url: `https://flip.bg${path}`,
          available: true,
          priceEUR: priceBGN ? Math.round(priceBGN * BGN_TO_EUR) : null,
          priceBGN,
          seller: 'flip.bg',
          sellerInfo: 'Verified Bulgarian electronics retailer',
          checkedAt: Date.now()
        });
      }
    } catch {}
  }

  return results;
}
