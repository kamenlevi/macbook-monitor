const HARD_MAX = 1800;
const TARGET_MAX = 1600;

// ---- Tab switching ----
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
  });
});

// ---- Filters ----
document.getElementById('filter-source').addEventListener('change', renderResults);
document.getElementById('filter-price').addEventListener('change', renderResults);

// ---- Check Now ----
const btnCheck = document.getElementById('btn-check');
const statusEl = document.getElementById('check-status');

btnCheck.addEventListener('click', async () => {
  btnCheck.disabled = true;
  btnCheck.textContent = '↻ Checking…';
  statusEl.textContent = '';
  try {
    const res = await chrome.runtime.sendMessage({ action: 'checkNow' });
    statusEl.textContent = res?.ok ? 'Done ✓' : '⚠ Error';
    if (res?.ok) {
      setTimeout(() => { statusEl.textContent = ''; }, 3000);
      loadState();
    }
  } catch {
    statusEl.textContent = '⚠ Error';
  } finally {
    btnCheck.disabled = false;
    btnCheck.textContent = '↻ Check';
  }
});

// ---- Settings ----
const slider = document.getElementById('interval-slider');
const intervalLabel = document.getElementById('interval-label');

slider.addEventListener('input', () => {
  const h = parseInt(slider.value);
  intervalLabel.textContent = h === 1 ? '1 hour' : `${h} hours`;
});

document.getElementById('btn-save-settings').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ action: 'setInterval', minutes: parseInt(slider.value) * 60 });
  const btn = document.getElementById('btn-save-settings');
  btn.textContent = 'Saved ✓';
  setTimeout(() => { btn.textContent = 'Save Settings'; }, 2000);
});

// ---- State ----
let currentState = null;

async function loadState() {
  const { state, intervalMinutes = 720 } = await chrome.storage.local.get(['state', 'intervalMinutes']);
  currentState = state;

  const hours = Math.max(1, Math.round(intervalMinutes / 60));
  slider.value = hours;
  intervalLabel.textContent = hours === 1 ? '1 hour' : `${hours} hours`;

  if (!state) {
    document.getElementById('monitored-list').innerHTML = '<div class="empty">No data yet.<br>Click ↻ Check to run the first scan.</div>';
    document.getElementById('results-list').innerHTML = '<div class="empty">No results yet.</div>';
    document.getElementById('last-checked').textContent = 'Never checked';
    return;
  }

  document.getElementById('last-checked').textContent = `Last check: ${formatTime(state.lastChecked)}`;

  renderMonitored(state.monitoredListings || []);
  renderResults();
  renderSettings(state);
}

function formatTime(ts) {
  if (!ts) return 'Never';
  const d = new Date(ts);
  const now = new Date();
  const diff = Math.floor((now - d) / 60000);
  if (diff < 1) return 'Just now';
  if (diff < 60) return `${diff}m ago`;
  if (diff < 1440) return `${Math.floor(diff / 60)}h ${diff % 60}m ago`;
  return d.toLocaleDateString();
}

// ---- Monitored listings ----
function renderMonitored(listings) {
  const el = document.getElementById('monitored-list');
  if (!listings.length) {
    el.innerHTML = '<div class="empty">No monitored listing data.</div>';
    return;
  }
  el.innerHTML = listings.map(renderMonitoredCard).join('');
}

function renderMonitoredCard(l) {
  const availBadge = l.error
    ? `<span class="badge badge-unknown">⚠ Fetch error</span>`
    : l.available === true
      ? `<span class="badge badge-available">✓ IN STOCK</span>`
      : l.available === false
        ? `<span class="badge badge-unavailable">✗ Out of stock</span>`
        : `<span class="badge badge-unknown">? Status unknown</span>`;

  const priorityBadge = `<span class="badge card-priority priority-${l.priority.toLowerCase()}">${l.priority}</span>`;

  const priceDisplay = l.priceEUR
    ? (() => {
        const overBudget = l.priceEUR > HARD_MAX;
        const cls = overBudget ? 'over-budget' : l.priceEUR <= TARGET_MAX ? 'great-deal' : '';
        const budgetBadge = overBudget ? `<span class="badge badge-over-budget">Over budget</span>` : '';
        return `<span class="price ${cls}">€${l.priceEUR}</span> ${budgetBadge}`;
      })()
    : '<span style="color:var(--text-dim);font-size:11px">Price unknown</span>';

  const errorNote = l.error ? `<div class="card-note">Error: ${l.error}</div>` : '';
  const noteEl = l.note ? `<div class="card-note">${l.note}</div>` : '';

  return `
    <div class="card" style="${l.available ? 'border-color:#4caf5055' : ''}">
      <div class="card-header">
        ${priorityBadge}
        <div class="card-title">
          <a href="${l.url}" target="_blank">${l.name}</a>
        </div>
      </div>
      <div class="card-meta">
        ${availBadge}
        ${priceDisplay}
        <span class="badge badge-source">flip.bg</span>
      </div>
      ${noteEl}
      ${errorNote}
    </div>
  `;
}

