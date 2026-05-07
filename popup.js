'use strict';

const HARD_MAX = 1800;
const TARGET_MAX = 1600;

// ---- Tab switching ----
document.querySelectorAll('.tab').forEach(function(tab) {
  tab.addEventListener('click', function() {
    document.querySelectorAll('.tab').forEach(function(t) { t.classList.remove('active'); });
    document.querySelectorAll('.tab-content').forEach(function(c) { c.classList.remove('active'); });
    tab.classList.add('active');
    document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
  });
});

// ---- Filters ----
document.getElementById('filter-source').addEventListener('change', renderResults);
document.getElementById('filter-price').addEventListener('change', renderResults);

// ---- Check Now ----
var btnCheck = document.getElementById('btn-check');
var statusEl = document.getElementById('check-status');

btnCheck.addEventListener('click', function() {
  btnCheck.disabled = true;
  btnCheck.textContent = '↻ …';
  statusEl.textContent = '';
  chrome.runtime.sendMessage({ action: 'checkNow' }, function(res) {
    statusEl.textContent = (res && res.ok) ? 'Done ✓' : '⚠ Error';
    btnCheck.disabled = false;
    btnCheck.textContent = '↻ Check';
    if (res && res.ok) {
      setTimeout(function() { statusEl.textContent = ''; }, 3000);
      loadState();
    }
  });
});

// ---- Add current page ----
var btnAddPage = document.getElementById('btn-add-page');
var dialogOverlay = document.getElementById('dialog-overlay');
var dialogUrl = document.getElementById('dialog-url');
var dialogName = document.getElementById('dialog-name');
var dialogNote = document.getElementById('dialog-note');

btnAddPage.addEventListener('click', function() {
  chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
    if (!tabs || !tabs[0]) return;
    var tab = tabs[0];
    var url = tab.url;

    // Only allow http/https pages
    if (!/^https?:\/\//i.test(url)) {
      alert('This page cannot be monitored (not a web page).');
      return;
    }

    dialogUrl.textContent = url.length > 70 ? url.slice(0, 67) + '…' : url;
    dialogUrl.title = url;
    dialogName.value = (tab.title || '').replace(/[-|].*$/, '').trim().slice(0, 120);
    dialogNote.value = '';
    dialogOverlay.classList.remove('hidden');
    dialogName.focus();
    dialogName.select();

    // Store the URL for the confirm handler
    dialogOverlay.dataset.pendingUrl = url;
  });
});

document.getElementById('dialog-cancel').addEventListener('click', function() {
  dialogOverlay.classList.add('hidden');
});

dialogOverlay.addEventListener('click', function(e) {
  if (e.target === dialogOverlay) dialogOverlay.classList.add('hidden');
});

document.getElementById('dialog-confirm').addEventListener('click', function() {
  var url = dialogOverlay.dataset.pendingUrl;
  var name = dialogName.value.trim() || url;
  var note = dialogNote.value.trim();

  if (!url) return;

  chrome.runtime.sendMessage({ action: 'addCustomListing', url: url, name: name, note: note }, function(res) {
    dialogOverlay.classList.add('hidden');
    if (res && res.ok) {
      statusEl.textContent = 'Added ✓';
      setTimeout(function() { statusEl.textContent = ''; }, 3000);
      // Trigger a check immediately so the new listing gets its first data
      btnCheck.click();
    } else if (res && res.reason === 'already_monitored') {
      alert('This page is already being monitored.');
    }
  });
});

// ---- Settings ----
var slider = document.getElementById('interval-slider');
var intervalLabel = document.getElementById('interval-label');

slider.addEventListener('input', function() {
  var h = parseInt(slider.value);
  intervalLabel.textContent = h === 1 ? '1 hour' : h + ' hours';
});

document.getElementById('btn-save-settings').addEventListener('click', function() {
  chrome.runtime.sendMessage({ action: 'setInterval', minutes: parseInt(slider.value) * 60 });
  var btn = document.getElementById('btn-save-settings');
  btn.textContent = 'Saved ✓';
  setTimeout(function() { btn.textContent = 'Save Settings'; }, 2000);
});

// ---- State ----
var currentState = null;

function loadState() {
  chrome.storage.local.get(['state', 'intervalMinutes', 'customListings'], function(data) {
    currentState = data.state || null;
    var customListings = data.customListings || [];

    var hours = Math.max(1, Math.round((data.intervalMinutes || 720) / 60));
    slider.value = hours;
    intervalLabel.textContent = hours === 1 ? '1 hour' : hours + ' hours';

    if (!currentState) {
      document.getElementById('monitored-list').innerHTML = '<div class="empty">No data yet.<br>Click ↻ Check to run the first scan.</div>';
      document.getElementById('results-list').innerHTML = '<div class="empty">No results yet.</div>';
      document.getElementById('last-checked').textContent = 'Never checked';
    } else {
      document.getElementById('last-checked').textContent = 'Last check: ' + formatTime(currentState.lastChecked);
      renderMonitored(currentState.monitoredListings || [], customListings);
      renderResults();
      renderSettings(currentState);
    }

    renderCustomSection(currentState, customListings);
  });
}

