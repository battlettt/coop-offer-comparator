/* coop-offer-comparator WaterlooWorks extension engine.
   Synced verbatim from the CORE section of docs/app.js (which is a line-for-line
   port of coop_compare/tax_tables.py, presets.py, model.py and calc.py).
   Zero dependencies, zero network calls.
   Every figure is an ESTIMATE, not payroll, tax, or financial advice. */
(function (root) {
  'use strict';

  /* ===================== CORE: tables (tax_tables.py) ===================== */
  var TABLES = {
    tax_year: 2026,
    weeks_per_year: 52,
    weeks_per_month: 4.333,
    federal: {
      brackets: [[58523, 0.14], [117045, 0.205], [181440, 0.26], [258482, 0.29], [null, 0.33]],
      basic_personal_amount: 16452
    },
    quebec_abatement: 0.165,
    provinces: {
      'Ontario': {
        code: 'ON',
        brackets: [[53891, 0.0505], [107785, 0.0915], [150000, 0.1116], [220000, 0.1216], [null, 0.1316]],
        basic_personal_amount: 12989
      },
      'British Columbia': {
        code: 'BC',
        brackets: [[50363, 0.0506], [100728, 0.077], [115648, 0.105], [140430, 0.1229], [190405, 0.147], [265545, 0.168], [null, 0.205]],
        basic_personal_amount: 12932
      },
      'Quebec': {
        code: 'QC',
        brackets: [[54345, 0.14], [108680, 0.19], [132245, 0.24], [null, 0.2575]],
        basic_personal_amount: 18571
      },
      'Alberta': {
        code: 'AB',
        brackets: [[61200, 0.08], [154259, 0.10], [185111, 0.12], [246813, 0.13], [370220, 0.14], [null, 0.15]],
        basic_personal_amount: 22769
      }
    },
    province_aliases: {
      'ontario': 'Ontario', 'on': 'Ontario',
      'british columbia': 'British Columbia', 'bc': 'British Columbia',
      'quebec': 'Quebec', 'québec': 'Quebec', 'qc': 'Quebec',
      'alberta': 'Alberta', 'ab': 'Alberta'
    },
    pension: { ympe: 74600, basic_exemption: 3500, cpp_rate: 0.0595, qpp_rate: 0.064 },
    ei: { max_insurable: 68900, rate: 0.0163, quebec_rate: 0.0130 },
    qpip: { max_insurable: 103000, rate: 0.00494 }
  };

  /* ===================== CORE: presets (presets.py) ===================== */
  var PRESETS = {
    source_note: 'rough 2026 planning figures, not quotes: typical one-bedroom rent and a regular adult monthly transit pass',
    cities: {
      'Toronto': { province: 'Ontario', rent_per_month: 2450, transit_pass_per_month: 160 },
      'Waterloo': { province: 'Ontario', rent_per_month: 1900, transit_pass_per_month: 100 },
      'Ottawa': { province: 'Ontario', rent_per_month: 2050, transit_pass_per_month: 136 },
      'Vancouver': { province: 'British Columbia', rent_per_month: 2700, transit_pass_per_month: 110 },
      'Montreal': { province: 'Quebec', rent_per_month: 1750, transit_pass_per_month: 104 },
      'Calgary': { province: 'Alberta', rent_per_month: 1750, transit_pass_per_month: 118 }
    },
    aliases: {
      'toronto': 'Toronto', 'waterloo': 'Waterloo', 'ottawa': 'Ottawa',
      'vancouver': 'Vancouver', 'montreal': 'Montreal', 'calgary': 'Calgary',
      'montréal': 'Montreal'
    }
  };

  function findPreset(city) {
    if (typeof city !== 'string') return [null, null];
    var name = PRESETS.aliases[city.trim().toLowerCase()];
    if (name === undefined) return [null, null];
    return [name, PRESETS.cities[name]];
  }

  /* ===================== CORE: validation (model.py) ===================== */
  var ARRANGEMENTS = ['remote', 'hybrid', 'onsite'];
  var COMMUTE_MODES = ['transit', 'driving', 'none'];
  var OFFER_FIELDS = ['label', 'city', 'province', 'hourly_rate', 'hours_per_week',
    'annual_salary', 'term_weeks', 'arrangement', 'rent_per_month',
    'commute', 'other_monthly', 'moving_costs', 'lump_sums'];
  var COMMUTE_FIELDS = {
    transit: ['mode', 'transit_pass_per_month'],
    driving: ['mode', 'km_per_day', 'cost_per_km', 'parking_per_month', 'days_per_week'],
    none: ['mode']
  };
  var ALL_COMMUTE_FIELDS = ['mode', 'transit_pass_per_month', 'km_per_day', 'cost_per_km',
    'parking_per_month', 'days_per_week'];
  var DEFAULT_DRIVING_DAYS = { onsite: 5, hybrid: 3, remote: 0 };
  var MAX_AMOUNT = 100000000;

  function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
  function get(obj, key) { return has(obj, key) ? obj[key] : null; }
  function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function isNumber(x) { return typeof x === 'number' && isFinite(x); }

  function fmtNum(x) {
    if (typeof x === 'boolean') return x ? 'true' : 'false';
    return String(x);
  }
  function describe(v) {
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'string') return '"' + v + '"';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    return fmtNum(v);
  }

  function Collector() { this.issues = []; }
  Collector.prototype.error = function (code, offer, field, message) {
    this.issues.push({ level: 'error', code: code, offer: offer, field: field, message: message });
  };
  Collector.prototype.warning = function (code, offer, field, message) {
    this.issues.push({ level: 'warning', code: code, offer: offer, field: field, message: message });
  };

  function money_(c, n, obj, key, path, required, positive) {
    if (!has(obj, key) || obj[key] === null || obj[key] === undefined) {
      if (required) c.error('E_MISSING', n, path, 'missing required field `' + path + '`.');
      return null;
    }
    var v = obj[key];
    if (!isNumber(v)) {
      c.error('E_NOT_NUMBER', n, path, '`' + path + '` must be a number, got ' + describe(v) + '.');
      return null;
    }
    if (v < 0) {
      c.error('E_NEGATIVE', n, path, '`' + path + '` cannot be negative, got ' + fmtNum(v) +
        '. Enter costs and pay as positive amounts.');
      return null;
    }
    if (positive && v === 0) {
      c.error('E_ZERO', n, path, '`' + path + '` must be greater than 0.');
      return null;
    }
    if (v > MAX_AMOUNT) {
      c.error('E_RANGE', n, path, '`' + path + '` is ' + fmtNum(v) + '; anything over ' + fmtNum(MAX_AMOUNT) +
        ' is treated as a typo.');
      return null;
    }
    return v;
  }

  function items(c, n, obj, key, allowTaxable) {
    var raw = get(obj, key);
    if (raw === null || raw === undefined) return [];
    if (!Array.isArray(raw)) {
      c.error('E_NOT_LIST', n, key, '`' + key + '` must be a list of {"name": ..., "amount": ...} items.');
      return [];
    }
    var out = [];
    raw.forEach(function (item, i) {
      var path = key + '[' + (i + 1) + ']';
      if (!isObj(item)) {
        c.error('E_NOT_OBJECT', n, path, '`' + path + '` must be an object like {"name": "phone", "amount": 50}.');
        return;
      }
      var name = get(item, 'name');
      if (typeof name !== 'string' || !name.trim()) {
        c.error('E_MISSING', n, path + '.name', 'missing required field `' + path + '.name` (a short description).');
        name = null;
      }
      var amount = money_(c, n, item, 'amount', path + '.amount', true, false);
      var allowed = allowTaxable ? ['name', 'amount', 'taxable'] : ['name', 'amount'];
      Object.keys(item).forEach(function (k) {
        if (allowed.indexOf(k) < 0 && k.charAt(0) !== '_') {
          c.warning('W_UNKNOWN_FIELD', n, path + '.' + k, 'unknown field `' + path + '.' + k + '` was ignored.');
        }
      });
      var taxable = true;
      if (allowTaxable && has(item, 'taxable')) {
        if (typeof item.taxable === 'boolean') taxable = item.taxable;
        else c.error('E_NOT_BOOL', n, path + '.taxable', '`' + path + '.taxable` must be true or false.');
      }
      if (name !== null && amount !== null) {
        var entry = { name: name.trim(), amount: amount };
        if (allowTaxable) entry.taxable = taxable;
        out.push(entry);
      }
    });
    return out;
  }

  function validateOffer(c, n, o, seen) {
    if (!isObj(o)) {
      c.error('E_NOT_OBJECT', n, '', 'offer ' + n + ' must be a JSON object.');
      return null;
    }
    var start = c.issues.length;

    Object.keys(o).forEach(function (k) {
      if (OFFER_FIELDS.indexOf(k) < 0 && k.charAt(0) !== '_') {
        c.warning('W_UNKNOWN_FIELD', n, k, 'unknown field `' + k + '` was ignored.');
      }
    });

    var label = get(o, 'label');
    if (typeof label !== 'string' || !label.trim()) {
      c.error('E_MISSING', n, 'label', 'missing required field `label` (e.g. "Employer - Role").');
      label = null;
    } else {
      label = label.trim();
      if (seen[label.toLowerCase()]) {
        c.error('E_DUPLICATE_LABEL', n, 'label', 'label "' + label + '" is used by more than one offer; labels must be unique.');
      }
      seen[label.toLowerCase()] = true;
    }

    var city = get(o, 'city');
    var preset = null;
    if (typeof city !== 'string' || !city.trim()) {
      c.error('E_MISSING', n, 'city', 'missing required field `city`.');
      city = null;
    } else {
      city = city.trim();
      var found = findPreset(city);
      preset = found[1];
      if (preset === null) {
        c.warning('W_NO_PRESET', n, 'city', 'no preset for city "' + city + '"; rent and transit must come from your file.');
      } else {
        city = found[0];
      }
    }

    var province = null, provinceSource = null;
    if (has(o, 'province') && o.province !== null) {
      var raw = o.province;
      var canon = typeof raw === 'string' ? TABLES.province_aliases[raw.trim().toLowerCase()] : undefined;
      if (canon === undefined) {
        c.error('E_PROVINCE', n, 'province', 'unsupported province ' + describe(raw) +
          '; use Ontario, British Columbia, Quebec, or Alberta.');
      } else {
        province = canon; provinceSource = 'user';
        if (preset !== null && preset.province !== canon) {
          c.warning('W_PROVINCE_MISMATCH', n, 'province', city + ' is in ' + preset.province +
            ' but province is ' + canon + '; tax uses ' + canon + '.');
        }
      }
    } else if (preset !== null) {
      province = preset.province; provinceSource = 'preset';
    } else {
      province = 'Ontario'; provinceSource = 'default';
    }

    var hasHourly = has(o, 'hourly_rate') || has(o, 'hours_per_week');
    var hasSalary = has(o, 'annual_salary');
    var payStyle = null, hourlyRate = null, hoursPerWeek = null, annualSalary = null;
    if (hasHourly && hasSalary) {
      c.error('E_BOTH_PAY', n, 'pay', 'give EITHER `hourly_rate` + `hours_per_week` OR `annual_salary`, not both.');
    } else if (!hasHourly && !hasSalary) {
      c.error('E_NO_PAY', n, 'pay', 'no pay given; add `hourly_rate` + `hours_per_week` OR `annual_salary`.');
    } else if (hasHourly) {
      payStyle = 'hourly';
      hourlyRate = money_(c, n, o, 'hourly_rate', 'hourly_rate', true, true);
      hoursPerWeek = money_(c, n, o, 'hours_per_week', 'hours_per_week', true, true);
      if (hoursPerWeek !== null && hoursPerWeek > 80) {
        c.error('E_RANGE', n, 'hours_per_week', '`hours_per_week` is ' + fmtNum(hoursPerWeek) + '; it must be 80 or less.');
        hoursPerWeek = null;
      } else if (hoursPerWeek !== null && hoursPerWeek > 60) {
        c.warning('W_LONG_HOURS', n, 'hours_per_week', '`hours_per_week` is ' + fmtNum(hoursPerWeek) + '; double-check that is right.');
      }
    } else {
      payStyle = 'salary';
      annualSalary = money_(c, n, o, 'annual_salary', 'annual_salary', true, true);
    }

    var termWeeks = null;
    var tw = get(o, 'term_weeks');
    if (tw === null) {
      c.error('E_MISSING', n, 'term_weeks', 'missing required field `term_weeks` (co-op terms are usually 16).');
    } else if (!isNumber(tw) || !Number.isInteger(tw) || tw <= 0) {
      c.error('E_TERM', n, 'term_weeks', '`term_weeks` must be a positive whole number of weeks, got ' + describe(tw) + '.');
    } else {
      termWeeks = tw;
    }

    var arrangement = get(o, 'arrangement');
    if (arrangement === null) {
      c.error('E_MISSING', n, 'arrangement', 'missing required field `arrangement` (remote, hybrid, or onsite).');
    } else if (ARRANGEMENTS.indexOf(arrangement) < 0) {
      c.error('E_ARRANGEMENT', n, 'arrangement', '`arrangement` must be remote, hybrid, or onsite, got ' + describe(arrangement) + '.');
      arrangement = null;
    }

    var rent = null, rentSource = null;
    if (has(o, 'rent_per_month') && o.rent_per_month !== null) {
      rent = money_(c, n, o, 'rent_per_month', 'rent_per_month', true, false);
      rentSource = 'user';
    } else if (preset !== null) {
      rent = preset.rent_per_month; rentSource = 'preset';
    } else {
      c.error('E_MISSING', n, 'rent_per_month', 'missing `rent_per_month` and there is no city preset to start from.');
    }

    var commute = get(o, 'commute');
    var mode = null;
    var transit = 0, transitSource = 'n/a';
    var km = 0, costKm = 0, parking = 0, days = 0;
    var parkingSource = 'n/a', daysSource = 'n/a';
    if (commute === null) {
      if (arrangement === 'remote') {
        mode = 'none';
      } else {
        c.error('E_MISSING', n, 'commute', 'missing `commute`; add {"mode": "transit"}, {"mode": "driving", ...}, or {"mode": "none"} if remote.');
      }
    } else if (!isObj(commute)) {
      c.error('E_NOT_OBJECT', n, 'commute', '`commute` must be an object like {"mode": "transit"}.');
    } else {
      mode = get(commute, 'mode');
      if (COMMUTE_MODES.indexOf(mode) < 0) {
        c.error('E_COMMUTE_MODE', n, 'commute.mode', '`commute.mode` must be transit, driving, or none, got ' + describe(mode) + '.');
        mode = null;
      }
      Object.keys(commute).forEach(function (k) {
        if (k.charAt(0) === '_') return;
        if (ALL_COMMUTE_FIELDS.indexOf(k) < 0) {
          c.warning('W_UNKNOWN_FIELD', n, 'commute.' + k, 'unknown field `commute.' + k + '` was ignored.');
        } else if (mode !== null && COMMUTE_FIELDS[mode].indexOf(k) < 0) {
          c.warning('W_IGNORED_FIELD', n, 'commute.' + k, '`commute.' + k + '` is ignored when the mode is ' + mode + '.');
        }
      });
    }

    if (mode === 'none' && arrangement === 'onsite') {
      c.error('E_ONSITE_NO_COMMUTE', n, 'commute.mode',
        'an onsite job needs a commute; use transit or driving (walking or cycling: transit with transit_pass_per_month 0).');
    } else if (mode === 'none' && arrangement === 'hybrid') {
      c.warning('W_HYBRID_NO_COMMUTE', n, 'commute.mode',
        'hybrid job with no commute cost; add one unless you really walk or cycle.');
    } else if ((mode === 'transit' || mode === 'driving') && arrangement === 'remote') {
      c.warning('W_REMOTE_COMMUTE', n, 'commute.mode',
        'remote job with a ' + mode + ' cost; it is counted, but check you need it.');
    }

    if (mode === 'transit') {
      if (get(commute, 'transit_pass_per_month') !== null) {
        transit = money_(c, n, commute, 'transit_pass_per_month', 'commute.transit_pass_per_month', true, false);
        transitSource = 'user';
      } else if (preset !== null) {
        transit = preset.transit_pass_per_month; transitSource = 'preset';
      } else {
        c.error('E_MISSING', n, 'commute.transit_pass_per_month',
          'missing `commute.transit_pass_per_month` and there is no city preset to start from.');
      }
    } else if (mode === 'driving') {
      km = money_(c, n, commute, 'km_per_day', 'commute.km_per_day', true, false);
      costKm = money_(c, n, commute, 'cost_per_km', 'commute.cost_per_km', true, false);
      if (get(commute, 'parking_per_month') !== null) {
        parking = money_(c, n, commute, 'parking_per_month', 'commute.parking_per_month', true, false);
        parkingSource = 'user';
      } else {
        parking = 0; parkingSource = 'assumed';
        c.warning('W_ASSUMED', n, 'commute.parking_per_month',
          'no `commute.parking_per_month`; assuming free parking (0).');
      }
      if (get(commute, 'days_per_week') !== null) {
        var d = commute.days_per_week;
        if (!isNumber(d) || d <= 0 || d > 7) {
          c.error('E_RANGE', n, 'commute.days_per_week',
            '`commute.days_per_week` must be more than 0 and at most 7, got ' + describe(d) + '.');
          days = null;
        } else {
          days = d; daysSource = 'user';
        }
      } else if (arrangement !== null) {
        days = DEFAULT_DRIVING_DAYS[arrangement]; daysSource = 'assumed';
        c.warning('W_ASSUMED', n, 'commute.days_per_week',
          'no `commute.days_per_week`; assuming ' + fmtNum(days) +
          ' driving days a week for a ' + arrangement + ' job.');
      }
    }

    var other = items(c, n, o, 'other_monthly', false);
    var moving = items(c, n, o, 'moving_costs', false);
    var lumps = items(c, n, o, 'lump_sums', true);

    for (var i = start; i < c.issues.length; i++) {
      if (c.issues[i].level === 'error') return null;
    }
    return {
      label: label, city: city, province: province, province_source: provinceSource,
      pay_style: payStyle, hourly_rate: hourlyRate, hours_per_week: hoursPerWeek,
      annual_salary: annualSalary, term_weeks: termWeeks, arrangement: arrangement,
      rent_per_month: rent, rent_source: rentSource, commute_mode: mode,
      transit_pass_per_month: transit, transit_source: transitSource,
      km_per_day: km, cost_per_km: costKm, parking_per_month: parking,
      parking_source: parkingSource, days_per_week: days, days_source: daysSource,
      other_monthly: other, moving_costs: moving, lump_sums: lumps
    };
  }

  function validate(data) {
    var c = new Collector();
    var rawOffers;
    if (Array.isArray(data)) {
      rawOffers = data;
    } else if (isObj(data)) {
      Object.keys(data).forEach(function (k) {
        if (k !== 'offers' && k.charAt(0) !== '_') {
          c.warning('W_UNKNOWN_FIELD', null, k, 'unknown top-level field `' + k + '` was ignored.');
        }
      });
      rawOffers = get(data, 'offers');
    } else {
      rawOffers = null;
    }
    if (!Array.isArray(rawOffers)) {
      c.error('E_NO_OFFERS', null, 'offers', 'the file must be an object with an `offers` list (run `init` for an example).');
      return { offers: [], issues: c.issues };
    }
    if (rawOffers.length === 0) {
      c.error('E_NO_OFFERS', null, 'offers', 'the `offers` list is empty; add at least one offer.');
      return { offers: [], issues: c.issues };
    }
    var offers = [];
    var seen = {};
    rawOffers.forEach(function (o, i) {
      var norm = validateOffer(c, i + 1, o, seen);
      if (norm !== null) offers.push(norm);
    });
    return { offers: offers, issues: c.issues };
  }

  /* ===================== CORE: math (calc.py) ===================== */
  var TIE_THRESHOLD = 25;
  var RENT_SHIFT = 200;
  var WPM = TABLES.weeks_per_month;
  var WPY = TABLES.weeks_per_year;

  function round2(x) { return Math.floor(x * 100 + 0.5) / 100; }

  function addUp(values) {
    var total = 0;
    for (var i = 0; i < values.length; i++) total = total + values[i];
    return total;
  }

  function bracketTax(income, brackets) {
    var tax = 0, lower = 0;
    for (var i = 0; i < brackets.length; i++) {
      var limit = brackets[i][0], rate = brackets[i][1];
      if (income <= lower) break;
      var top = limit === null ? income : Math.min(income, limit);
      tax = tax + (top - lower) * rate;
      if (limit === null) break;
      lower = limit;
    }
    return tax;
  }

  function marginalRate(income, brackets) {
    for (var i = 0; i < brackets.length; i++) {
      var limit = brackets[i][0];
      if (limit === null || income < limit) return brackets[i][1];
    }
    return brackets[brackets.length - 1][1];
  }

  function annualIncomeTax(income, province) {
    var fb = TABLES.federal.brackets;
    var federal = bracketTax(income, fb) - TABLES.federal.basic_personal_amount * fb[0][1];
    if (federal < 0) federal = 0;
    if (province === 'Quebec') federal = federal * (1 - TABLES.quebec_abatement);
    var p = TABLES.provinces[province];
    var pb = p.brackets;
    var provincial = bracketTax(income, pb) - p.basic_personal_amount * pb[0][1];
    if (provincial < 0) provincial = 0;
    return [federal, provincial];
  }

  function combinedMarginalRate(income, province) {
    var fed = marginalRate(income, TABLES.federal.brackets);
    if (province === 'Quebec') fed = fed * (1 - TABLES.quebec_abatement);
    return fed + marginalRate(income, TABLES.provinces[province].brackets);
  }

  function grossForTerm(o) {
    if (o.pay_style === 'hourly') return o.hourly_rate * o.hours_per_week * o.term_weeks;
    return o.annual_salary * o.term_weeks / WPY;
  }

  function commutePerMonth(o) {
    if (o.commute_mode === 'transit') return o.transit_pass_per_month;
    if (o.commute_mode === 'driving') {
      return o.km_per_day * o.cost_per_km * o.days_per_week * WPM + o.parking_per_month;
    }
    return 0;
  }

  function amounts(list, onlyTaxable) {
    var out = [];
    list.forEach(function (i) { if (!onlyTaxable || i.taxable) out.push(i.amount); });
    return out;
  }

  function computeOffer(o) {
    var weeks = o.term_weeks;
    var province = o.province;
    var months = weeks / WPM;
    var yearShare = weeks / WPY;

    var gross = grossForTerm(o);
    var annualised = gross * WPY / weeks;
    var t = annualIncomeTax(annualised, province);
    var fedAnnual = t[0], provAnnual = t[1];
    var federalTax = fedAnnual * yearShare;
    var provincialTax = provAnnual * yearShare;

    var quebec = province === 'Quebec';
    var P = TABLES.pension;
    var pensionRate = quebec ? P.qpp_rate : P.cpp_rate;
    var pensionMax = (P.ympe - P.basic_exemption) * pensionRate;
    var pensionable = Math.min(gross, P.ympe) - P.basic_exemption * yearShare;
    if (pensionable < 0) pensionable = 0;
    var pension = Math.min(pensionable * pensionRate, pensionMax);

    var eiRate = quebec ? TABLES.ei.quebec_rate : TABLES.ei.rate;
    var ei = Math.min(gross, TABLES.ei.max_insurable) * eiRate;
    var qpip = quebec ? Math.min(gross, TABLES.qpip.max_insurable) * TABLES.qpip.rate : 0;

    var deductions = addUp([federalTax, provincialTax, pension, ei, qpip]);
    var net = gross - deductions;

    var commute = commutePerMonth(o);
    var other = addUp(amounts(o.other_monthly, false));
    var livingMonth = addUp([o.rent_per_month, commute, other]);
    var livingTerm = livingMonth * months;
    var moving = addUp(amounts(o.moving_costs, false));

    var lumpGross = addUp(amounts(o.lump_sums, false));
    var lumpTaxable = addUp(amounts(o.lump_sums, true));
    var lumpTax = 0;
    if (lumpTaxable > 0) {
      var t2 = annualIncomeTax(annualised + lumpTaxable, province);
      lumpTax = (t2[0] + t2[1]) - (fedAnnual + provAnnual);
    }
    var lumpNet = lumpGross - lumpTax;

    var takehomeTerm = net - livingTerm - moving + lumpNet;
    var annualTax = fedAnnual + provAnnual;

    return {
      label: o.label, city: o.city, province: province, arrangement: o.arrangement,
      pay_style: o.pay_style, term_weeks: weeks, term_months: months,
      gross_term: gross, gross_month: gross / months, annualised_income: annualised,
      federal_tax: federalTax, provincial_tax: provincialTax,
      pension: pension, pension_name: quebec ? 'QPP' : 'CPP', ei: ei, qpip: qpip,
      deductions_total: deductions,
      effective_deduction_rate: gross > 0 ? deductions / gross : 0,
      average_income_tax_rate: annualised > 0 ? annualTax / annualised : 0,
      marginal_tax_rate: combinedMarginalRate(annualised, province),
      net_term: net, net_month: net / months,
      rent_month: o.rent_per_month, commute_month: commute, other_month: other,
      living_month: livingMonth, living_term: livingTerm,
      moving_total: moving, moving_per_month: moving / months,
      lump_gross: lumpGross, lump_tax: lumpTax, lump_net: lumpNet,
      takehome_term: takehomeTerm, takehome_month: takehomeTerm / months,
      takehome_week: takehomeTerm / weeks,
      sources: {
        province: o.province_source, rent: o.rent_source, transit: o.transit_source,
        parking: o.parking_source, driving_days: o.days_source
      }
    };
  }

  function copy(o) { var c = {}; Object.keys(o).forEach(function (k) { c[k] = o[k]; }); return c; }
  function withPay(o, value) {
    var c = copy(o);
    if (c.pay_style === 'hourly') c.hourly_rate = value; else c.annual_salary = value;
    return c;
  }
  function withRent(o, rent) { var c = copy(o); c.rent_per_month = rent; return c; }
  function currentPay(o) { return o.pay_style === 'hourly' ? o.hourly_rate : o.annual_salary; }

  function money(x) {
    var r = round2(x);
    var sign = r < 0 ? '-' : '';
    var parts = Math.abs(r).toFixed(2).split('.');
    var whole = parts[0];
    var groups = [];
    while (whole.length > 3) {
      groups.unshift(whole.slice(-3));
      whole = whole.slice(0, -3);
    }
    groups.unshift(whole);
    return sign + '$' + groups.join(',') + '.' + parts[1];
  }

  function rank(results) {
    var order = results.map(function (_, i) { return i; });
    order.sort(function (a, b) { return results[b].takehome_month - results[a].takehome_month; });
    var best = results[order[0]];
    var rows = order.map(function (i, pos) {
      var gap = best.takehome_month - results[i].takehome_month;
      return {
        rank: pos + 1, index: i, label: results[i].label,
        gap_to_best_month: gap,
        about_tied: pos > 0 && round2(gap) <= TIE_THRESHOLD
      };
    });
    rows.forEach(function (row) { row.verdict = verdict(row, rows, results); });
    return rows;
  }

  function verdict(row, rows, results) {
    if (rows.length === 1) {
      return 'Only offer: ' + money(results[row.index].takehome_month) + '/month take-home.';
    }
    var best = rows[0];
    if (row.rank === 1) {
      var tied = rows.slice(1).filter(function (r) { return r.about_tied; }).map(function (r) { return r.label; });
      if (tied.length) {
        return 'Highest monthly take-home, but about tied with ' + tied.join(', ') +
          ' (within ' + money(TIE_THRESHOLD) + '/month): treat them as equal on money ' +
          'and decide on the job itself.';
      }
      var nxt = rows[1];
      return 'Best monthly take-home: ' + money(nxt.gap_to_best_month) + '/month more than ' + nxt.label + '.';
    }
    if (row.about_tied) {
      return 'About tied with ' + best.label + ': only ' + money(row.gap_to_best_month) +
        "/month behind, which is inside the estimate's margin.";
    }
    return money(row.gap_to_best_month) + '/month less take-home than ' + best.label + '.';
  }

  function breakeven(targetOffer, offer, iterations) {
    if (iterations === undefined) iterations = 100;
    var target = computeOffer(targetOffer).takehome_month;
    var now = currentPay(offer);
    var nowMonth = computeOffer(offer).takehome_month;
    function f(pay) { return computeOffer(withPay(offer, pay)).takehome_month; }
    var result = {
      target_label: targetOffer.label, label: offer.label, pay_style: offer.pay_style,
      current_pay: now, current_takehome_month: nowMonth, target_takehome_month: target,
      required_pay: null, change: null, change_pct: null, reachable: true
    };
    var required;
    if (f(0) >= target) {
      required = 0;
    } else {
      var lo = 0;
      var hi = now > 0 ? now * 2 : 1;
      var steps = 0;
      while (f(hi) < target && steps < 40) { hi = hi * 2; steps = steps + 1; }
      if (f(hi) < target) { result.reachable = false; return result; }
      for (var k = 0; k < iterations; k++) {
        var mid = (lo + hi) / 2;
        if (f(mid) < target) lo = mid; else hi = mid;
      }
      required = hi;
    }
    result.required_pay = required;
    result.change = required - now;
    result.change_pct = now > 0 ? (required - now) / now : null;
    return result;
  }

  function breakevenText(be) {
    var unit = be.pay_style === 'hourly' ? '/hour' : '/year';
    if (!be.reachable) {
      return 'No realistic ' + (be.pay_style === 'hourly' ? 'hourly rate' : 'salary') +
        ' lets ' + be.label + ' match ' + be.target_label + '.';
    }
    var need = Math.ceil(be.required_pay * 100) / 100;
    if (be.required_pay === 0) {
      return be.label + ' matches ' + be.target_label + ' even at zero pay (its costs are that much lower).';
    }
    var pct = '';
    if (be.change_pct !== null) {
      var tenths = Math.floor(Math.abs(be.change_pct) * 1000 + 0.5) / 10;
      pct = ' (' + (be.change >= 0 ? '+' : '-') + tenths.toFixed(1) + '%)';
    }
    if (be.change > 0) {
      return be.label + ' would need ' + money(need) + unit + ' instead of ' +
        money(be.current_pay) + unit + pct + ' to match the monthly take-home of ' +
        be.target_label + '.';
    }
    return be.label + ' already matches ' + be.target_label + '; it could pay as little as ' +
      money(need) + unit + ' instead of ' + money(be.current_pay) + unit + pct +
      ' and still keep up.';
  }

  function sensitivity(offers, results, index, shift) {
    if (shift === undefined) shift = RENT_SHIFT;
    var offer = offers[index];
    var out = { shift: shift, base: results[index].takehome_month };
    [['rent_up', shift], ['rent_down', -shift]].forEach(function (kd) {
      var newRent = offer.rent_per_month + kd[1];
      if (newRent < 0) newRent = 0;
      var r = computeOffer(withRent(offer, newRent));
      var trial = results.slice();
      trial[index] = r;
      var ranked = rank(trial);
      var newRank = ranked.filter(function (row) { return row.index === index; })[0].rank;
      out[kd[0]] = { rent: newRent, takehome_month: r.takehome_month, rank: newRank };
    });
    return out;
  }

  function compare(offers) {
    var results = offers.map(computeOffer);
    var ranking = rank(results);
    var bestIndex = ranking[0].index;
    var baseRank = {};
    ranking.forEach(function (row) { baseRank[row.index] = row.rank; });
    var sens = offers.map(function (_, i) {
      var s = sensitivity(offers, results, i);
      s.label = results[i].label;
      s.rank = baseRank[i];
      s.fragile = s.rent_up.rank !== s.rank || s.rent_down.rank !== s.rank;
      return s;
    });
    var pairs = ranking.slice(1).map(function (row) {
      var be = breakeven(offers[bestIndex], offers[row.index]);
      be.text = breakevenText(be);
      return be;
    });
    return { results: results, ranking: ranking, breakeven: pairs, sensitivity: sens };
  }

  function winnerFlipRentSwing(offers, cmp) {
    if (!cmp) cmp = compare(offers);
    if (cmp.ranking.length < 2) return null;
    var first = cmp.ranking[0];
    var second = cmp.ranking[1];
    var gap = second.gap_to_best_month;
    var secondOffer = offers[second.index];
    var flipAmount = Math.ceil(gap * 100) / 100;
    var secondCanDrop = secondOffer.rent_per_month >= gap;
    var summary;
    if (gap <= 0) {
      summary = first.label + ' and ' + second.label + ' are tied; any rent difference flips the winner.';
    } else if (secondCanDrop) {
      summary = 'Winner flips if ' + first.label + ' rent rises by ' + money(flipAmount) +
        '/month (or ' + second.label + ' rent drops by ' + money(flipAmount) + '/month).';
    } else {
      summary = 'Winner flips if ' + first.label + ' rent rises by ' + money(flipAmount) +
        '/month (even $0 rent on ' + second.label + ' would not overtake it alone).';
    }
    return {
      winner_label: first.label,
      runner_up_label: second.label,
      gap_month: gap,
      rent_swing_month: flipAmount,
      runner_up_drop_sufficient: secondCanDrop,
      about_tied: second.about_tied,
      fragile_at_200: cmp.sensitivity[first.index].fragile || cmp.sensitivity[second.index].fragile,
      summary: summary
    };
  }

  /* ===================== CORE: shareable URL state ===================== */
  function toBase64Url(str) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(str, 'utf8').toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    var bytes;
    if (typeof TextEncoder !== 'undefined') {
      bytes = new TextEncoder().encode(str);
    } else {
      var utf8 = unescape(encodeURIComponent(str));
      bytes = new Array(utf8.length);
      for (var i = 0; i < utf8.length; i++) bytes[i] = utf8.charCodeAt(i);
    }
    var bin = '';
    for (var j = 0; j < bytes.length; j++) bin += String.fromCharCode(bytes[j]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(b64) {
    if (typeof b64 !== 'string' || !b64 || !/^[A-Za-z0-9_-]+$/.test(b64)) return null;
    var norm = b64.replace(/-/g, '+').replace(/_/g, '/');
    while (norm.length % 4) norm += '=';
    try {
      if (typeof Buffer !== 'undefined') {
        return Buffer.from(norm, 'base64').toString('utf8');
      }
      var bin = atob(norm);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8').decode(bytes);
      }
      return decodeURIComponent(escape(bin));
    } catch (e) {
      return null;
    }
  }

  function stripCommentKeys(obj) {
    if (!isObj(obj)) return obj;
    var clean = {};
    Object.keys(obj).forEach(function (k) {
      if (k.charAt(0) !== '_') clean[k] = obj[k];
    });
    return clean;
  }

  function encodeShareState(input) {
    var list = Array.isArray(input) ? input : (isObj(input) && Array.isArray(input.offers) ? input.offers : []);
    var cleaned = list.filter(isObj).map(stripCommentKeys);
    return toBase64Url(JSON.stringify({ v: 1, offers: cleaned }));
  }

  function decodeShareState(encoded) {
    if (typeof encoded !== 'string' || !encoded.trim()) return null;
    var text = encoded.trim();
    var jsonStr = (text.charAt(0) === '{' || text.charAt(0) === '[') ? text : fromBase64Url(text);
    if (!jsonStr) return null;
    var parsed;
    try { parsed = JSON.parse(jsonStr); } catch (e) { return null; }
    var list = Array.isArray(parsed) ? parsed : (isObj(parsed) && Array.isArray(parsed.offers) ? parsed.offers : null);
    if (!Array.isArray(list) || list.length === 0) return null;
    var validObjs = list.filter(isObj);
    if (!validObjs.length) return null;
    return { v: 1, offers: validObjs };
  }

  function extractParam(segment, names) {
    if (!segment) return null;
    var clean = segment.replace(/^[?#]/, '');
    if (!clean) return null;
    var parts = clean.split('&');
    for (var n = 0; n < names.length; n++) {
      var prefix = names[n] + '=';
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].indexOf(prefix) === 0) {
          var raw = parts[i].slice(prefix.length);
          try { return decodeURIComponent(raw); } catch (e) { return raw; }
        }
      }
    }
    return null;
  }

  function parseShareUrl(urlOrFragment) {
    if (typeof urlOrFragment !== 'string' || !urlOrFragment.trim()) return null;
    var s = urlOrFragment.trim();
    var hashIdx = s.indexOf('#');
    var hashPart = hashIdx >= 0 ? s.slice(hashIdx + 1) : '';
    var beforeHash = hashIdx >= 0 ? s.slice(0, hashIdx) : s;
    var qIdx = beforeHash.indexOf('?');
    var queryPart = qIdx >= 0 ? beforeHash.slice(qIdx + 1) : '';
    var payload = extractParam(hashPart, ['state', 'offers']) || extractParam(queryPart, ['offers', 'state']);
    if (!payload) return null;
    return decodeShareState(payload);
  }

  function buildShareUrl(baseUrl, offers) {
    var base = String(baseUrl || '').split('#')[0];
    var qIdx = base.indexOf('?');
    if (qIdx >= 0) {
      var kept = base.slice(qIdx + 1).split('&').filter(function (part) {
        return part && part.indexOf('offers=') !== 0 && part.indexOf('state=') !== 0;
      });
      base = base.slice(0, qIdx) + (kept.length ? '?' + kept.join('&') : '');
    }
    return base + '#state=' + encodeShareState(offers);
  }

  function formatItemsForTextarea(list, allowTaxable) {
    if (!Array.isArray(list)) return '';
    return list.map(function (item) {
      if (!isObj(item)) return '';
      var line = (item.name != null ? String(item.name) : '') + ', ' +
        (item.amount != null ? String(item.amount) : '');
      if (allowTaxable && item.taxable === false) line += ', untaxed';
      return line;
    }).filter(Boolean).join('\n');
  }

  function offerToCardState(raw) {
    raw = isObj(raw) ? raw : {};
    var city = raw.city != null ? String(raw.city) : '';
    var preset = findPreset(city)[1];
    var isSalary = raw.annual_salary != null && raw.hourly_rate == null && raw.hours_per_week == null;
    var commute = isObj(raw.commute) ? raw.commute : {};
    var mode = commute.mode || (raw.arrangement === 'remote' ? 'none' : 'transit');
    var rentIsPreset = (raw.rent_per_month === undefined || raw.rent_per_month === null) && !!preset;
    var transitIsPreset = mode === 'transit' &&
      (commute.transit_pass_per_month === undefined || commute.transit_pass_per_month === null) && !!preset;
    return {
      label: raw.label != null ? String(raw.label) : '',
      city: city,
      province: raw.province != null ? String(raw.province) : (preset ? preset.province : ''),
      pay_style: isSalary ? 'salary' : 'hourly',
      hourly_rate: raw.hourly_rate != null ? String(raw.hourly_rate) : '',
      hours_per_week: raw.hours_per_week != null ? String(raw.hours_per_week) : '',
      annual_salary: raw.annual_salary != null ? String(raw.annual_salary) : '',
      term_weeks: raw.term_weeks != null ? String(raw.term_weeks) : '16',
      arrangement: raw.arrangement || 'onsite',
      rent: rentIsPreset ? '' : (raw.rent_per_month != null ? String(raw.rent_per_month) : ''),
      rent_preset: rentIsPreset,
      mode: mode,
      transit: transitIsPreset ? '' : (commute.transit_pass_per_month != null ? String(commute.transit_pass_per_month) : ''),
      transit_preset: transitIsPreset,
      km: commute.km_per_day != null ? String(commute.km_per_day) : '',
      cost_km: commute.cost_per_km != null ? String(commute.cost_per_km) : '',
      parking: commute.parking_per_month != null ? String(commute.parking_per_month) : '',
      days: commute.days_per_week != null ? String(commute.days_per_week) : '',
      other: formatItemsForTextarea(raw.other_monthly, false),
      moving: formatItemsForTextarea(raw.moving_costs, false),
      lumps: formatItemsForTextarea(raw.lump_sums, true)
    };
  }

  var CORE = {
    TABLES: TABLES, PRESETS: PRESETS, TIE_THRESHOLD: TIE_THRESHOLD, RENT_SHIFT: RENT_SHIFT,
    findPreset: findPreset, validate: validate, round2: round2, money: money,
    computeOffer: computeOffer, rank: rank, breakeven: breakeven, breakevenText: breakevenText,
    sensitivity: sensitivity, compare: compare, withPay: withPay,
    winnerFlipRentSwing: winnerFlipRentSwing,
    encodeShareState: encodeShareState, decodeShareState: decodeShareState,
    parseShareUrl: parseShareUrl, buildShareUrl: buildShareUrl, offerToCardState: offerToCardState
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CORE;
  root.CoopCore = CORE;

})(typeof globalThis !== 'undefined' ? globalThis : this);