// ---- Search results ----
function renderResults() {
  if (!currentState) return;
  const el = document.getElementById('results-list');
  const sourceFilter = document.getElementById('filter-source').value;
  const priceFilter = parseInt(document.getElementById('filter-price').value) || Infinity;

  let items = (currentState.searchResults || []).filter(r => {
    if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
    if (r.priceEUR && r.priceEUR > priceFilter) return false;
    return true;
  });

  // US eBay notice
  const usNotice = document.getElementById('us-ebay-notice');
  if (currentState.usEbayActive) {
    const deadline = new Date(currentState.usEbayDeadline);
    const daysLeft = Math.ceil((deadline - Date.now()) / 86400000);
    usNotice.textContent = `🇺🇸 eBay US search active — ${daysLeft} days left (until ${deadline.toLocaleDateString()}). US listings shown for friend import only.`;
    usNotice.classList.remove('hidden');
  } else {
    usNotice.classList.add('hidden');
  }

  if (!items.length) {
    el.innerHTML = '<div class="empty">No results found yet.<br>Try clicking ↻ Check or adjust filters.</div>';
    return;
  }

  el.innerHTML = items.map(renderResultCard).join('');
}

function renderResultCard(r) {
  const isOverBudget = r.priceEUR && r.priceEUR > HARD_MAX;
  const isGreatDeal = r.priceEUR && r.priceEUR <= TARGET_MAX;
  const isUSEbay = r.source === 'ebay-us';

  const priceCls = isOverBudget ? 'over-budget' : isGreatDeal ? 'great-deal' : '';
  const priceDisplay = r.priceEUR
    ? `<span class="price ${priceCls}">€${r.priceEUR}</span>`
    : `<span style="color:var(--text-dim);font-size:11px">Price N/A</span>`;

  const sourceBadge = `<span class="badge badge-${isUSEbay ? 'us' : 'source'}">${r.sourceLabel || r.source}${isUSEbay ? ' 🇺🇸' : ''}</span>`;
  const dealBadge = isGreatDeal ? `<span class="badge badge-great-deal">🔥 Great deal</span>` : '';
  const overBudgetBadge = isOverBudget ? `<span class="badge badge-over-budget">⚠ Over €${HARD_MAX}</span>` : '';
  // For search results: eBay/OLX active listings = for sale. flip.bg search = unverified.
  const listingBadge = r.available === true
    ? `<span class="badge badge-available">Listed for sale</span>`
    : `<span class="badge badge-unknown">Verify on site</span>`;

  const conditionEl = r.condition ? `<span style="color:var(--text-dim);font-size:10px">${r.condition}</span>` : '';

  const sellerEl = r.sellerInfo
    ? `<div class="seller-info">${escapeHtml(r.sellerInfo)}</div>`
    : '';

  const cardStyle = isOverBudget ? 'opacity:0.75' : isGreatDeal ? 'border-color:#4caf5055' : '';

  return `
    <div class="card" style="${cardStyle}">
      <div class="card-header">
        <div class="card-title">
          <a href="${r.url}" target="_blank">${escapeHtml(r.name)}</a>
        </div>
      </div>
      <div class="card-meta">
        ${priceDisplay}
        ${dealBadge}
        ${overBudgetBadge}
        ${listingBadge}
        ${sourceBadge}
        ${conditionEl}
      </div>
      ${sellerEl}
    </div>
  `;
}

function renderSettings(state) {
  const ratesEl = document.getElementById('rates-info');
  if (state.rates) {
    const { USD, GBP } = state.rates;
    ratesEl.innerHTML = `
      €1 = $${USD?.toFixed(3) || 'N/A'} (USD)<br>
      €1 = £${GBP?.toFixed(3) || 'N/A'} (GBP)<br>
      €1 = 1.956 лв (BGN — fixed peg)
    `;
  }

  const usEl = document.getElementById('us-ebay-status');
  if (state.usEbayActive) {
    const deadline = new Date(state.usEbayDeadline);
    const daysLeft = Math.ceil((deadline - Date.now()) / 86400000);
    usEl.innerHTML = `<span style="color:var(--green)">✓ Active</span> — ${daysLeft} days remaining<br><span style="font-size:10px">Deadline: ${deadline.toLocaleDateString()} (friend import window)</span>`;
  } else {
    usEl.innerHTML = `<span style="color:var(--text-dim)">✗ Disabled</span> — Past July 22, 2026 deadline`;
  }
}

function escapeHtml(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---- Init ----
async function init() {
  await loadState();

  // Auto-check immediately if: no data at all, OR last check was more than 30 minutes ago
  const stale = !currentState || (Date.now() - (currentState.lastChecked || 0)) > 30 * 60 * 1000;
  if (stale) {
    // Small delay so the popup renders first
    setTimeout(() => btnCheck.click(), 300);
  }
}

init();

// Live-update the popup while it's open if a background check finishes
chrome.storage.onChanged.addListener((changes) => {
  if (changes.state) {
    currentState = changes.state.newValue;
    if (currentState) {
      document.getElementById('last-checked').textContent = `Last check: ${formatTime(currentState.lastChecked)}`;
      renderMonitored(currentState.monitoredListings || []);
      renderResults();
      renderSettings(currentState);
    }
  }
});