function formatTime(ts) {
  if (!ts) return 'Never';
  var d = new Date(ts), now = new Date();
  var diff = Math.floor((now - d) / 60000);
  if (diff < 1) return 'Just now';
  if (diff < 60) return diff + 'm ago';
  if (diff < 1440) return Math.floor(diff / 60) + 'h ' + (diff % 60) + 'm ago';
  return d.toLocaleDateString();
}

function escapeHtml(str) {
  return (str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ---- Monitored listings (hardcoded 3) ----
function renderMonitored(listings, customListings) {
  var el = document.getElementById('monitored-list');
  // Only render the first 3 (hardcoded flip.bg ones)
  var hardcoded = listings.filter(function(l) { return !l.isCustom; });
  if (!hardcoded.length) {
    el.innerHTML = '<div class="empty">No monitored listing data yet.</div>';
    return;
  }
  el.innerHTML = hardcoded.map(renderMonitoredCard).join('');
}

function renderMonitoredCard(l) {
  var availBadge = l.error
    ? '<span class="badge badge-unknown">⚠ Fetch error</span>'
    : l.available === true
      ? '<span class="badge badge-available">✓ IN STOCK</span>'
      : l.available === false
        ? '<span class="badge badge-unavailable">✗ Out of stock</span>'
        : '<span class="badge badge-unknown">? Checking…</span>';

  var priorityBadge = '<span class="badge card-priority priority-' + l.priority.toLowerCase() + '">' + l.priority + '</span>';

  var priceDisplay;
  if (l.priceEUR) {
    var over = l.priceEUR > HARD_MAX;
    var cls = over ? 'over-budget' : l.priceEUR <= TARGET_MAX ? 'great-deal' : '';
    var budgetBadge = over ? '<span class="badge badge-over-budget">Over budget</span>' : '';
    priceDisplay = '<span class="price ' + cls + '">€' + l.priceEUR + '</span> ' + budgetBadge;
  } else {
    priceDisplay = '<span class="price-na">Price unknown</span>';
  }

  var noteEl = l.note ? '<div class="card-note">' + escapeHtml(l.note) + '</div>' : '';
  var errorEl = l.error ? '<div class="card-note error-note">Error: ' + escapeHtml(l.error) + '</div>' : '';
  var borderStyle = l.available === true ? 'border-color:#4caf5055' : '';

  return '<div class="card" style="' + borderStyle + '">' +
    '<div class="card-header">' + priorityBadge +
      '<div class="card-title"><a href="' + escapeHtml(l.url) + '" target="_blank">' + escapeHtml(l.name) + '</a></div>' +
    '</div>' +
    '<div class="card-meta">' + availBadge + priceDisplay + '<span class="badge badge-source">flip.bg</span></div>' +
    noteEl + errorEl +
  '</div>';
}

// ---- Custom listings section ----
function renderCustomSection(state, customListings) {
  var section = document.getElementById('custom-section');
  var list = document.getElementById('custom-list');

  if (!customListings || customListings.length === 0) {
    section.classList.add('hidden');
    return;
  }
  section.classList.remove('hidden');

  // Match stored custom listings with their checked results
  var checkedResults = {};
  if (state && state.monitoredListings) {
    state.monitoredListings.forEach(function(r) {
      if (r.isCustom) checkedResults[r.url] = r;
    });
  }

  list.innerHTML = customListings.map(function(listing) {
    var result = checkedResults[listing.url] || null;
    return renderCustomCard(listing, result);
  }).join('');

  // Bind remove buttons
  list.querySelectorAll('.btn-remove').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var url = btn.dataset.url;
      chrome.runtime.sendMessage({ action: 'removeCustomListing', url: url }, function() {
        loadState();
      });
    });
  });
}

function renderCustomCard(listing, result) {
  var availBadge = !result
    ? '<span class="badge badge-unknown">Not checked yet</span>'
    : result.error
      ? '<span class="badge badge-unknown">⚠ Error</span>'
      : result.available === true
        ? '<span class="badge badge-available">✓ Available</span>'
        : result.available === false
          ? '<span class="badge badge-unavailable">✗ Unavailable</span>'
          : '<span class="badge badge-unknown">? Unknown</span>';

  var priceDisplay = '';
  if (result && result.priceEUR) {
    var over = result.priceEUR > HARD_MAX;
    var cls = over ? 'over-budget' : result.priceEUR <= TARGET_MAX ? 'great-deal' : '';
    priceDisplay = '<span class="price ' + cls + '">€' + result.priceEUR + '</span>';
  }

  var sellerEl = (result && result.sellerInfo)
    ? '<div class="seller-info">' + escapeHtml(result.sellerInfo) + '</div>'
    : '';

  var errorEl = (result && result.error) ? '<div class="card-note error-note">' + escapeHtml(result.error) + '</div>' : '';
  var noteEl = listing.note ? '<div class="card-note">' + escapeHtml(listing.note) + '</div>' : '';

  return '<div class="card custom-card">' +
    '<div class="card-header">' +
      '<div class="card-title"><a href="' + escapeHtml(listing.url) + '" target="_blank">' + escapeHtml(listing.name) + '</a></div>' +
      '<button class="btn-remove" data-url="' + escapeHtml(listing.url) + '" title="Stop monitoring">✕</button>' +
    '</div>' +
    '<div class="card-meta">' + availBadge + priceDisplay + '</div>' +
    sellerEl + noteEl + errorEl +
  '</div>';
}

