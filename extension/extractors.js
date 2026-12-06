/* WaterlooWorks DOM and compensation/location extractors for coop-offer-comparator.
   Pure vanilla JS, zero dependencies, zero network calls.
   Runs both inside the Chrome MV3 content script and under Node for unit tests. */
(function (root) {
  'use strict';

  var PRESET_CITIES = {
    'toronto': { city: 'Toronto', province: 'Ontario', rent: 2450, transit: 160 },
    'waterloo': { city: 'Waterloo', province: 'Ontario', rent: 1900, transit: 100 },
    'ottawa': { city: 'Ottawa', province: 'Ontario', rent: 2050, transit: 136 },
    'vancouver': { city: 'Vancouver', province: 'British Columbia', rent: 2700, transit: 110 },
    'montreal': { city: 'Montreal', province: 'Quebec', rent: 1750, transit: 104 },
    'montréal': { city: 'Montreal', province: 'Quebec', rent: 1750, transit: 104 },
    'calgary': { city: 'Calgary', province: 'Alberta', rent: 1750, transit: 118 }
  };

  /* Additional common Canadian co-op cities mapped to province and nearest preset
     for initial editable rent/transit planning defaults. */
  var KNOWN_CITIES = {
    'kitchener-waterloo': { city: 'Waterloo', province: 'Ontario', preset: 'Waterloo', exactPreset: true },
    'kitchener/waterloo': { city: 'Waterloo', province: 'Ontario', preset: 'Waterloo', exactPreset: true },
    'waterloo region': { city: 'Waterloo', province: 'Ontario', preset: 'Waterloo', exactPreset: true },
    'kitchener': { city: 'Kitchener', province: 'Ontario', preset: 'Waterloo' },
    'cambridge': { city: 'Cambridge', province: 'Ontario', preset: 'Waterloo' },
    'guelph': { city: 'Guelph', province: 'Ontario', preset: 'Waterloo' },
    'hamilton': { city: 'Hamilton', province: 'Ontario', preset: 'Waterloo' },
    'london': { city: 'London', province: 'Ontario', preset: 'Waterloo' },
    'markham': { city: 'Markham', province: 'Ontario', preset: 'Toronto' },
    'mississauga': { city: 'Mississauga', province: 'Ontario', preset: 'Toronto' },
    'brampton': { city: 'Brampton', province: 'Ontario', preset: 'Toronto' },
    'oakville': { city: 'Oakville', province: 'Ontario', preset: 'Toronto' },
    'burlington': { city: 'Burlington', province: 'Ontario', preset: 'Toronto' },
    'vaughan': { city: 'Vaughan', province: 'Ontario', preset: 'Toronto' },
    'richmond hill': { city: 'Richmond Hill', province: 'Ontario', preset: 'Toronto' },
    'north york': { city: 'North York', province: 'Ontario', preset: 'Toronto' },
    'scarborough': { city: 'Scarborough', province: 'Ontario', preset: 'Toronto' },
    'etobicoke': { city: 'Etobicoke', province: 'Ontario', preset: 'Toronto' },
    'thornhill': { city: 'Thornhill', province: 'Ontario', preset: 'Toronto' },
    'greater toronto area': { city: 'Toronto', province: 'Ontario', preset: 'Toronto', exactPreset: true },
    'gta': { city: 'Toronto', province: 'Ontario', preset: 'Toronto', exactPreset: true },
    'kanata': { city: 'Kanata', province: 'Ontario', preset: 'Ottawa' },
    'nepean': { city: 'Nepean', province: 'Ontario', preset: 'Ottawa' },
    'kingston': { city: 'Kingston', province: 'Ontario', preset: 'Ottawa' },
    'oshawa': { city: 'Oshawa', province: 'Ontario', preset: 'Toronto' },
    'milton': { city: 'Milton', province: 'Ontario', preset: 'Toronto' },
    'burnaby': { city: 'Burnaby', province: 'British Columbia', preset: 'Vancouver' },
    'richmond': { city: 'Richmond', province: 'British Columbia', preset: 'Vancouver' },
    'surrey': { city: 'Surrey', province: 'British Columbia', preset: 'Vancouver' },
    'victoria': { city: 'Victoria', province: 'British Columbia', preset: 'Vancouver' },
    'north vancouver': { city: 'North Vancouver', province: 'British Columbia', preset: 'Vancouver' },
    'new westminster': { city: 'New Westminster', province: 'British Columbia', preset: 'Vancouver' },
    'kelowna': { city: 'Kelowna', province: 'British Columbia', preset: 'Vancouver' },
    'coquitlam': { city: 'Coquitlam', province: 'British Columbia', preset: 'Vancouver' },
    'laval': { city: 'Laval', province: 'Quebec', preset: 'Montreal' },
    'longueuil': { city: 'Longueuil', province: 'Quebec', preset: 'Montreal' },
    'quebec city': { city: 'Quebec City', province: 'Quebec', preset: 'Montreal' },
    'québec city': { city: 'Quebec City', province: 'Quebec', preset: 'Montreal' },
    'gatineau': { city: 'Gatineau', province: 'Quebec', preset: 'Ottawa' },
    'sherbrooke': { city: 'Sherbrooke', province: 'Quebec', preset: 'Montreal' },
    'brossard': { city: 'Brossard', province: 'Quebec', preset: 'Montreal' },
    'edmonton': { city: 'Edmonton', province: 'Alberta', preset: 'Calgary' },
    'red deer': { city: 'Red Deer', province: 'Alberta', preset: 'Calgary' },
    'lethbridge': { city: 'Lethbridge', province: 'Alberta', preset: 'Calgary' }
  };

  var PROVINCE_PATTERNS = [
    { re: /\b(?:ontario|ont\.?|on)\b/i, province: 'Ontario', fallbackPreset: 'Waterloo' },
    { re: /\b(?:british\s+columbia|b\.?c\.?)\b/i, province: 'British Columbia', fallbackPreset: 'Vancouver' },
    { re: /\b(?:qu[eé]bec|q\.?c\.?)\b/i, province: 'Quebec', fallbackPreset: 'Montreal' },
    { re: /\b(?:alberta|alta\.?|ab)\b/i, province: 'Alberta', fallbackPreset: 'Calgary' }
  ];

  function cleanText(s) {
    return String(s || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[\u2012\u2013\u2014\u2015]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseNumberToken(numStr, hasK) {
    var n = Number(String(numStr).replace(/,/g, ''));
    if (!isFinite(n)) return null;
    if (hasK) n = n * 1000;
    return n;
  }

  function detectCurrency(text) {
    if (/\bUSD\b|US\$|\bU\.S\.\s*dollars?\b/i.test(text)) return 'USD';
    return 'CAD';
  }

  /* Strip signing bonus / relocation / funding clauses before scanning for base pay. */
  function stripNonBasePayClauses(text) {
    return text
      .replace(/(?:CAD|CDN|US|C)?\s*\$\s*\d[\d,]*(?:\.\d{1,2})?\s*k?\s*(?:signing|sign-on|relocation|moving|housing|travel|transit|equipment|wfh|wellness)\s+(?:bonus|stipend|allowance|reimbursement|grant|credit)/gi, ' ')
      .replace(/(?:signing|sign-on|relocation|moving|housing|travel)\s+(?:bonus|stipend|allowance|reimbursement)\s*(?:of|:|up\s+to)?\s*(?:CAD|CDN|US|C)?\s*\$\s*\d[\d,]*(?:\.\d{1,2})?\s*k?/gi, ' ')
      .replace(/\$\s*\d+(?:\.\d+)?\s*(?:M|B|million|billion)\b/gi, ' ');
  }

  function parseTermWeeks(text) {
    var s = cleanText(text);
    if (!s) return { term_weeks: 16, assumed: true, raw_match: null };

    // Explicit weeks (e.g., "16 weeks", "24-week", "12 wk")
    var mWeeks = s.match(/\b(\d{1,2})\s*[-\s]?(?:weeks?|wks?)\b/i);
    if (mWeeks) {
      var w = parseInt(mWeeks[1], 10);
      if (w >= 4 && w <= 52) {
        return { term_weeks: w, assumed: false, raw_match: mWeeks[0] };
      }
    }

    // Explicit months (e.g., "4 months", "8-month", "6 month")
    // Check for range like "4 or 8 months" -> take first (standard 1-term default)
    var mMonths = s.match(/\b(\d{1,2})\s*[-\s]?months?\b/i);
    if (mMonths) {
      var mo = parseInt(mMonths[1], 10);
      if (mo >= 1 && mo <= 12) {
        return { term_weeks: mo * 4, assumed: false, raw_match: mMonths[0] };
      }
    }

    // "2 consecutive work terms" / "2 terms" / "1 work term"
    var mTerms = s.match(/\b([123])\s+(?:consecutive\s+)?(?:work\s+)?terms?\b/i);
    if (mTerms) {
      var t = parseInt(mTerms[1], 10);
      return { term_weeks: t * 16, assumed: false, raw_match: mTerms[0] };
    }

    return { term_weeks: 16, assumed: true, raw_match: null };
  }

  function parseHoursPerWeek(text) {
    var s = cleanText(text);
    if (!s) return { hours_per_week: 40, assumed: true, raw_match: null };
    var m = s.match(/\b(\d{2}(?:\.\d)?)\s*(?:hrs?|hours?)\s*(?:\/|\s*per\s*|\s*a\s*)\s*(?:wk|week)\b/i) ||
            s.match(/(?:hours?\s*per\s*week|work\s*hours?)\s*[:\-]?\s*(\d{2}(?:\.\d)?)\b/i);
    if (m) {
      var h = parseFloat(m[1]);
      if (h >= 15 && h <= 60) {
        return { hours_per_week: h, assumed: false, raw_match: m[0] };
      }
    }
    return { hours_per_week: 40, assumed: true, raw_match: null };
  }

  function parseArrangement(text) {
    var s = cleanText(text);
    if (!s) return { arrangement: 'onsite', assumed: true };
    if (/\bhybrid\b|\b\d\s*days?\s*(?:in[-\s]?office|on[-\s]?site|in[-\s]?person)\b/i.test(s)) {
      return { arrangement: 'hybrid', assumed: false };
    }
    if (/\b(?:fully\s+remote|100%\s*remote|remote\s*(?:work|position|only|\(canada\)|-\s*canada)?|work\s+from\s+home|wfh)\b/i.test(s)) {
      return { arrangement: 'remote', assumed: false };
    }
    if (/\b(?:on[-\s]?site|in[-\s]?person|in[-\s]?office)\b/i.test(s)) {
      return { arrangement: 'onsite', assumed: false };
    }
    return { arrangement: 'onsite', assumed: true };
  }

  function parseLumpSums(text) {
    var s = cleanText(text);
    if (!s) return [];
    var out = [];
    var seen = {};
    var patterns = [
      /(?:CAD|CDN|US|C)?\s*\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)\s*(signing|sign-on|relocation|moving)\s+(bonus|stipend|allowance)/gi,
      /(signing|sign-on|relocation|moving)\s+(bonus|stipend|allowance)\s*(?:of|:|up\s+to)?\s*(?:CAD|CDN|US|C)?\s*\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)(?!\s*(?:\/|\s*per\s*)\s*(?:mo|month|wk|week|hr|hour))/gi
    ];

    var m;
    while ((m = patterns[0].exec(s)) !== null) {
      var amt1 = parseNumberToken(m[1], false);
      var name1 = (m[2] + ' ' + m[3]).toLowerCase();
      if (amt1 > 0 && amt1 <= 50000 && !seen[name1]) {
        seen[name1] = true;
        out.push({ name: name1, amount: amt1, taxable: true });
      }
    }
    while ((m = patterns[1].exec(s)) !== null) {
      var amt2 = parseNumberToken(m[3], false);
      var name2 = (m[1] + ' ' + m[2]).toLowerCase();
      if (amt2 > 0 && amt2 <= 50000 && !seen[name2]) {
        seen[name2] = true;
        out.push({ name: name2, amount: amt2, taxable: true });
      }
    }
    return out;
  }

  function parseCompensation(text, termWeeks) {
    var raw = cleanText(text);
    if (!raw) return null;
    var currency = detectCurrency(raw);
    var cleaned = stripNonBasePayClauses(raw);
    var weeks = (typeof termWeeks === 'number' && termWeeks > 0) ? termWeeks : 16;

    var cur = '(?:(?:CAD|CDN|US|C)\\s*)?\\$?\\s*';
    var reqCur = '(?:(?:CAD|CDN|US|C)\\s*)?\\$\\s*';
    var num = '(\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)([kK])?';
    var sep = '\\s*(?:-|to)\\s*';

    // 1. Hourly (range then single)
    var hrUnit = '(?:\\s*\\/\\s*(?:hr|hrs|hour|hours|h)\\b|\\s*(?:per\\s+(?:hr|hour)|an\\s+hour|hourly)\\b)';
    var m = cleaned.match(new RegExp(cur + num + sep + cur + num + hrUnit, 'i'));
    if (m) {
      var lo = parseNumberToken(m[1], !!m[2]);
      var hi = parseNumberToken(m[3], !!m[4]);
      if (lo >= 10 && hi <= 300 && hi >= lo) {
        return {
          pay_style: 'hourly',
          hourly_rate: Math.round(((lo + hi) / 2) * 100) / 100,
          range: [lo, hi],
          source_unit: 'hourly',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }
    m = cleaned.match(new RegExp(cur + num + hrUnit, 'i'));
    if (m) {
      var rate = parseNumberToken(m[1], !!m[2]);
      if (rate >= 10 && rate <= 300) {
        return {
          pay_style: 'hourly',
          hourly_rate: rate,
          range: null,
          source_unit: 'hourly',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }

    // 2. Monthly (range then single)
    var moUnit = '(?:\\s*\\/\\s*(?:mo|mth|month|months)\\b|\\s*(?:per\\s+month|a\\s+month|monthly)\\b)';
    m = cleaned.match(new RegExp(reqCur + num + sep + cur + num + moUnit, 'i'));
    if (m) {
      var mlo = parseNumberToken(m[1], !!m[2]);
      var mhi = parseNumberToken(m[3], !!m[4]);
      if (mlo >= 500 && mhi <= 35000 && mhi >= mlo) {
        var mmid = (mlo + mhi) / 2;
        return {
          pay_style: 'salary',
          annual_salary: mmid * 12,
          monthly_rate: mmid,
          range: [mlo, mhi],
          source_unit: 'monthly',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }
    m = cleaned.match(new RegExp(reqCur + num + moUnit, 'i'));
    if (m) {
      var moRate = parseNumberToken(m[1], !!m[2]);
      if (moRate >= 500 && moRate <= 35000) {
        return {
          pay_style: 'salary',
          annual_salary: moRate * 12,
          monthly_rate: moRate,
          range: null,
          source_unit: 'monthly',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }

    // 3. Weekly (range then single)
    var wkUnit = '(?:\\s*\\/\\s*(?:wk|week)\\b|\\s*(?:per\\s+week|a\\s+week|weekly)\\b)';
    m = cleaned.match(new RegExp(reqCur + num + sep + cur + num + wkUnit, 'i'));
    if (m) {
      var wlo = parseNumberToken(m[1], !!m[2]);
      var whi = parseNumberToken(m[3], !!m[4]);
      if (wlo >= 200 && whi <= 10000 && whi >= wlo) {
        var wmid = (wlo + whi) / 2;
        return {
          pay_style: 'salary',
          annual_salary: wmid * 52,
          weekly_rate: wmid,
          range: [wlo, whi],
          source_unit: 'weekly',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }
    m = cleaned.match(new RegExp(reqCur + num + wkUnit, 'i'));
    if (m) {
      var wkRate = parseNumberToken(m[1], !!m[2]);
      if (wkRate >= 200 && wkRate <= 10000) {
        return {
          pay_style: 'salary',
          annual_salary: wkRate * 52,
          weekly_rate: wkRate,
          range: null,
          source_unit: 'weekly',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }

    // 4. Biweekly
    var biUnit = '(?:\\s*\\/\\s*bi-?weekly\\b|\\s*(?:bi-?weekly|every\\s+(?:2|two)\\s+weeks)\\b)';
    m = cleaned.match(new RegExp(reqCur + num + biUnit, 'i'));
    if (m) {
      var biRate = parseNumberToken(m[1], !!m[2]);
      if (biRate >= 400 && biRate <= 20000) {
        return {
          pay_style: 'salary',
          annual_salary: biRate * 26,
          biweekly_rate: biRate,
          range: null,
          source_unit: 'biweekly',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }

    // 5. Term total (e.g., "$21,000/term", "$21,000 / 4-month term", "$21,000 for 4 months", "$21,000 for 16 weeks")
    var termUnit = '(?:\\s*\\/\\s*(?:(?:\\d+[-\\s]?(?:month|week)\\s+)?term)\\b|\\s*(?:per\\s+term|for\\s+(?:the\\s+)?(?:(?:\\d{1,2})[-\\s]?(?:months?|weeks?)|term)|total\\s+(?:for\\s+(?:the\\s+)?)?term)\\b)';
    m = cleaned.match(new RegExp(reqCur + num + sep + cur + num + termUnit, 'i'));
    if (m) {
      var tlo = parseNumberToken(m[1], !!m[2]);
      var thi = parseNumberToken(m[3], !!m[4]);
      if (tlo >= 2000 && thi <= 150000 && thi >= tlo) {
        var effW1 = parseTermWeeks(m[0]).assumed ? weeks : parseTermWeeks(m[0]).term_weeks;
        var tmid = (tlo + thi) / 2;
        return {
          pay_style: 'salary',
          annual_salary: tmid * 52 / effW1,
          term_pay: tmid,
          effective_term_weeks: effW1,
          range: [tlo, thi],
          source_unit: 'term',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }
    m = cleaned.match(new RegExp(reqCur + num + termUnit, 'i'));
    if (m) {
      var termPay = parseNumberToken(m[1], !!m[2]);
      if (termPay >= 2000 && termPay <= 150000) {
        var effW2 = parseTermWeeks(m[0]).assumed ? weeks : parseTermWeeks(m[0]).term_weeks;
        return {
          pay_style: 'salary',
          annual_salary: termPay * 52 / effW2,
          term_pay: termPay,
          effective_term_weeks: effW2,
          range: null,
          source_unit: 'term',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }

    // 6. Annual salary (range then single)
    var yrUnit = '(?:\\s*\\/\\s*(?:yr|year|annum)\\b|\\s*(?:per\\s+(?:year|annum)|a\\s+year|annually|annual(?:\\s+salary)?)\\b)';
    m = cleaned.match(new RegExp(reqCur + num + sep + cur + num + yrUnit, 'i'));
    if (m) {
      var ylo = parseNumberToken(m[1], !!m[2]);
      var yhi = parseNumberToken(m[3], !!m[4]);
      if (ylo >= 20000 && yhi <= 400000 && yhi >= ylo) {
        return {
          pay_style: 'salary',
          annual_salary: (ylo + yhi) / 2,
          range: [ylo, yhi],
          source_unit: 'annual',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }
    m = cleaned.match(new RegExp(reqCur + num + yrUnit, 'i'));
    if (m) {
      var yrPay = parseNumberToken(m[1], !!m[2]);
      if (yrPay >= 20000 && yrPay <= 400000) {
        return {
          pay_style: 'salary',
          annual_salary: yrPay,
          range: null,
          source_unit: 'annual',
          currency: currency,
          raw_match: m[0].trim()
        };
      }
    }

    return null;
  }

  function parseLocation(locationText, explicitProvince) {
    var raw = cleanText(locationText);
    var provRaw = cleanText(explicitProvince);
    var combined = (raw + ' ' + provRaw).trim();
    var lower = combined.toLowerCase();
    var isRemote = /\b(?:remote|work\s+from\s+home|anywhere\s+in\s+canada)\b/i.test(raw);

    // 1. Check multi-word known cities first (e.g., "North Vancouver", "Kitchener-Waterloo")
    var knownKeys = Object.keys(KNOWN_CITIES).sort(function (a, b) { return b.length - a.length; });
    for (var m = 0; m < knownKeys.length; m++) {
      var mk = knownKeys[m];
      if (mk.indexOf(' ') < 0 && mk.indexOf('-') < 0 && mk.indexOf('/') < 0) continue;
      var reM = new RegExp('(?:^|[^a-zA-Z])' + mk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-zA-Z])', 'i');
      if (reM.test(lower)) {
        var mc = KNOWN_CITIES[mk];
        return {
          city: mc.city,
          province: mc.province,
          preset_city: mc.exactPreset ? mc.preset : null,
          nearby_preset_city: mc.preset,
          is_remote_location: isRemote
        };
      }
    }

    // 2. Check exact preset cities
    var presetKeys = Object.keys(PRESET_CITIES);
    for (var i = 0; i < presetKeys.length; i++) {
      var pk = presetKeys[i];
      var reP = new RegExp('(?:^|[^a-zA-Z])' + pk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-zA-Z])', 'i');
      if (reP.test(lower)) {
        var p = PRESET_CITIES[pk];
        return {
          city: p.city,
          province: p.province,
          preset_city: p.city,
          nearby_preset_city: p.city,
          is_remote_location: isRemote
        };
      }
    }

    // 3. Check remaining single-word known Canadian co-op cities
    for (var j = 0; j < knownKeys.length; j++) {
      var kk = knownKeys[j];
      var reK = new RegExp('(?:^|[^a-zA-Z])' + kk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-zA-Z])', 'i');
      if (reK.test(lower)) {
        var kc = KNOWN_CITIES[kk];
        return {
          city: kc.city,
          province: kc.province,
          preset_city: kc.exactPreset ? kc.preset : null,
          nearby_preset_city: kc.preset,
          is_remote_location: isRemote
        };
      }
    }

    // 3. Extract province from explicit field or location text
    var detectedProv = null;
    var fallbackPreset = 'Waterloo';
    var searchForProv = provRaw || raw;
    for (var pIdx = 0; pIdx < PROVINCE_PATTERNS.length; pIdx++) {
      if (PROVINCE_PATTERNS[pIdx].re.test(searchForProv)) {
        detectedProv = PROVINCE_PATTERNS[pIdx].province;
        fallbackPreset = PROVINCE_PATTERNS[pIdx].fallbackPreset;
        break;
      }
    }

    // Extract city token before comma if present (e.g., "Barrie, ON")
    var cityGuess = '';
    if (raw && !isRemote) {
      var beforeComma = raw.split(',')[0].split('-')[0].trim();
      if (beforeComma && !/^(?:canada|ontario|on|bc|qc|ab|british columbia|quebec|alberta)$/i.test(beforeComma)) {
        cityGuess = beforeComma;
      }
    }
    if (!cityGuess) {
      cityGuess = isRemote ? 'Waterloo' : fallbackPreset;
      var matchedFallback = PRESET_CITIES[cityGuess.toLowerCase()];
      return {
        city: cityGuess,
        province: detectedProv || (matchedFallback ? matchedFallback.province : 'Ontario'),
        preset_city: matchedFallback ? matchedFallback.city : null,
        nearby_preset_city: matchedFallback ? matchedFallback.city : fallbackPreset,
        is_remote_location: isRemote
      };
    }

    return {
      city: cityGuess,
      province: detectedProv || 'Ontario',
      preset_city: null,
      nearby_preset_city: fallbackPreset,
      is_remote_location: isRemote
    };
  }

  /* Extract key -> value pairs from WaterlooWorks tables, dl lists, and labeled fields. */
  function collectFieldMap(doc) {
    var fields = {};
    if (!doc || typeof doc.querySelectorAll !== 'function') return fields;

    function put(key, val) {
      var k = cleanText(key).replace(/:$/, '').toLowerCase();
      var v = cleanText(val);
      if (k && v && !fields[k]) fields[k] = v;
    }

    var rows = doc.querySelectorAll('tr');
    for (var i = 0; i < rows.length; i++) {
      var cells = rows[i].querySelectorAll ? rows[i].querySelectorAll('th, td') : [];
      if (cells.length === 2) {
        put(cells[0].textContent, cells[1].textContent);
      }
    }

    var dts = doc.querySelectorAll('dt');
    for (var j = 0; j < dts.length; j++) {
      var dd = dts[j].nextElementSibling;
      if (dd && dd.tagName && dd.tagName.toLowerCase() === 'dd') {
        put(dts[j].textContent, dd.textContent);
      }
    }

    var labeled = doc.querySelectorAll('[data-field-label]');
    for (var k = 0; k < labeled.length; k++) {
      put(labeled[k].getAttribute('data-field-label'), labeled[k].textContent);
    }

    return fields;
  }

  function pickField(fields, candidates) {
    for (var i = 0; i < candidates.length; i++) {
      var needle = candidates[i].toLowerCase();
      if (fields[needle]) return fields[needle];
      var keys = Object.keys(fields);
      for (var j = 0; j < keys.length; j++) {
        if (keys[j].indexOf(needle) >= 0 && fields[keys[j]]) return fields[keys[j]];
      }
    }
    return '';
  }

  function detectPageType(doc, url) {
    var href = String(url || (doc && doc.location && doc.location.href) || '').toLowerCase();
    var bodyText = cleanText(doc && doc.body ? doc.body.textContent : '');
    if (href.indexOf('ranking') >= 0) return 'rankings';
    if (doc && typeof doc.querySelector === 'function') {
      if (doc.querySelector('#rankingsTable, table[data-ww-rankings], [id*="ranking" i] table')) {
        return 'rankings';
      }
      var headers = doc.querySelectorAll('thead th');
      var headerText = [];
      for (var i = 0; i < headers.length; i++) headerText.push(cleanText(headers[i].textContent).toLowerCase());
      var joined = headerText.join(' | ');
      if (joined.indexOf('employer rank') >= 0 || joined.indexOf('your rank') >= 0 ||
          (joined.indexOf('job title') >= 0 && joined.indexOf('ranking') >= 0)) {
        return 'rankings';
      }
    }

    var fields = collectFieldMap(doc);
    if (pickField(fields, ['compensation and benefits', 'job title', 'work term duration', 'job - city', 'organization'])) {
      return 'posting';
    }
    if (href.indexOf('posting') >= 0 || href.indexOf('jobid') >= 0 || href.indexOf('jobs.htm') >= 0) {
      return 'posting';
    }
    if (/compensation\s+and\s+benefits|work\s+term\s+duration|job\s+summary/i.test(bodyText)) {
      return 'posting';
    }
    return 'unknown';
  }

  function extractPostingFromDocument(doc, url) {
    var fields = collectFieldMap(doc);
    var href = String(url || (doc && doc.location && doc.location.href) || '');
    var h1El = doc && doc.querySelector ? doc.querySelector('.dashboard-header__profile-information h1, h1.posting-title, h1') : null;
    var h2El = doc && doc.querySelector ? doc.querySelector('.dashboard-header__profile-information h2, .organization-name, h2') : null;
    var h1Text = cleanText(h1El ? h1El.textContent : '');
    var h2Text = cleanText(h2El ? h2El.textContent : '');

    // Extract Job ID from field, heading ("394812 - Software Developer"), or URL
    var jobId = pickField(fields, ['job id', 'posting id', 'id']);
    if (jobId) {
      var mIdField = jobId.match(/\b(\d{5,7})\b/);
      jobId = mIdField ? mIdField[1] : jobId;
    }
    if (!jobId && h1Text) {
      var mIdH1 = h1Text.match(/^\s*(\d{5,7})\s*[-:|]\s*/);
      if (mIdH1) jobId = mIdH1[1];
    }
    if (!jobId && href) {
      var mIdUrl = href.match(/(?:postingId|jobId|id)=(\d{5,7})/i);
      if (mIdUrl) jobId = mIdUrl[1];
    }

    var title = pickField(fields, ['job title', 'position title']) || h1Text.replace(/^\s*\d{5,7}\s*[-:|]\s*/, '').trim() || 'WaterlooWorks Co-op Role';
    var organization = pickField(fields, ['organization', 'employer', 'company']) || h2Text || '';
    var label = organization && title.toLowerCase().indexOf(organization.toLowerCase()) < 0
      ? (organization + ' - ' + title)
      : title;
    if (jobId && label.indexOf(jobId) < 0) {
      label = label + ' (#' + jobId + ')';
    }

    var termField = pickField(fields, ['work term duration', 'term length', 'duration', 'work term']);
    var descText = pickField(fields, ['job summary', 'job description', 'job responsibilities']) ||
      cleanText(doc && doc.body ? doc.body.textContent : '');
    var termInfo = parseTermWeeks(termField || descText);

    var compField = pickField(fields, ['compensation and benefits information', 'compensation and benefits', 'compensation', 'salary', 'wage', 'pay', 'rate']);
    var comp = parseCompensation(compField, termInfo.term_weeks);
    var compSource = comp ? 'compensation_field' : 'none';
    if (!comp && descText) {
      comp = parseCompensation(descText, termInfo.term_weeks);
      if (comp) compSource = 'description_fallback';
    }
    if (comp && comp.effective_term_weeks && termInfo.assumed) {
      termInfo = { term_weeks: comp.effective_term_weeks, assumed: false, raw_match: comp.raw_match };
    }

    var hoursInfo = parseHoursPerWeek(pickField(fields, ['hours per week', 'work hours', 'hours']) || compField || descText);
    var cityField = pickField(fields, ['job - city', 'work location', 'job location', 'location', 'city', 'region']);
    var provField = pickField(fields, ['job - province / state', 'province / state', 'province', 'state']);
    var locationInfo = parseLocation(cityField, provField);

    var arrField = pickField(fields, ['work arrangement', 'work model', 'work location type', 'location type', 'remote']);
    var arrInfo = parseArrangement(arrField || cityField || title);
    if (locationInfo.is_remote_location && arrInfo.assumed) {
      arrInfo = { arrangement: 'remote', assumed: false };
    }

    var lumps = parseLumpSums((compField || '') + ' ' + (descText || ''));

    return {
      jobId: jobId || null,
      title: title,
      organization: organization,
      label: label,
      url: href || null,
      compensation: comp,
      compensation_source: compSource,
      compensation_raw: compField || null,
      hours_per_week: hoursInfo.hours_per_week,
      hours_assumed: hoursInfo.assumed,
      term_weeks: termInfo.term_weeks,
      term_assumed: termInfo.assumed,
      city: locationInfo.city,
      province: locationInfo.province,
      preset_city: locationInfo.preset_city,
      nearby_preset_city: locationInfo.nearby_preset_city,
      arrangement: arrInfo.arrangement,
      arrangement_assumed: arrInfo.assumed,
      lump_sums: lumps
    };
  }

  function extractRankingRows(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    var tables = doc.querySelectorAll('table');
    var bestTable = null;
    var bestCols = null;

    for (var t = 0; t < tables.length; t++) {
      var ths = tables[t].querySelectorAll('thead th, tr:first-child th');
      var cols = {};
      for (var c = 0; c < ths.length; c++) {
        var h = cleanText(ths[c].textContent).toLowerCase();
        if (h.indexOf('job id') >= 0 || h === 'id' || h.indexOf('posting id') >= 0) cols.jobId = c;
        else if (h.indexOf('job title') >= 0 || h.indexOf('position') >= 0) cols.title = c;
        else if (h.indexOf('organization') >= 0 || h.indexOf('employer') >= 0 && h.indexOf('rank') < 0 || h.indexOf('company') >= 0) cols.organization = c;
        else if (h.indexOf('employer rank') >= 0 || h.indexOf('status') >= 0 || h.indexOf('offer') >= 0) cols.employerStatus = c;
        else if (h.indexOf('city') >= 0 || h.indexOf('location') >= 0) cols.location = c;
        else if (h.indexOf('compensation') >= 0 || h.indexOf('salary') >= 0 || h.indexOf('pay') >= 0) cols.compensation = c;
        else if (h.indexOf('work term') >= 0 || h.indexOf('duration') >= 0) cols.term = c;
      }
      if ((cols.title !== undefined || cols.jobId !== undefined) &&
          (cols.employerStatus !== undefined || cols.organization !== undefined)) {
        bestTable = tables[t];
        bestCols = cols;
        break;
      }
    }

    if (!bestTable) return [];
    var tbodyRows = bestTable.querySelectorAll('tbody tr');
    var rows = tbodyRows.length ? tbodyRows : bestTable.querySelectorAll('tr');
    var results = [];
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].querySelectorAll('td');
      if (!cells.length) continue;
      function cell(idx) { return (idx !== undefined && cells[idx]) ? cleanText(cells[idx].textContent) : ''; }
      var rawId = cell(bestCols.jobId);
      var mId = rawId.match(/\b(\d{5,7})\b/);
      var jobId = mId ? mId[1] : (rawId || null);
      var title = cell(bestCols.title);
      var org = cell(bestCols.organization);
      if (!title && !jobId) continue;
      var status = cell(bestCols.employerStatus);
      var locText = cell(bestCols.location);
      var compText = cell(bestCols.compensation);
      var termText = cell(bestCols.term);
      var termInfo = parseTermWeeks(termText);
      var locInfo = locText ? parseLocation(locText, '') : null;
      var compInfo = compText ? parseCompensation(compText, termInfo.term_weeks) : null;
      results.push({
        jobId: jobId,
        title: title,
        organization: org,
        employerStatus: status,
        location: locInfo,
        compensation: compInfo,
        term_weeks: termInfo.term_weeks,
        rowElement: rows[r]
      });
    }
    return results;
  }

  /* Build a valid coop_compare raw offer object from an extracted posting + optional overrides. */
  function buildOfferFromExtraction(extracted, overrides) {
    extracted = extracted || {};
    overrides = overrides || {};
    var city = overrides.city !== undefined ? overrides.city : (extracted.city || 'Waterloo');
    var province = overrides.province !== undefined ? overrides.province : (extracted.province || 'Ontario');
    var termWeeks = overrides.term_weeks !== undefined ? Number(overrides.term_weeks) : (extracted.term_weeks || 16);
    var arrangement = overrides.arrangement !== undefined ? overrides.arrangement : (extracted.arrangement || 'onsite');
    var label = overrides.label !== undefined ? overrides.label : (extracted.label || 'WaterlooWorks Offer');

    var raw = {
      label: label,
      city: city,
      province: province,
      term_weeks: termWeeks,
      arrangement: arrangement
    };

    var payStyle = overrides.pay_style || (extracted.compensation ? extracted.compensation.pay_style : 'hourly');
    if (payStyle === 'salary') {
      var sal = overrides.annual_salary !== undefined
        ? Number(overrides.annual_salary)
        : (extracted.compensation ? extracted.compensation.annual_salary : null);
      if (sal !== null && isFinite(sal) && sal > 0) raw.annual_salary = sal;
    } else {
      var hr = overrides.hourly_rate !== undefined
        ? Number(overrides.hourly_rate)
        : (extracted.compensation ? extracted.compensation.hourly_rate : null);
      var hrs = overrides.hours_per_week !== undefined
        ? Number(overrides.hours_per_week)
        : (extracted.hours_per_week || 40);
      if (hr !== null && isFinite(hr) && hr > 0) {
        raw.hourly_rate = hr;
        raw.hours_per_week = hrs;
      }
    }

    var isPresetCity = !!PRESET_CITIES[String(city || '').trim().toLowerCase()];
    var nearbyKey = String(extracted.nearby_preset_city || 'Waterloo').toLowerCase();
    var nearby = PRESET_CITIES[nearbyKey] || PRESET_CITIES.waterloo;

    if (overrides.rent_per_month !== undefined && overrides.rent_per_month !== null && overrides.rent_per_month !== '') {
      raw.rent_per_month = Number(overrides.rent_per_month);
    } else if (!isPresetCity) {
      raw.rent_per_month = nearby.rent;
    }

    var commuteMode = overrides.commute_mode || (arrangement === 'remote' ? 'none' : 'transit');
    if (commuteMode === 'none') {
      raw.commute = { mode: 'none' };
    } else if (commuteMode === 'driving') {
      raw.commute = {
        mode: 'driving',
        km_per_day: Number(overrides.km_per_day || 20),
        cost_per_km: Number(overrides.cost_per_km || 0.35),
        parking_per_month: Number(overrides.parking_per_month || 0),
        days_per_week: Number(overrides.days_per_week || (arrangement === 'hybrid' ? 3 : 5))
      };
    } else {
      var commute = { mode: 'transit' };
      if (overrides.transit_pass_per_month !== undefined && overrides.transit_pass_per_month !== null && overrides.transit_pass_per_month !== '') {
        commute.transit_pass_per_month = Number(overrides.transit_pass_per_month);
      } else if (!isPresetCity) {
        commute.transit_pass_per_month = nearby.transit;
      }
      raw.commute = commute;
    }

    if (Array.isArray(overrides.other_monthly)) {
      raw.other_monthly = overrides.other_monthly;
    }
    if (Array.isArray(overrides.moving_costs)) {
      raw.moving_costs = overrides.moving_costs;
    }
    if (Array.isArray(overrides.lump_sums)) {
      raw.lump_sums = overrides.lump_sums;
    } else if (Array.isArray(extracted.lump_sums) && extracted.lump_sums.length) {
      raw.lump_sums = extracted.lump_sums;
    }

    return raw;
  }

  var EXTRACTORS = {
    PRESET_CITIES: PRESET_CITIES,
    KNOWN_CITIES: KNOWN_CITIES,
    cleanText: cleanText,
    parseCompensation: parseCompensation,
    parseLocation: parseLocation,
    parseTermWeeks: parseTermWeeks,
    parseHoursPerWeek: parseHoursPerWeek,
    parseArrangement: parseArrangement,
    parseLumpSums: parseLumpSums,
    detectPageType: detectPageType,
    extractPostingFromDocument: extractPostingFromDocument,
    extractRankingRows: extractRankingRows,
    buildOfferFromExtraction: buildOfferFromExtraction
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = EXTRACTORS;
  root.WWExtractors = EXTRACTORS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
