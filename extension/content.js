/* Content script for WaterlooWorks (https://waterlooworks.uwaterloo.ca/*).
   Injects a compact Take-Home Estimate Badge & Drawer on job posting pages,
   and inline take-home ranking badges on Co-op Rankings pages.
   Uses CoopCore (engine.js) and WWExtractors (extractors.js). Zero network calls. */
(function () {
  'use strict';

  var STORAGE_KEY = 'ww_coc_saved_offers';
  var COMPARATOR_URL = 'https://battlettt.github.io/coop-offer-comparator/';
  var CORE = window.CoopCore;
  var EXT = window.WWExtractors;
  if (!CORE || !EXT) return;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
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

  function uniqueOfferList(rawOffers) {
    var seen = {};
    return rawOffers.map(function (o, idx) {
      var copy = {};
      Object.keys(o).forEach(function (k) { copy[k] = o[k]; });
      var base = String(copy.label || ('Offer ' + (idx + 1))).trim();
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

  function renderPostingOverlay() {
    if (document.getElementById('ww-coc-root')) return;

    var extracted = EXT.extractPostingFromDocument(document, window.location.href);
    var presetCity = extracted.preset_city;
    var nearbyKey = String(extracted.nearby_preset_city || 'Waterloo').toLowerCase();
    var nearby = EXT.PRESET_CITIES[nearbyKey] || EXT.PRESET_CITIES.waterloo;

    var state = {
      open: false,
      label: extracted.label,
      city: extracted.city,
      province: extracted.province,
      pay_style: extracted.compensation ? extracted.compensation.pay_style : 'hourly',
      hourly_rate: extracted.compensation && extracted.compensation.hourly_rate != null ? String(extracted.compensation.hourly_rate) : '',
      hours_per_week: String(extracted.hours_per_week || 40),
      annual_salary: extracted.compensation && extracted.compensation.annual_salary != null ? String(Math.round(extracted.compensation.annual_salary * 100) / 100) : '',
      term_weeks: String(extracted.term_weeks || 16),
      arrangement: extracted.arrangement || 'onsite',
      rent_per_month: presetCity ? '' : String(nearby.rent),
      rent_is_preset: !!presetCity,
      transit_pass_per_month: extracted.arrangement === 'remote' ? '0' : (presetCity ? '' : String(nearby.transit)),
      transit_is_preset: !!presetCity && extracted.arrangement !== 'remote',
      savedOffers: [],
      statusMsg: ''
    };

    var root = document.createElement('aside');
    root.id = 'ww-coc-root';
    root.setAttribute('aria-label', 'Co-op Offer Comparator take-home estimate');
    document.body.appendChild(root);

    function currentRawOffer() {
      var overrides = {
        label: state.label,
        city: state.city,
        province: state.province,
        pay_style: state.pay_style,
        term_weeks: Number(state.term_weeks) || 16,
        arrangement: state.arrangement,
        commute_mode: state.arrangement === 'remote' ? 'none' : 'transit'
      };
      if (state.pay_style === 'hourly') {
        overrides.hourly_rate = state.hourly_rate !== '' ? Number(state.hourly_rate) : null;
        overrides.hours_per_week = Number(state.hours_per_week) || 40;
      } else {
        overrides.annual_salary = state.annual_salary !== '' ? Number(state.annual_salary) : null;
      }
      if (!state.rent_is_preset && state.rent_per_month !== '') {
        overrides.rent_per_month = Number(state.rent_per_month);
      }
      if (overrides.commute_mode === 'transit' && !state.transit_is_preset && state.transit_pass_per_month !== '') {
        overrides.transit_pass_per_month = Number(state.transit_pass_per_month);
      }
      return EXT.buildOfferFromExtraction(extracted, overrides);
    }

    function evaluateCurrent() {
      var raw = currentRawOffer();
      var v = CORE.validate([raw]);
      var errs = v.issues.filter(function (i) { return i.level === 'error'; });
      if (errs.length || !v.offers.length) {
        return { raw: raw, offer: null, result: null, errors: errs };
      }
      return { raw: raw, offer: v.offers[0], result: CORE.computeOffer(v.offers[0]), errors: [] };
    }

    function isCurrentSaved() {
      return state.savedOffers.some(function (item) {
        if (extracted.jobId && item.jobId === extracted.jobId) return true;
        return item.offer && item.offer.label === state.label;
      });
    }

    function renderComparisonSection() {
      var validSaved = [];
      state.savedOffers.forEach(function (entry) {
        if (entry && entry.offer) validSaved.push(entry.offer);
      });
      if (validSaved.length < 2) {
        if (validSaved.length === 1) {
          return '<div class="ww-coc-compare-box"><p class="ww-coc-compare-title">Saved to Compare (1 posting)</p>' +
            '<p class="ww-coc-disclaimer">Save one more WaterlooWorks posting to rank them side-by-side and see what rent swing flips the winner.</p></div>';
        }
        return '';
      }
      var prepared = uniqueOfferList(validSaved);
      var v = CORE.validate(prepared);
      var hasErr = v.issues.some(function (i) { return i.level === 'error'; });
      if (hasErr || v.offers.length < 2) return '';
      var cmp = CORE.compare(v.offers);
      var flip = CORE.winnerFlipRentSwing(v.offers, cmp);
      var rowsHtml = cmp.ranking.map(function (row) {
        var r = cmp.results[row.index];
        return '<tr><td>#' + row.rank + '</td><td>' + esc(r.label) + '</td><td>' + CORE.money(r.takehome_month) + '/mo</td></tr>';
      }).join('');
      return '<div class="ww-coc-compare-box">' +
        '<p class="ww-coc-compare-title">Saved WaterlooWorks Postings (' + v.offers.length + ')</p>' +
        '<table class="ww-coc-table"><thead><tr><th>#</th><th>Posting</th><th>Take-home</th></tr></thead><tbody>' +
        rowsHtml + '</tbody></table>' +
        (flip ? '<div class="ww-coc-flip">' + esc(flip.summary) + '</div>' : '') +
        '</div>';
    }

    function render() {
      var evalRes = evaluateCurrent();
      var res = evalRes.result;
      root.className = state.open ? 'ww-coc-open' : '';

      if (!state.open) {
        var badgeVal = res ? ('Est. ' + CORE.money(res.takehome_month) + '/mo') : 'Estimate take-home';
        var badgeMeta = state.city + ' · ' + state.term_weeks + 'w';
        root.innerHTML =
          '<button type="button" class="ww-coc-badge" id="ww-coc-toggle" aria-expanded="false">' +
            '<span class="ww-coc-badge-dot" aria-hidden="true"></span>' +
            '<span class="ww-coc-badge-val">' + esc(badgeVal) + '</span>' +
            '<span class="ww-coc-badge-meta">' + esc(badgeMeta) + ' · Details</span>' +
          '</button>';
        document.getElementById('ww-coc-toggle').addEventListener('click', function () {
          state.open = true;
          render();
        });
        return;
      }

      var presetForCity = CORE.findPreset(state.city)[1];
      var rentDisplay = state.rent_is_preset && presetForCity ? String(presetForCity.rent_per_month) : state.rent_per_month;
      var transitDisplay = state.transit_is_preset && presetForCity ? String(presetForCity.transit_pass_per_month) : state.transit_pass_per_month;

      var notes = [];
      if (extracted.compensation && extracted.compensation.currency === 'USD') {
        notes.push('Posting mentions USD; Canadian 2026 tax brackets are applied to the raw figure.');
      }
      if (extracted.compensation && extracted.compensation.range) {
        notes.push('Pay range detected (' + extracted.compensation.raw_match + '); using midpoint.');
      }
      if (!extracted.compensation && !res) {
        notes.push('No pay rate found on this posting. Enter an hourly rate or salary below.');
      }

      var kpiHtml = '';
      var tableHtml = '';
      if (res) {
        var negClass = res.takehome_month < 0 ? ' ww-coc-neg' : ' ww-coc-accent';
        kpiHtml =
          '<div class="ww-coc-kpis">' +
            '<div class="ww-coc-kpi"><span class="ww-coc-kpi-label">Est. take-home / month</span><span class="ww-coc-kpi-val' + negClass + '">' + CORE.money(res.takehome_month) + '</span></div>' +
            '<div class="ww-coc-kpi"><span class="ww-coc-kpi-label">Whole term (' + res.term_weeks + 'w)</span><span class="ww-coc-kpi-val">' + CORE.money(res.takehome_term) + '</span></div>' +
          '</div>';
        tableHtml =
          '<table class="ww-coc-table"><tbody>' +
            '<tr><th>Gross pay / month</th><td>' + CORE.money(res.gross_month) + '</td></tr>' +
            '<tr><th>Federal + ' + esc(res.province) + ' tax / mo</th><td>-' + CORE.money((res.federal_tax + res.provincial_tax) / res.term_months) + '</td></tr>' +
            '<tr><th>' + esc(res.pension_name) + ' + EI' + (res.qpip > 0 ? ' + QPIP' : '') + ' / mo</th><td>-' + CORE.money((res.pension + res.ei + res.qpip) / res.term_months) + '</td></tr>' +
            '<tr><th>Est. net pay / month</th><td>' + CORE.money(res.net_month) + '</td></tr>' +
            '<tr><th>Rent + commute / month</th><td>-' + CORE.money(res.living_month) + '</td></tr>' +
            (res.lump_net > 0 ? '<tr><th>Lump sums after tax (term)</th><td>+' + CORE.money(res.lump_net) + '</td></tr>' : '') +
            '<tr class="ww-coc-total"><th>Est. take-home / month</th><td>' + CORE.money(res.takehome_month) + '</td></tr>' +
          '</tbody></table>';
      } else if (evalRes.errors.length) {
        kpiHtml = '<div class="ww-coc-error">' + esc(evalRes.errors[0].message) + '</div>';
      }

      var savedAlready = isCurrentSaved();
      var presetBtns = ['Toronto', 'Waterloo', 'Ottawa', 'Vancouver', 'Montreal', 'Calgary'].map(function (c) {
        return '<button type="button" class="ww-coc-chip" data-ww-preset="' + c + '">' + c + '</button>';
      }).join('');

      root.innerHTML =
        '<div class="ww-coc-drawer">' +
          '<div class="ww-coc-header">' +
            '<h2 class="ww-coc-header-title" title="' + esc(state.label) + '">' + esc(state.label) + '</h2>' +
            '<button type="button" class="ww-coc-close" id="ww-coc-close">Hide</button>' +
          '</div>' +
          '<div class="ww-coc-body">' +
            (notes.length ? '<div class="ww-coc-note">' + esc(notes.join(' ')) + '</div>' : '') +
            kpiHtml +
            tableHtml +
            '<div class="ww-coc-form">' +
              '<div class="ww-coc-grid">' +
                '<div class="ww-coc-field"><label for="ww-pay-style">Pay type</label>' +
                  '<select id="ww-pay-style"><option value="hourly"' + (state.pay_style === 'hourly' ? ' selected' : '') + '>Hourly</option>' +
                  '<option value="salary"' + (state.pay_style === 'salary' ? ' selected' : '') + '>Annual salary</option></select></div>' +
                (state.pay_style === 'hourly'
                  ? '<div class="ww-coc-field"><label for="ww-rate">Hourly rate ($)</label><input id="ww-rate" type="number" step="0.25" min="0" value="' + esc(state.hourly_rate) + '"></div>'
                  : '<div class="ww-coc-field"><label for="ww-salary">Annual salary ($)</label><input id="ww-salary" type="number" step="500" min="0" value="' + esc(state.annual_salary) + '"></div>') +
              '</div>' +
              '<div class="ww-coc-grid">' +
                (state.pay_style === 'hourly'
                  ? '<div class="ww-coc-field"><label for="ww-hours">Hours / week</label><input id="ww-hours" type="number" step="0.5" min="1" max="80" value="' + esc(state.hours_per_week) + '"></div>'
                  : '<div class="ww-coc-field"><label for="ww-city">City</label><input id="ww-city" type="text" value="' + esc(state.city) + '"></div>') +
                '<div class="ww-coc-field"><label for="ww-weeks">Term (weeks)</label><input id="ww-weeks" type="number" step="1" min="1" max="52" value="' + esc(state.term_weeks) + '"></div>' +
              '</div>' +
              '<div class="ww-coc-grid">' +
                '<div class="ww-coc-field"><label for="ww-prov">Province</label>' +
                  '<select id="ww-prov">' +
                    ['Ontario', 'British Columbia', 'Quebec', 'Alberta'].map(function (p) {
                      return '<option' + (state.province === p ? ' selected' : '') + '>' + p + '</option>';
                    }).join('') +
                  '</select></div>' +
                '<div class="ww-coc-field"><label for="ww-arr">Arrangement</label>' +
                  '<select id="ww-arr">' +
                    ['onsite', 'hybrid', 'remote'].map(function (a) {
                      return '<option value="' + a + '"' + (state.arrangement === a ? ' selected' : '') + '>' + a + '</option>';
                    }).join('') +
                  '</select></div>' +
              '</div>' +
              '<div class="ww-coc-grid">' +
                '<div class="ww-coc-field"><label for="ww-rent">Rent / month ($)</label><input id="ww-rent" type="number" step="25" min="0" value="' + esc(rentDisplay) + '"></div>' +
                '<div class="ww-coc-field"><label for="ww-transit">Transit / month ($)</label><input id="ww-transit" type="number" step="5" min="0" value="' + esc(state.arrangement === 'remote' ? '0' : transitDisplay) + '"' + (state.arrangement === 'remote' ? ' disabled' : '') + '></div>' +
              '</div>' +
              '<div class="ww-coc-presets">' + presetBtns + '</div>' +
            '</div>' +
            '<div class="ww-coc-actions">' +
              '<button type="button" class="ww-coc-btn" id="ww-save-btn"' + (res ? '' : ' disabled') + '>' + (savedAlready ? 'Update Saved Offer' : 'Save to Compare') + '</button>' +
              '<button type="button" class="ww-coc-btn ww-coc-secondary" id="ww-open-web">Open Comparator</button>' +
            '</div>' +
            (state.statusMsg ? '<div class="ww-coc-note">' + esc(state.statusMsg) + '</div>' : '') +
            renderComparisonSection() +
            '<p class="ww-coc-disclaimer">Estimates only (simplified 2026 tax, CPP/QPP, EI, QPIP; rough city rent/transit figures). Runs 100% locally with zero network calls.</p>' +
          '</div>' +
        '</div>';

      document.getElementById('ww-coc-close').addEventListener('click', function () {
        state.open = false;
        render();
      });

      document.getElementById('ww-pay-style').addEventListener('change', function (e) {
        state.pay_style = e.target.value;
        render();
      });

      var rateEl = document.getElementById('ww-rate');
      if (rateEl) rateEl.addEventListener('change', function (e) { state.hourly_rate = e.target.value; render(); });
      var salEl = document.getElementById('ww-salary');
      if (salEl) salEl.addEventListener('change', function (e) { state.annual_salary = e.target.value; render(); });
      var hrsEl = document.getElementById('ww-hours');
      if (hrsEl) hrsEl.addEventListener('change', function (e) { state.hours_per_week = e.target.value; render(); });
      var cityEl = document.getElementById('ww-city');
      if (cityEl) cityEl.addEventListener('change', function (e) { state.city = e.target.value; render(); });
      document.getElementById('ww-weeks').addEventListener('change', function (e) { state.term_weeks = e.target.value; render(); });
      document.getElementById('ww-prov').addEventListener('change', function (e) { state.province = e.target.value; render(); });
      document.getElementById('ww-arr').addEventListener('change', function (e) {
        state.arrangement = e.target.value;
        render();
      });
      document.getElementById('ww-rent').addEventListener('change', function (e) {
        state.rent_per_month = e.target.value;
        state.rent_is_preset = false;
        render();
      });
      document.getElementById('ww-transit').addEventListener('change', function (e) {
        state.transit_pass_per_month = e.target.value;
        state.transit_is_preset = false;
        render();
      });

      root.querySelectorAll('[data-ww-preset]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var cName = btn.getAttribute('data-ww-preset');
          var p = CORE.PRESETS.cities[cName];
          if (!p) return;
          state.city = cName;
          state.province = p.province;
          state.rent_is_preset = true;
          state.rent_per_month = '';
          state.transit_is_preset = state.arrangement !== 'remote';
          state.transit_pass_per_month = '';
          render();
        });
      });

      document.getElementById('ww-save-btn').addEventListener('click', function () {
        var check = evaluateCurrent();
        if (!check.result) return;
        loadSaved(function (existing) {
          var entry = {
            jobId: extracted.jobId,
            url: window.location.href,
            savedAt: new Date().toISOString(),
            offer: check.raw
          };
          var idx = -1;
          for (var i = 0; i < existing.length; i++) {
            if ((extracted.jobId && existing[i].jobId === extracted.jobId) ||
                (existing[i].offer && existing[i].offer.label === check.raw.label)) {
              idx = i;
              break;
            }
          }
          if (idx >= 0) existing[idx] = entry;
          else existing.push(entry);
          saveSaved(existing, function () {
            state.savedOffers = existing;
            state.statusMsg = 'Saved to Compare (' + existing.length + ' saved).';
            render();
          });
        });
      });

      document.getElementById('ww-open-web').addEventListener('click', function () {
        var list = state.savedOffers.map(function (s) { return s.offer; }).filter(Boolean);
        var cur = evaluateCurrent();
        if (cur.result && !isCurrentSaved()) list.push(cur.raw);
        var url = list.length ? CORE.buildShareUrl(COMPARATOR_URL, uniqueOfferList(list)) : COMPARATOR_URL;
        window.open(url, '_blank', 'noopener');
      });
    }

    loadSaved(function (saved) {
      state.savedOffers = saved;
      render();
    });
  }

  function renderRankingsOverlay() {
    var rows = EXT.extractRankingRows(document);
    if (!rows.length) return;

    loadSaved(function (saved) {
      var byJobId = {};
      var byTitle = {};
      saved.forEach(function (entry) {
        if (!entry || !entry.offer) return;
        if (entry.jobId) byJobId[String(entry.jobId)] = entry.offer;
        if (entry.offer.label) byTitle[entry.offer.label.toLowerCase()] = entry.offer;
      });

      var matched = [];
      rows.forEach(function (row) {
        var rawOffer = null;
        if (row.jobId && byJobId[row.jobId]) {
          rawOffer = byJobId[row.jobId];
        } else if (row.organization && row.title) {
          var key = (row.organization + ' - ' + row.title).toLowerCase();
          Object.keys(byTitle).forEach(function (k) {
            if (!rawOffer && k.indexOf(key) === 0) rawOffer = byTitle[k];
          });
        }
        if (!rawOffer && row.compensation) {
          rawOffer = EXT.buildOfferFromExtraction({
            label: (row.organization ? row.organization + ' - ' : '') + row.title + (row.jobId ? ' (#' + row.jobId + ')' : ''),
            city: row.location ? row.location.city : 'Waterloo',
            province: row.location ? row.location.province : 'Ontario',
            preset_city: row.location ? row.location.preset_city : 'Waterloo',
            nearby_preset_city: row.location ? row.location.nearby_preset_city : 'Waterloo',
            compensation: row.compensation,
            hours_per_week: 40,
            term_weeks: row.term_weeks || 16,
            arrangement: row.location && row.location.is_remote_location ? 'remote' : 'onsite'
          });
        }
        if (rawOffer) matched.push({ row: row, rawOffer: rawOffer });
      });

      if (!matched.length) return;
      var prepared = uniqueOfferList(matched.map(function (m) { return m.rawOffer; }));
      var v = CORE.validate(prepared);
      if (v.issues.some(function (i) { return i.level === 'error'; }) || !v.offers.length) return;
      var cmp = CORE.compare(v.offers);
      var flip = CORE.winnerFlipRentSwing(v.offers, cmp);

      var rankByIndex = {};
      cmp.ranking.forEach(function (r) { rankByIndex[r.index] = r; });

      matched.forEach(function (m, idx) {
        var tr = m.row.rowElement;
        if (!tr || tr.querySelector('.ww-coc-pill')) return;
        var res = cmp.results[idx];
        var rk = rankByIndex[idx];
        var targetCell = tr.querySelector('td:nth-child(2)') || tr.querySelector('td');
        if (!targetCell) return;
        var pill = document.createElement('span');
        pill.className = 'ww-coc-pill' + (rk.rank === 1 ? ' ww-coc-pill-top' : '');
        pill.textContent = 'Est. ' + CORE.money(res.takehome_month) + '/mo (#' + rk.rank + ')';
        pill.title = rk.verdict + ' (Estimate only)';
        targetCell.appendChild(pill);
      });

      var existingBanner = document.querySelector('.ww-coc-ranking-banner');
      if (existingBanner) existingBanner.remove();
      var table = matched[0].row.rowElement && matched[0].row.rowElement.closest('table');
      if (!table || !table.parentNode) return;

      var banner = document.createElement('section');
      banner.className = 'ww-coc-ranking-banner';
      banner.setAttribute('aria-label', 'Co-op Offer Comparator ranking summary');
      var top = cmp.ranking[0];
      var topRes = cmp.results[top.index];
      banner.innerHTML =
        '<h3>Co-op Offer Comparator: ' + matched.length + ' matched ranking' + (matched.length === 1 ? '' : 's') + ' (estimates)</h3>' +
        '<p style="margin:0 0 4px"><strong>#1 by take-home:</strong> ' + esc(topRes.label) + ' at <strong>' + CORE.money(topRes.takehome_month) + '/month</strong> (' + CORE.money(topRes.takehome_term) + ' whole term).</p>' +
        (flip ? '<p style="margin:0 0 4px">' + esc(flip.summary) + '</p>' : '') +
        '<p class="ww-coc-disclaimer">Estimates only: simplified 2026 Canadian tax brackets, CPP/QPP, EI, QPIP, plus your rent/transit assumptions.</p>';
      table.parentNode.insertBefore(banner, table);
    });
  }

  function boot() {
    var pageType = EXT.detectPageType(document, window.location.href);
    if (pageType === 'posting') renderPostingOverlay();
    else if (pageType === 'rankings') renderRankingsOverlay();
  }

  boot();

  // Handle SPA route updates inside WaterlooWorks without duplicate overlays
  var timer = null;
  var observer = new MutationObserver(function () {
    if (timer) clearTimeout(timer);
    timer = setTimeout(boot, 400);
  });
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