// ---- Search results ----
function renderResults() {
  if (!currentState) return;
  var el = document.getElementById('results-list');
  var sourceFilter = document.getElementById('filter-source').value;
  var priceFilter = parseInt(document.getElementById('filter-price').value) || Infinity;

  var items = (currentState.searchResults || []).filter(function(r) {
    if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
    if (r.priceEUR && r.priceEUR > priceFilter) return false;
    return true;
  });

  var usNotice = document.getElementById('us-ebay-notice');
  if (currentState.usEbayActive) {
    var deadline = new Date(currentState.usEbayDeadline);
    var daysLeft = Math.ceil((deadline - Date.now()) / 86400000);
    usNotice.textContent = '🇺🇸 eBay US active — ' + daysLeft + ' days left until ' + deadline.toLocaleDateString() + '. For friend import only.';
    usNotice.classList.remove('hidden');
  } else {
    usNotice.classList.add('hidden');
  }

  if (!items.length) {
    el.innerHTML = '<div class="empty">No results yet.<br>Click ↻ Check or adjust filters.</div>';
    return;
  }
  el.innerHTML = items.map(renderResultCard).join('');
}

function renderResultCard(r) {
  var isOverBudget = r.priceEUR && r.priceEUR > HARD_MAX;
  var isGreatDeal  = r.priceEUR && r.priceEUR <= TARGET_MAX;
  var isUSEbay = r.source === 'ebay-us';

  var priceCls = isOverBudget ? 'over-budget' : isGreatDeal ? 'great-deal' : '';
  var priceDisplay = r.priceEUR
    ? '<span class="price ' + priceCls + '">€' + r.priceEUR + '</span>'
    : '<span class="price-na">Price N/A</span>';

  var sourceBadge = '<span class="badge badge-' + (isUSEbay ? 'us' : 'source') + '">' + escapeHtml(r.sourceLabel || r.source) + (isUSEbay ? ' 🇺🇸' : '') + '</span>';
  var dealBadge = isGreatDeal ? '<span class="badge badge-great-deal">🔥 Great deal</span>' : '';
  var overBudgetBadge = isOverBudget ? '<span class="badge badge-over-budget">⚠ Over €' + HARD_MAX + '</span>' : '';
  var availBadge = r.available === true ? '<span class="badge badge-available">Listed</span>' : '<span class="badge badge-unknown">Verify</span>';
  var conditionEl = r.condition ? '<span class="condition">' + escapeHtml(r.condition) + '</span>' : '';
  var sellerEl = r.sellerInfo ? '<div class="seller-info">' + escapeHtml(r.sellerInfo) + '</div>' : '';

  return '<div class="card" style="' + (isOverBudget ? 'opacity:0.75' : isGreatDeal ? 'border-color:#4caf5055' : '') + '">' +
    '<div class="card-header"><div class="card-title"><a href="' + escapeHtml(r.url) + '" target="_blank">' + escapeHtml(r.name) + '</a></div></div>' +
    '<div class="card-meta">' + priceDisplay + dealBadge + overBudgetBadge + availBadge + sourceBadge + conditionEl + '</div>' +
    sellerEl +
  '</div>';
}

function renderSettings(state) {
  var ratesEl = document.getElementById('rates-info');
  if (state.rates) {
    ratesEl.innerHTML =
      '€1 = $' + (state.rates.USD ? state.rates.USD.toFixed(3) : 'N/A') + ' (USD)<br>' +
      '€1 = £' + (state.rates.GBP ? state.rates.GBP.toFixed(3) : 'N/A') + ' (GBP)<br>' +
      '€1 = 1.956 лв (BGN — fixed peg)';
  }
  var usEl = document.getElementById('us-ebay-status');
  if (state.usEbayActive) {
    var deadline = new Date(state.usEbayDeadline);
    var daysLeft = Math.ceil((deadline - Date.now()) / 86400000);
    usEl.innerHTML = '<span style="color:var(--green)">✓ Active</span> — ' + daysLeft + ' days left (until ' + deadline.toLocaleDateString() + ')';
  } else {
    usEl.innerHTML = '<span style="color:var(--text-dim)">✗ Disabled</span> — Past July 22, 2026';
  }
}

// ---- Init ----
function init() {
  loadState();
  // Auto-check if no data or last check was > 30 min ago
  chrome.storage.local.get('state', function(data) {
    var state = data.state;
    var stale = !state || (Date.now() - (state.lastChecked || 0)) > 30 * 60 * 1000;
    if (stale) setTimeout(function() { btnCheck.click(); }, 400);
  });
}

init();

// Live-update when background check completes while popup is open
chrome.storage.onChanged.addListener(function(changes) {
  if (changes.state || changes.customListings) {
    loadState();
  }
});
