/* Invicta Digital Twin - Liwa date palm plot
 * Simple root-zone water + salt balance (daily step).
 * Units: water in mm (= L/m2), salinity in dS/m, salt state S in dS/m * mm.
 * ECe = S / SPw, where SPw = water held at saturation-extract (spRatio * field capacity water).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Twin = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  var DEFAULTS = {
    zrM: 1.0,            // effective root depth, m (date palm, sandy soil)
    fc: 0.12,            // field capacity, m3/m3 (Liwa dune sand, typical)
    wp: 0.04,            // wilting point, m3/m3
    spRatio: 2.0,        // saturation-extract water / field-capacity water
    kc: 0.95,            // FAO-56 date palm crop coefficient
    ecThreshold: 4.0,    // date palm ECe threshold, dS/m (FAO-29)
    slopePctPerDs: 3.6,  // % yield loss per dS/m above threshold (FAO-29)
    areaPerTreeM2: 64,   // 8 m x 8 m spacing
    horizon: 14,         // forecast days
    targetFrac: 0.75     // flush target = 75% of threshold
  };

  // Typical Liwa reference ET (mm/day) by month, offline fallback only
  var TYPICAL_ET0 = [3.0, 4.0, 5.5, 7.0, 8.5, 9.5, 9.5, 9.0, 7.5, 5.5, 4.0, 3.0];

  function cfg(o) { return Object.assign({}, DEFAULTS, o || {}); }
  function fcMm(c) { return c.fc * c.zrM * 1000; }
  function wpMm(c) { return c.wp * c.zrM * 1000; }
  function tawMm(c) { return fcMm(c) - wpMm(c); }
  function spMm(c) { return c.spRatio * fcMm(c); }
  function avg(a) { return a.reduce(function (x, y) { return x + y; }, 0) / a.length; }
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }

  // Fraction of plant-available water allowed to be used before irrigating.
  // Heuristic: saltier water -> keep soil wetter (irrigate more often) to dilute salts.
  function allowedDepletion(ecw) {
    if (ecw < 1.5) return 0.5;
    if (ecw < 3) return 0.4;
    if (ecw < 5) return 0.3;
    return 0.25;
  }

  // FAO-29 leaching requirement LR = ECw / (5*ECe_threshold - ECw), capped.
  function leachingRequirement(ecw, thr) {
    var d = 5 * thr - ecw;
    if (d <= 0) return 0.6;
    return Math.min(0.6, ecw / d);
  }

  function cropWater(et0, c) { return et0 * c.kc; }

  function moistureStatus(theta, c, ecw) {
    var p = allowedDepletion(ecw);
    var taw = tawMm(c);
    var dep = Math.max(0, (c.fc - theta) * c.zrM * 1000);
    var trig = p * taw;
    return {
      p: p, taw: taw, depletionMm: dep, triggerMm: trig,
      sufficient: dep < trig,
      thetaTrigger: c.fc - p * (c.fc - c.wp),
      availablePct: Math.max(0, Math.min(100, 100 * (1 - dep / taw)))
    };
  }

  function initState(theta, ece, c) {
    var t = Math.max(c.wp, Math.min(c.fc, theta));
    return { W: t * c.zrM * 1000, S: ece * spMm(c) };
  }
  function eceOf(st, c) { return st.S / spMm(c); }

  // One day: irrigation I (mm, salinity ecw), rain (mm, EC~0), crop ET etc (mm)
  function step(st, I, etc, rain, ecw, c) {
    var W = st.W + I + rain - etc;
    var S = st.S + I * ecw;
    var stress = 0, drain = 0;
    var wp = wpMm(c), fc = fcMm(c);
    if (W < wp) { stress = wp - W; W = wp; }
    if (W > fc) {
      drain = W - fc;
      var conc = S / W;           // well-mixed soil water
      S -= drain * conc;
      W = fc;
    }
    return { W: W, S: S, drain: drain, stress: stress };
  }

  function simulate(st0, days, factor, usualMm, ecw, c) {
    var st = { W: st0.W, S: st0.S };
    var rz = c.zrM * 1000;
    var out = { ece: [eceOf(st, c)], theta: [st.W / rz], drain: [], stress: 0 };
    for (var i = 0; i < days.length; i++) {
      var etc = days[i].et0 * c.kc;
      var r = step(st, usualMm * factor, etc, days[i].rain || 0, ecw, c);
      st = { W: r.W, S: r.S };
      out.ece.push(eceOf(st, c));
      out.theta.push(st.W / rz);
      out.drain.push(r.drain);
      out.stress += r.stress;
    }
    out.final = out.ece[out.ece.length - 1];
    out.minTheta = Math.min.apply(null, out.theta);
    out.drainTotal = sum(out.drain);
    out.irrigationTotal = usualMm * factor * days.length;
    out.yieldLossPct = Math.min(100, Math.max(0, out.final - c.ecThreshold) * c.slopePctPerDs);
    return out;
  }

  // Smallest one-off irrigation depth (mm) that brings ECe down to target.
  // Mixed-reservoir model, so this is conservative for sandy soil.
  function flushDepthMm(st0, ecw, c, target) {
    var floor = ecw * fcMm(c) / spMm(c);      // ECe that irrigation water alone would give
    if (target <= floor + 0.05) return null;
    for (var x = 10; x <= 600; x += 5) {
      var r = step(st0, x, 0, 0, ecw, c);
      if (eceOf(r, c) <= target) return x;
    }
    return null;
  }

  // Irrigation frequency vs water salinity
  function frequencyTable(etc, c, ecws) {
    return (ecws || [1, 2, 3, 5, 8]).map(function (ecw) {
      var p = allowedDepletion(ecw);
      var lr = leachingRequirement(ecw, c.ecThreshold);
      var interval = Math.max(1, Math.floor(p * tawMm(c) / Math.max(etc, 0.1)));
      return { ecw: ecw, p: p, lr: lr, intervalDays: interval,
               grossMm: etc * interval / (1 - lr) };
    });
  }

  // slope in dS/m per day from dated readings (first vs last in last 14 days)
  function measuredTrend(readings) {
    if (!readings || readings.length < 2) return null;
    var rs = readings.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var a = rs[0], b = rs[rs.length - 1];
    var days = (new Date(b.date) - new Date(a.date)) / 86400000;
    if (!(days > 0)) return null;
    return (b.ece - a.ece) / days;
  }

  function analyse(inp) {
    var c = cfg(inp.cfg);
    var ecw = inp.ecw;
    var days = inp.days.slice(0, c.horizon);
    var etcToday = cropWater(days[0].et0, c);
    var etcAvg = cropWater(avg(days.map(function (d) { return d.et0; })), c);
    var usual = inp.usualMm > 0 ? inp.usualMm : etcAvg;
    var st0 = initState(inp.theta, inp.ece, c);
    var mo = moistureStatus(inp.theta, c, ecw);
    var base = simulate(st0, days, 1.0, usual, ecw, c);
    var less = simulate(st0, days, 0.8, usual, ecw, c);
    var lr = leachingRequirement(ecw, c.ecThreshold);
    var target = Math.min(c.targetFrac * c.ecThreshold, inp.ece * 0.9);
    var flush = flushDepthMm(st0, ecw, c, target);
    var trend = measuredTrend(inp.readings);
    var thr = c.ecThreshold;
    var rise = base.final - inp.ece;
    var risingByData = trend !== null && trend * c.horizon >= 0.25;
    var level;
    if (inp.ece >= thr || base.final >= thr) level = 'critical';
    else if ((rise >= 0.25 || risingByData) && Math.max(base.final, inp.ece) >= 0.6 * thr) level = 'rising';
    else if (rise >= 0.25 || risingByData) level = 'watch';
    else level = 'ok';
    var freq = frequencyTable(etcToday, c);
    var mine = moistureStatus(inp.theta, c, ecw);
    var interval = Math.max(1, Math.floor(mine.p * tawMm(c) / Math.max(etcToday, 0.1)));
    var res = {
      cfg: c, etcToday: etcToday, etcAvg: etcAvg, usualMm: usual,
      moisture: mo, base: base, less: less, lr: lr, flushMm: flush, flushTarget: target,
      trend: trend, level: level, projectedRise: rise,
      leachRequired: level === 'critical' || level === 'rising',
      freqTable: freq,
      recommended: { p: mine.p, intervalDays: interval,
                     grossMm: etcToday * interval / (1 - lr) }
    };
    res.alert = alertMessage(res, inp);
    return res;
  }

  function r1(x) { return (Math.round(x * 10) / 10).toString(); }
  function r0(x) { return Math.round(x).toString(); }

  function alertMessage(res, inp) {
    var c = res.cfg, a = c.areaPerTreeM2;
    var lines = [], en = [];
    var f = res.flushMm;
    var fL = f ? r0(f * a) : null;
    if (res.level === 'critical') {
      if (f) {
        lines.push('تحذير: الملوحة فوق حد تحمّل النخيل (' + r1(inp.ece) + ' ديسيسيمنز/م). نفّذ ريّة غسيل الآن بحوالي ' + fL + ' لتر لكل نخلة.');
        en.push('Warning: salt is above the date palm limit. Do a flushing irrigation now (~' + fL + ' L per tree).');
      } else {
        lines.push('تحذير: الملوحة عالية وماء الري شديد الملوحة؛ الغسيل به لن يكفي. استخدم مصدر ماء أقل ملوحة.');
        en.push('Warning: salt is high and the irrigation water is too salty to flush with. Use a less saline source.');
      }
    } else if (res.level === 'rising') {
      if (f) {
        lines.push('الملوحة في ارتفاع، أضف ريّة غسيل بحوالي ' + fL + ' لتر لكل نخلة.');
        en.push('Salt is rising, add a flushing irrigation (~' + fL + ' L per tree).');
      } else {
        lines.push('الملوحة في ارتفاع وماء الري مالح؛ فكّر في مصدر ماء أقل ملوحة.');
        en.push('Salt is rising and the water is saline; consider a less saline source.');
      }
    } else if (res.level === 'watch') {
      lines.push('الملوحة ترتفع ببطء، تابع القراءات.');
      en.push('Salt is rising slowly, keep monitoring.');
    } else {
      lines.push('الملوحة مستقرة. استمر في الري المعتاد.');
      en.push('Salt is stable. Keep your usual irrigation.');
    }
    if (!res.moisture.sufficient) {
      var L = r0(res.moisture.depletionMm * a);
      lines.push('رطوبة التربة منخفضة، اسقِ اليوم بحوالي ' + L + ' لتر لكل نخلة.');
      en.push('Soil moisture is low, irrigate today (~' + L + ' L per tree).');
    }
    return { level: res.level, ar: lines, en: en };
  }

  return {
    DEFAULTS: DEFAULTS, TYPICAL_ET0: TYPICAL_ET0, cfg: cfg,
    fcMm: fcMm, wpMm: wpMm, tawMm: tawMm, spMm: spMm,
    allowedDepletion: allowedDepletion, leachingRequirement: leachingRequirement,
    cropWater: cropWater, moistureStatus: moistureStatus,
    initState: initState, eceOf: eceOf, step: step, simulate: simulate,
    flushDepthMm: flushDepthMm, frequencyTable: frequencyTable,
    measuredTrend: measuredTrend, analyse: analyse, alertMessage: alertMessage
  };
});
