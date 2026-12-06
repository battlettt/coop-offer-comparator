/* Toolbar popup for Co-op Offer Comparator WaterlooWorks extension.
   Lists saved postings ranked by monthly take-home pay, shows rent swing to flip
   the winner, and supports one-click JSON export or Open in Comparator. */
(function () {
  'use strict';

  var STORAGE_KEY = 'ww_coc_saved_offers';
  var COMPARATOR_URL = 'https://battlettt.github.io/coop-offer-comparator/';
  var CORE = window.CoopCore;
  var savedEntries = [];
  var armedClear = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function setStatus(msg) {
    var el = document.getElementById('status');
    if (el) el.textContent = msg;
  }

  function loadSaved(cb) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get([STORAGE_KEY], function (res) {
        cb(Array.isArray(res && res[STORAGE_KEY]) ? res[STORAGE_KEY] : []);
      });
    } else {
      cb([]);
    }
  }

  function saveSaved(list, cb) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      var payload = {};
      payload[STORAGE_KEY] = list;
      chrome.storage.local.set(payload, function () { if (cb) cb(); });
    } else if (cb) {
      cb();
    }
  }

  function uniqueRawOffers(entries) {
    var seen = {};
    return entries.map(function (entry, idx) {
      var src = entry && entry.offer ? entry.offer : {};
      var copy = {};
      Object.keys(src).forEach(function (k) { copy[k] = src[k]; });
      var base = String(copy.label || ('Posting ' + (idx + 1))).trim();
      var candidate = base;
      var n = 2;
      while (seen[candidate.toLowerCase()]) {
        candidate = base + ' (' + n + ')';
        n++;
      }
      seen[candidate.toLowerCase()] = true;
      copy.label = candidate;
      return copy;
    });
  }

  function render() {
    var countEl = document.getElementById('count-badge');
    var contentEl = document.getElementById('content');
    var exportBtn = document.getElementById('export-json');
    var copyBtn = document.getElementById('copy-share');
    var clearBtn = document.getElementById('clear-all');

    countEl.textContent = savedEntries.length + ' saved';
    exportBtn.disabled = savedEntries.length === 0;
    copyBtn.disabled = savedEntries.length === 0;
    clearBtn.disabled = savedEntries.length === 0;
    clearBtn.textContent = armedClear ? 'Confirm clear?' : 'Clear';

    if (!savedEntries.length) {
      contentEl.innerHTML =
        '<div class="empty">' +
          '<p><strong>No WaterlooWorks postings saved yet.</strong></p>' +
          '<p>Open any job posting on <code>waterlooworks.uwaterloo.ca</code>, review the take-home estimate drawer, and click <strong>Save to Compare</strong>.</p>' +
          '<p>Saved postings are ranked here by estimated monthly take-home pay and can be exported to JSON or opened in the full web comparator.</p>' +
        '</div>';
      return;
    }

    var rawList = uniqueRawOffers(savedEntries);
    var v = CORE.validate(rawList);
    var hasErr = v.issues.some(function (i) { return i.level === 'error'; });
    if (hasErr || !v.offers.length) {
      contentEl.innerHTML = '<div class="empty"><p>Some saved postings are missing required pay or cost fields. Open them in the web comparator to review.</p></div>';
      return;
    }

    var cmp = CORE.compare(v.offers);
    var flip = CORE.winnerFlipRentSwing(v.offers, cmp);

    var itemsHtml = cmp.ranking.map(function (row) {
      var r = cmp.results[row.index];
      var isTop = row.rank === 1;
      var gapText = isTop
        ? (cmp.ranking.length > 1 ? 'Highest take-home' : 'Only saved offer')
        : ('-' + CORE.money(row.gap_to_best_month) + '/mo vs #1');
      return (
        '<li class="item' + (isTop ? ' top' : '') + '">' +
          '<span class="rank">#' + row.rank + '</span>' +
          '<div>' +
            '<p class="title">' + esc(r.label) + (row.about_tied ? '<span class="tied">about tied</span>' : '') + '</p>' +
            '<div class="meta">' + esc(r.city) + ', ' + esc(r.province) + ' · ' + r.term_weeks + 'w · ' + esc(r.arrangement) + ' · ' + esc(gapText) + '</div>' +
          '</div>' +
          '<div class="money">' +
            '<span class="mo' + (r.takehome_month < 0 ? ' neg' : '') + '">' + CORE.money(r.takehome_month) + '/mo</span>' +
            '<span class="term">' + CORE.money(r.takehome_term) + ' term</span>' +
            '<button type="button" class="rm" data-remove-idx="' + row.index + '" aria-label="Remove ' + esc(r.label) + '">Remove</button>' +
          '</div>' +
        '</li>'
      );
    }).join('');

    var calloutHtml = '';
    if (flip) {
      var beLine = cmp.breakeven.length ? '<p><strong>Break-even:</strong> ' + esc(cmp.breakeven[0].text) + '</p>' : '';
      calloutHtml =
        '<div class="callout">' +
          '<p><strong>Rent flip:</strong> ' + esc(flip.summary) + '</p>' +
          beLine +
        '</div>';
    }

    contentEl.innerHTML = '<ul class="list">' + itemsHtml + '</ul>' + calloutHtml;

    contentEl.querySelectorAll('[data-remove-idx]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = parseInt(btn.getAttribute('data-remove-idx'), 10);
        if (!isNaN(idx) && idx >= 0 && idx < savedEntries.length) {
          savedEntries.splice(idx, 1);
          armedClear = false;
          saveSaved(savedEntries, function () {
            setStatus('Removed posting.');
            render();
          });
        }
      });
    });
  }

  function currentComparatorUrl() {
    if (!savedEntries.length) return COMPARATOR_URL;
    return CORE.buildShareUrl(COMPARATOR_URL, uniqueRawOffers(savedEntries));
  }

  document.getElementById('open-comparator').addEventListener('click', function () {
    var url = currentComparatorUrl();
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url: url });
    } else {
      window.open(url, '_blank', 'noopener');
    }
  });

  document.getElementById('export-json').addEventListener('click', function () {
    if (!savedEntries.length) return;
    var doc = {
      _note: 'Exported from Co-op Offer Comparator for WaterlooWorks. All figures are estimates.',
      offers: uniqueRawOffers(savedEntries)
    };
    var blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
    var objUrl = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = objUrl;
    a.download = 'waterlooworks-offers.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(objUrl); }, 1000);
    setStatus('Exported waterlooworks-offers.json (' + savedEntries.length + ' offers).');
  });

  document.getElementById('copy-share').addEventListener('click', function () {
    if (!savedEntries.length) return;
    var url = currentComparatorUrl();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        setStatus('Copied shareable comparison link.');
      }, function () {
        setStatus('Could not access clipboard.');
      });
    } else {
      setStatus('Clipboard not available.');
    }
  });

  document.getElementById('clear-all').addEventListener('click', function () {
    if (!savedEntries.length) return;
    if (!armedClear) {
      armedClear = true;
      render();
      return;
    }
    savedEntries = [];
    armedClear = false;
    saveSaved([], function () {
      setStatus('Cleared all saved postings.');
      render();
    });
  });

  loadSaved(function (list) {
    savedEntries = list;
    render();
  });
})();
