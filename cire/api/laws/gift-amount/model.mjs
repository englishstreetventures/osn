function word_to_u32(w) {
  let x = 0;
  for (let i = 0; w.$ === "WCon"; i++) {
    x |= Number(w.head) << i;
    w = w.tail;
  }
  return x >>> 0;
}

function u32_to_word(x) {
  let w = {$: "WNil"};
  for (let i = 31; i >= 0; i--) {
    w = {$: "WCon", head: ((x >>> i) & 1) === 1, tail: w};
  }
  return w;
}

function cmp_new(a, b) {
  return {$: a < b ? "LT" : a === b ? "EQ" : "GT"};
}

function tup_new(a, b) {
  return {$: "Tuple", fst: a, snd: b};
}

function nat_divmod(a, b) {
  return tup_new(b && Math.trunc(a / b), b ? a % b : a);
}

function nat_chk(n) {
  if (n > 281474976710655) {
    throw "bend: a Nat past the largest immediate 2^48-1";
  }
  return n;
}

function nat_in(n) {
  if (!Number.isInteger(n) || n < 0 || n > 2 ** 53) {
    throw "bend: expected a Nat host number: an integer from 0 to 2^53";
  }
  return n;
}

function f32_show(x) {
  let s = "nan";
  for (let p = 1; x === x && p <= 9 && f32_round(s) !== x; p += 1) {
    s = String(Number(x.toExponential(p - 1)));
  }
  return (Object.is(x, -0) ? "-0" : s).replace("Infinity", "inf");
}

function f32_bits(x) {
  return new Uint32Array(new Float32Array([x]).buffer)[0];
}

function f32_from_bits(u) {
  return new Float32Array(new Uint32Array([u]).buffer)[0];
}

function f32_read(s) {
  const re = /^[\t\n\v\f\r ]*[+-]?((\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?|inf(inity)?|nan)$/i;
  return re.test(s) ? {$: "Some", value: f32_round(
    s.replace(/inf\w*/i, "Infinity"))} : {$: "None"};
}

const f32_round = function f32_round(s) {
  const d = Number(s);
  const a = Math.abs(d);
  const f = Math.fround(a);
  const g = 2 * a - Math.min(f, 2 ** 128);
  if (g === f || Math.fround(g) !== g || g === Infinity) {
    return Math.sign(d) * f;
  }
  let k = 0;
  while (a * 2 ** k % 1 !== 0) {
    k += 1;
  }
  const [, i, r, e] = /(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(s);
  const n = Number(e ?? 0) - r.length;
  const x = BigInt(i + r) * 2n ** BigInt(k) * 10n ** BigInt(Math.max(n, 0));
  const y = BigInt(a * 2 ** k) * 10n ** BigInt(Math.max(-n, 0));
  return Math.sign(d) * (x === y || x > y !== g > f ? f : g);
};

const char_new = function char_new(c) {
  return c < 55296 || c >= 57344 && c <= 1114111 ? String.fromCodePoint(c) : String.fromCharCode(56320, c >>> 22, c >>> 11 & 2047, c & 2047);
};

function char_len(s, at = 0) {
  return s[at] === "\uDC00" ? 4 : s.codePointAt(at) > 0xFFFF ? 2 : 1;
}

function char_code(s) {
  return s.length < 4 ? s.codePointAt(0)
    : (s.charCodeAt(1) << 22 | s.charCodeAt(2) << 11 | s.charCodeAt(3)) >>> 0;
}

function string_contains(s, p) {
  // A match starts at a Char, not inside a packed U32 code.
  for (let at = 0; at <= s.length; at += char_len(s, at)) {
    if (s.startsWith(p, at)) {
      return true;
    }
  }
  return false;
}

function str_out(s) {
  return s.replace(/\uDC00[^]{3}/gu, "\uFFFD");
}

function str_in(s) {
  return s.replace(/\p{Cs}/gu, "\uFFFD");
}

// Array
// =====

function array_new(d, v, lgs) {
  if (d > 31 - lgs) {
    throw "bend: an array past the deepest block class 31 (depth + log2 words per cell)";
  }
  return Array(2 ** d).fill(v);
}

function array_node(a, b) {
  if (a.length !== b.length) {
    throw "bend: runtime fail-stop";
  }
  return a.concat(b);
}

function array_rmw(a, i, f) {
  const old = a[i %= a.length];
  a[i] = f(old);
  return tup_new(a, old);
}

// Run
// ===

function run_tail(f, x) {
  return {$: "$JMP", f: f.j?.f === f ? f.j : f, x};
}

function run_clo(j) {
  const f = (x) => run_loop(j(x));
  f.j = j;
  j.f = f;
  return f;
}

function run_loop(r) {
  while (r !== null && typeof r === "object" && r.$ === "$JMP") {
    r = r.f(r.x);
  }
  return r;
}

function run_lib(f, n) {
  return (...a) => a.length < n ? run_lib((...b) => f(...a, ...b), n - a.length)
    : run_loop(f(...a));
}

// Effect
// ======

const $0eff = Object.create(null);
const io_file_append = new Set();

function io_eff(k, run) {
  if (arguments.length > 2) {
    throw new Error("bend: " + k + " takes no need: an effect that waits parks itself");
  }
  if (k in $0eff) {
    throw new Error("bend: two effects register " + k);
  }
  $0eff[k] = run;
}
// Program
// =======

function $____________tools_bend_amount_value(_ds_0) {
  if (_ds_0.$ === "Nil") {
    return 0;
  } else {
    const _d_0 = _ds_0["head"];
    const _rest_0 = _ds_0["tail"];
    const _x_0 = $$____________tools_bend_amount_value(_rest_0);
    const _x_1 = nat_chk(_x_0 * 10);
    return nat_chk(_d_0 + _x_1);
  }
}

function $____________tools_bend_amount_some(_ds_0) {
  if (_ds_0.$ === "Nil") {
    return false;
  } else {
    return true;
  }
}

function $____________tools_bend_amount_zeros(_ds_0) {
  if (_ds_0.$ === "Nil") {
    return true;
  } else {
    const _d_0 = _ds_0["head"];
    const _rest_0 = _ds_0["tail"];
    return $Bool_and($$Nat_is_eq(_d_0, 0), $$____________tools_bend_amount_zeros(_rest_0));
  }
}

function $____________tools_bend_amount_count(_ds_0) {
  if (_ds_0.$ === "Nil") {
    return 0;
  } else {
    const _rest_0 = _ds_0["tail"];
    return nat_chk($$____________tools_bend_amount_count(_rest_0) + 1);
  }
}

function $____________tools_bend_amount_join(_ds_0, _es_0) {
  if (_ds_0.$ === "Nil") {
    return _es_0;
  } else {
    const _d_0 = _ds_0["head"];
    const _rest_0 = _ds_0["tail"];
    return {$: "Con", "head": _d_0, "tail": $$____________tools_bend_amount_join(_rest_0, _es_0)};
  }
}

function $____________tools_bend_amount_padded(_k_0, _ds_0) {
  if (_k_0 == 0) {
    return _ds_0;
  } else {
    const _p_0 = (_k_0 - 1);
    return {$: "Con", "head": 0, "tail": $$____________tools_bend_amount_padded(_p_0, _ds_0)};
  }
}

function $____________tools_bend_amount_unblank($0) {
  for (;;) {
    {
      const _t_0 = $0;
      if (_t_0.$ === "Nil") {
        return {$: "Nil"};
      } else {
        const _t_1 = _t_0["head"];
        if (_t_1.$ === "Digit") {
          const _d_0 = _t_1["d"];
          const _rest_0 = _t_0["tail"];
          return {$: "Con", "head": {$: "Digit", "d": _d_0}, "tail": _rest_0};
        } else if (_t_1.$ === "Point") {
          const _rest_1 = _t_0["tail"];
          return {$: "Con", "head": {$: "Point"}, "tail": _rest_1};
        } else if (_t_1.$ === "Blank") {
          const _rest_2 = _t_0["tail"];
          $0 = _rest_2;
          continue;
        } else {
          const _rest_3 = _t_0["tail"];
          return {$: "Con", "head": {$: "Other"}, "tail": _rest_3};
        }
      }
    }
  }
}

function $____________tools_bend_amount_all_blank($0) {
  for (;;) {
    {
      const _t_0 = $0;
      if (_t_0.$ === "Nil") {
        return true;
      } else {
        const _t_1 = _t_0["head"];
        if (_t_1.$ === "Digit") {
          return false;
        } else if (_t_1.$ === "Point") {
          return false;
        } else if (_t_1.$ === "Blank") {
          const _rest_2 = _t_0["tail"];
          $0 = _rest_2;
          continue;
        } else {
          return false;
        }
      }
    }
  }
}

function $____________tools_bend_amount_lead(_t_0) {
  if (_t_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _t_1 = _t_0["head"];
    if (_t_1.$ === "Digit") {
      const _d_0 = _t_1["d"];
      const _rest_0 = _t_0["tail"];
      return {$: "Con", "head": _d_0, "tail": $$____________tools_bend_amount_lead(_rest_0)};
    } else if (_t_1.$ === "Point") {
      return {$: "Nil"};
    } else if (_t_1.$ === "Blank") {
      return {$: "Nil"};
    } else {
      return {$: "Nil"};
    }
  }
}

function $____________tools_bend_amount_after($0) {
  for (;;) {
    {
      const _t_0 = $0;
      if (_t_0.$ === "Nil") {
        return {$: "Nil"};
      } else {
        const _t_1 = _t_0["head"];
        if (_t_1.$ === "Digit") {
          const _rest_0 = _t_0["tail"];
          $0 = _rest_0;
          continue;
        } else if (_t_1.$ === "Point") {
          const _rest_1 = _t_0["tail"];
          return {$: "Con", "head": {$: "Point"}, "tail": _rest_1};
        } else if (_t_1.$ === "Blank") {
          const _rest_2 = _t_0["tail"];
          return {$: "Con", "head": {$: "Blank"}, "tail": _rest_2};
        } else {
          const _rest_3 = _t_0["tail"];
          return {$: "Con", "head": {$: "Other"}, "tail": _rest_3};
        }
      }
    }
  }
}

function $____________tools_bend_amount_capped(_within_0, _n_0) {
  if (_within_0) {
    return {$: "Stored", "minor": _n_0};
  } else {
    return {$: "TooHigh"};
  }
}

function $____________tools_bend_amount_limited(_limit_0, _n_0) {
  return $____________tools_bend_amount_capped($$Nat_is_le(_n_0, _limit_0), _n_0);
}

function $____________tools_bend_amount_sized(_fits_0, _limit_0, _decimals_0, _fraction_0, _whole_0) {
  if (_fits_0) {
    const _x_0 = $$____________tools_bend_amount_count(_fraction_0);
    return $____________tools_bend_amount_limited(_limit_0, $$____________tools_bend_amount_value($$____________tools_bend_amount_padded((_decimals_0 < _x_0 ? 0 : _decimals_0 - _x_0), $$____________tools_bend_amount_join(_fraction_0, _whole_0))));
  } else {
    return {$: "TooFine"};
  }
}

function $____________tools_bend_amount_judged(_plain_0, _limit_0, _decimals_0, _fraction_0, _whole_0) {
  if (_plain_0) {
    return $____________tools_bend_amount_sized($$Nat_is_le($$____________tools_bend_amount_count(_fraction_0), _decimals_0), _limit_0, _decimals_0, _fraction_0, _whole_0);
  } else {
    return {$: "NotPlain"};
  }
}

function $____________tools_bend_amount_parted(_rest_0, _limit_0, _decimals_0, _ds_0) {
  if (_rest_0.$ === "Nil") {
    return $____________tools_bend_amount_judged($$____________tools_bend_amount_some(_ds_0), _limit_0, _decimals_0, {$: "Nil"}, _ds_0);
  } else {
    const _t_0 = _rest_0["head"];
    if (_t_0.$ === "Digit") {
      return {$: "NotPlain"};
    } else if (_t_0.$ === "Point") {
      const _more_1 = _rest_0["tail"];
      const _x_0 = $$____________tools_bend_amount_some(_ds_0);
      const _x_1 = $$____________tools_bend_amount_some($$____________tools_bend_amount_lead(_more_1));
      return $____________tools_bend_amount_judged($$Bool_and((_x_0 || _x_1), $$____________tools_bend_amount_all_blank($$____________tools_bend_amount_after(_more_1))), _limit_0, _decimals_0, _ds_0, $$____________tools_bend_amount_lead(_more_1));
    } else if (_t_0.$ === "Blank") {
      const _more_2 = _rest_0["tail"];
      return $____________tools_bend_amount_judged($$Bool_and($$____________tools_bend_amount_some(_ds_0), $$____________tools_bend_amount_all_blank(_more_2)), _limit_0, _decimals_0, {$: "Nil"}, _ds_0);
    } else {
      return {$: "NotPlain"};
    }
  }
}

function $____________tools_bend_amount_trimmed(_t_0, _limit_0, _decimals_0) {
  if (_t_0.$ === "Nil") {
    return {$: "Missing"};
  } else {
    const _c_0 = _t_0["head"];
    const _rest_0 = _t_0["tail"];
    return $____________tools_bend_amount_parted($$____________tools_bend_amount_after({$: "Con", "head": _c_0, "tail": _rest_0}), _limit_0, _decimals_0, $$____________tools_bend_amount_lead({$: "Con", "head": _c_0, "tail": _rest_0}));
  }
}

function $____________tools_bend_amount_read(_limit_0, _decimals_0, _t_0) {
  return $____________tools_bend_amount_trimmed($$____________tools_bend_amount_unblank(_t_0), _limit_0, _decimals_0);
}

function $____________tools_bend_amount_marks(_ds_0) {
  if (_ds_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _d_0 = _ds_0["head"];
    const _rest_0 = _ds_0["tail"];
    return {$: "Con", "head": {$: "Digit", "d": _d_0}, "tail": $$____________tools_bend_amount_marks(_rest_0)};
  }
}

function $____________tools_bend_amount_pointed(_fraction_0, _whole_0) {
  if (_fraction_0.$ === "Nil") {
    return {$: "Con", "head": {$: "Point"}, "tail": $$____________tools_bend_amount_marks(_whole_0)};
  } else {
    const _d_0 = _fraction_0["head"];
    const _rest_0 = _fraction_0["tail"];
    return {$: "Con", "head": {$: "Digit", "d": _d_0}, "tail": $$____________tools_bend_amount_pointed(_rest_0, _whole_0)};
  }
}

function $____________tools_bend_amount_low(_k_0, _n_0) {
  if (_k_0 == 0) {
    return {$: "Nil"};
  } else {
    const _p_0 = (_k_0 - 1);
    return {$: "Con", "head": $$Nat_mod(_n_0, 10), "tail": $$____________tools_bend_amount_low(_p_0, $$Nat_div(_n_0, 10))};
  }
}

function $____________tools_bend_amount_high($0, $1) {
  for (;;) {
    {
      const _k_0 = $0;
      const _n_0 = $1;
      if (_k_0 == 0) {
        return _n_0;
      } else {
        const _p_0 = (_k_0 - 1);
        $0 = _p_0;
        $1 = $$Nat_div(_n_0, 10);
        continue;
      }
    }
  }
}

function $____________tools_bend_amount_digits(_fuel_0, _n_0) {
  if (_fuel_0 == 0) {
    return {$: "Nil"};
  } else {
    const _f_0 = (_fuel_0 - 1);
    if (_n_0 == 0) {
      return {$: "Nil"};
    } else {
      return {$: "Con", "head": $$Nat_mod(_n_0, 10), "tail": $$____________tools_bend_amount_digits(_f_0, $$Nat_div(_n_0, 10))};
    }
  }
}

function $____________tools_bend_amount_or_zero(_ds_0) {
  if (_ds_0.$ === "Nil") {
    return {$: "Con", "head": 0, "tail": {$: "Nil"}};
  } else {
    const _d_0 = _ds_0["head"];
    const _rest_0 = _ds_0["tail"];
    return {$: "Con", "head": _d_0, "tail": _rest_0};
  }
}

function $____________tools_bend_amount_numeral(_n_0) {
  return $____________tools_bend_amount_or_zero($$____________tools_bend_amount_digits(_n_0, _n_0));
}

function $____________tools_bend_amount_short_or_full(_is_whole_0, _fraction_0, _whole_0) {
  if (_is_whole_0) {
    return $____________tools_bend_amount_marks(_whole_0);
  } else {
    return $____________tools_bend_amount_pointed(_fraction_0, _whole_0);
  }
}

function $____________tools_bend_amount_shown(_decimals_0, _n_0) {
  return $____________tools_bend_amount_short_or_full($$____________tools_bend_amount_zeros($$____________tools_bend_amount_low(_decimals_0, _n_0)), $$____________tools_bend_amount_low(_decimals_0, _n_0), $$____________tools_bend_amount_numeral($$____________tools_bend_amount_high(_decimals_0, _n_0)));
}

function $____________tools_bend_amount_printed(_decimals_0, _n_0) {
  if (_decimals_0 == 0) {
    return $____________tools_bend_amount_marks($$____________tools_bend_amount_numeral(_n_0));
  } else {
    return $____________tools_bend_amount_pointed($$____________tools_bend_amount_low(_decimals_0, _n_0), $$____________tools_bend_amount_numeral($$____________tools_bend_amount_high(_decimals_0, _n_0)));
  }
}

function $gift_carry(_up_0, _n_0) {
  if (_up_0) {
    return nat_chk(_n_0 + 1);
  } else {
    return _n_0;
  }
}

function $gift_rounded($0, $1, $2) {
  for (;;) {
    {
      const _k_0 = $0;
      const _ds_0 = $1;
      const _cut_0 = $2;
      if (_k_0 == 0) {
        return $gift_carry($$Nat_is_le(5, _cut_0), $$____________tools_bend_amount_value(_ds_0));
      } else {
        const _p_0 = (_k_0 - 1);
        if (_ds_0.$ === "Nil") {
          return 0;
        } else {
          const _d_0 = _ds_0["head"];
          const _rest_0 = _ds_0["tail"];
          $0 = _p_0;
          $1 = _rest_0;
          $2 = _d_0;
          continue;
        }
      }
    }
  }
}

function $gift_raised(_k_0, _n_0) {
  if (_k_0 == 0) {
    return _n_0;
  } else {
    const _p_0 = (_k_0 - 1);
    const _x_0 = $$gift_raised(_p_0, _n_0);
    return nat_chk(_x_0 * 10);
  }
}

function $gift_units(_fits_0, _decimals_0, _fraction_0, _whole_0) {
  if (_fits_0) {
    const _x_0 = $$____________tools_bend_amount_count(_fraction_0);
    return $____________tools_bend_amount_value($$____________tools_bend_amount_padded((_decimals_0 < _x_0 ? 0 : _decimals_0 - _x_0), $$____________tools_bend_amount_join(_fraction_0, _whole_0)));
  } else {
    const _x_1 = $$____________tools_bend_amount_count(_fraction_0);
    return $gift_rounded((_x_1 < _decimals_0 ? 0 : _x_1 - _decimals_0), $$____________tools_bend_amount_join(_fraction_0, _whole_0), 0);
  }
}

function $gift_kept(_plain_0, _fraction_0, _whole_0) {
  if (_plain_0) {
    return {$: "Plain", "fraction": _fraction_0, "whole": _whole_0};
  } else {
    return {$: "Odd"};
  }
}

function $gift_parted(_rest_0, _ds_0) {
  if (_rest_0.$ === "Nil") {
    return $gift_kept($$____________tools_bend_amount_some(_ds_0), {$: "Nil"}, _ds_0);
  } else {
    const _t_0 = _rest_0["head"];
    if (_t_0.$ === "Digit") {
      return {$: "Odd"};
    } else if (_t_0.$ === "Point") {
      const _more_1 = _rest_0["tail"];
      const _x_0 = $$____________tools_bend_amount_some(_ds_0);
      const _x_1 = $$____________tools_bend_amount_some($$____________tools_bend_amount_lead(_more_1));
      return $gift_kept($$Bool_and((_x_0 || _x_1), $$____________tools_bend_amount_all_blank($$____________tools_bend_amount_after(_more_1))), _ds_0, $$____________tools_bend_amount_lead(_more_1));
    } else if (_t_0.$ === "Blank") {
      const _more_2 = _rest_0["tail"];
      return $gift_kept($$Bool_and($$____________tools_bend_amount_some(_ds_0), $$____________tools_bend_amount_all_blank(_more_2)), {$: "Nil"}, _ds_0);
    } else {
      return {$: "Odd"};
    }
  }
}

function $gift_trimmed(_t_0) {
  if (_t_0.$ === "Nil") {
    return {$: "Empty"};
  } else {
    const _c_0 = _t_0["head"];
    const _rest_0 = _t_0["tail"];
    return $gift_parted($$____________tools_bend_amount_after({$: "Con", "head": _c_0, "tail": _rest_0}), $$____________tools_bend_amount_lead({$: "Con", "head": _c_0, "tail": _rest_0}));
  }
}

function $gift_split(_t_0) {
  return $gift_trimmed($$____________tools_bend_amount_unblank(_t_0));
}

function $gift_under(_within_0, _n_0) {
  if (_within_0) {
    return {$: "Taken", "minor": _n_0};
  } else {
    return {$: "TooHigh"};
  }
}

function $gift_over(_enough_0, _most_0, _n_0) {
  if (_enough_0) {
    return $gift_under($$Nat_is_le(_n_0, _most_0), _n_0);
  } else {
    return {$: "TooLow"};
  }
}

function $gift_held(_least_0, _most_0, _n_0) {
  return $gift_over($$Nat_is_le(_least_0, _n_0), _most_0, _n_0);
}

function $gift_judged(_p_0, _least_0, _most_0, _up_0, _decimals_0) {
  if (_p_0.$ === "Plain") {
    const _fraction_0 = _p_0["fraction"];
    const _whole_0 = _p_0["whole"];
    return $gift_held(_least_0, _most_0, $$gift_raised(_up_0, $$gift_units($$Nat_is_le($$____________tools_bend_amount_count(_fraction_0), _decimals_0), _decimals_0, _fraction_0, _whole_0)));
  } else if (_p_0.$ === "Empty") {
    return {$: "Missing"};
  } else {
    return {$: "NotPlain"};
  }
}

function $gift_read(_least_0, _most_0, _iso_0, _stripe_0, _t_0) {
  return $gift_judged($$gift_split(_t_0), _least_0, _most_0, (_iso_0 < _stripe_0 ? 0 : _iso_0 - _stripe_0), (_iso_0 < _stripe_0 ? _iso_0 : _stripe_0));
}

function $gift_to_stripe(_iso_0, _stripe_0, _minor_0) {
  return $____________tools_bend_amount_high((_iso_0 < _stripe_0 ? 0 : _iso_0 - _stripe_0), $$gift_raised((_stripe_0 < _iso_0 ? 0 : _stripe_0 - _iso_0), _minor_0));
}

function $gift_whole_only(_whole_0, _n_0) {
  if (_whole_0) {
    return {$: "Some", "value": _n_0};
  } else {
    return {$: "None"};
  }
}

function $gift_from_stripe(_iso_0, _stripe_0, _figure_0) {
  return $gift_whole_only($$____________tools_bend_amount_zeros($$____________tools_bend_amount_low((_stripe_0 < _iso_0 ? 0 : _stripe_0 - _iso_0), _figure_0)), $$gift_raised((_iso_0 < _stripe_0 ? 0 : _iso_0 - _stripe_0), $$____________tools_bend_amount_high((_stripe_0 < _iso_0 ? 0 : _stripe_0 - _iso_0), _figure_0)));
}

function $gift_opened(_r_0, _iso_0, _stripe_0) {
  if (_r_0.$ === "Taken") {
    const _minor_0 = _r_0["minor"];
    return {$: "Some", "value": {$: "Gift", "row": _minor_0, "shown": $$____________tools_bend_amount_printed(_iso_0, _minor_0), "figure": $$gift_to_stripe(_iso_0, _stripe_0, _minor_0)}};
  } else if (_r_0.$ === "Missing") {
    return {$: "None"};
  } else if (_r_0.$ === "NotPlain") {
    return {$: "None"};
  } else if (_r_0.$ === "TooLow") {
    return {$: "None"};
  } else {
    return {$: "None"};
  }
}

function $gift_give(_least_0, _most_0, _iso_0, _stripe_0, _t_0) {
  return $gift_opened($$gift_read(_least_0, _most_0, _iso_0, _stripe_0, _t_0), _iso_0, _stripe_0);
}

function $gift_noted(_row_0, _back_0, _said_0) {
  if (_said_0.$ === "None") {
    return _back_0;
  } else {
    const _n_0 = _said_0["value"];
    const _x_0 = (_back_0 > _n_0 ? _back_0 : _n_0);
    return (_row_0 < _x_0 ? _row_0 : _x_0);
  }
}

function $gift_refunded($0, $1, $2, $3, $4) {
  for (;;) {
    {
      const _notices_0 = $0;
      const _row_0 = $1;
      const _iso_0 = $2;
      const _stripe_0 = $3;
      const _back_0 = $4;
      if (_notices_0.$ === "Nil") {
        return _back_0;
      } else {
        const _figure_0 = _notices_0["head"];
        const _rest_0 = _notices_0["tail"];
        $0 = _rest_0;
        $1 = _row_0;
        $2 = _iso_0;
        $3 = _stripe_0;
        $4 = $$gift_noted(_row_0, _back_0, $$gift_from_stripe(_iso_0, _stripe_0, _figure_0));
        continue;
      }
    }
  }
}

function $Bool_and(_a_0, _b_0) {
  if (!_a_0) {
    return false;
  } else {
    return _b_0;
  }
}

function $Nat_is_eq(_a_0, _b_0) {
  return $Cmp_is_eq(cmp_new(_a_0, _b_0));
}

function $Nat_is_le(_a_0, _b_0) {
  return $Cmp_is_le(cmp_new(_a_0, _b_0));
}

function $Nat_mod(_a_0, _b_0) {
  return $Pair_snd(nat_divmod(_a_0, _b_0));
}

function $Nat_div(_a_0, _b_0) {
  return $Pair_fst(nat_divmod(_a_0, _b_0));
}

function $Cmp_is_eq(_c_0) {
  if (_c_0.$ === "EQ") {
    return true;
  } else {
    return false;
  }
}

function $Cmp_is_le(_c_0) {
  if (_c_0.$ === "GT") {
    return false;
  } else {
    return true;
  }
}

function $Pair_snd(_p_0) {
  const _b_0 = _p_0["snd"];
  return _b_0;
}

function $Pair_fst(_p_0) {
  const _a_0 = _p_0["fst"];
  return _a_0;
}

const $$____________tools_bend_amount_value = $____________tools_bend_amount_value;
const $$Nat_is_eq = $Nat_is_eq;
const $$____________tools_bend_amount_zeros = $____________tools_bend_amount_zeros;
const $$____________tools_bend_amount_count = $____________tools_bend_amount_count;
const $$____________tools_bend_amount_join = $____________tools_bend_amount_join;
const $$____________tools_bend_amount_padded = $____________tools_bend_amount_padded;
const $$____________tools_bend_amount_lead = $____________tools_bend_amount_lead;
const $$Nat_is_le = $Nat_is_le;
const $$____________tools_bend_amount_some = $____________tools_bend_amount_some;
const $$____________tools_bend_amount_after = $____________tools_bend_amount_after;
const $$____________tools_bend_amount_all_blank = $____________tools_bend_amount_all_blank;
const $$Bool_and = $Bool_and;
const $$____________tools_bend_amount_unblank = $____________tools_bend_amount_unblank;
const $$____________tools_bend_amount_marks = $____________tools_bend_amount_marks;
const $$____________tools_bend_amount_pointed = $____________tools_bend_amount_pointed;
const $$Nat_mod = $Nat_mod;
const $$Nat_div = $Nat_div;
const $$____________tools_bend_amount_low = $____________tools_bend_amount_low;
const $$____________tools_bend_amount_digits = $____________tools_bend_amount_digits;
const $$____________tools_bend_amount_high = $____________tools_bend_amount_high;
const $$____________tools_bend_amount_numeral = $____________tools_bend_amount_numeral;
const $$gift_raised = $gift_raised;
const $$gift_units = $gift_units;
const $$gift_split = $gift_split;
const $$____________tools_bend_amount_printed = $____________tools_bend_amount_printed;
const $$gift_to_stripe = $gift_to_stripe;
const $$gift_read = $gift_read;
const $$gift_from_stripe = $gift_from_stripe;
const $$gift_noted = $gift_noted;export default {
  "../../../../tools/bend/amount:value": run_lib((a0) => run_loop($____________tools_bend_amount_value(a0)), 1),
  "../../../../tools/bend/amount:some": run_lib((a0) => run_loop($____________tools_bend_amount_some(a0)), 1),
  "../../../../tools/bend/amount:zeros": run_lib((a0) => run_loop($____________tools_bend_amount_zeros(a0)), 1),
  "../../../../tools/bend/amount:count": run_lib((a0) => run_loop($____________tools_bend_amount_count(a0)), 1),
  "../../../../tools/bend/amount:join": run_lib((a0,a1) => run_loop($____________tools_bend_amount_join(a0,a1)), 2),
  "../../../../tools/bend/amount:padded": run_lib((a0,a1) => run_loop($____________tools_bend_amount_padded(nat_in(a0),a1)), 2),
  "../../../../tools/bend/amount:unblank": run_lib((a0) => run_loop($____________tools_bend_amount_unblank(a0)), 1),
  "../../../../tools/bend/amount:all_blank": run_lib((a0) => run_loop($____________tools_bend_amount_all_blank(a0)), 1),
  "../../../../tools/bend/amount:lead": run_lib((a0) => run_loop($____________tools_bend_amount_lead(a0)), 1),
  "../../../../tools/bend/amount:after": run_lib((a0) => run_loop($____________tools_bend_amount_after(a0)), 1),
  "../../../../tools/bend/amount:capped": run_lib((a0,a1) => run_loop($____________tools_bend_amount_capped(a0,nat_in(a1))), 2),
  "../../../../tools/bend/amount:limited": run_lib((a0,a1) => run_loop($____________tools_bend_amount_limited(nat_in(a0),nat_in(a1))), 2),
  "../../../../tools/bend/amount:sized": run_lib((a0,a1,a2,a3,a4) => run_loop($____________tools_bend_amount_sized(a0,nat_in(a1),nat_in(a2),a3,a4)), 5),
  "../../../../tools/bend/amount:judged": run_lib((a0,a1,a2,a3,a4) => run_loop($____________tools_bend_amount_judged(a0,nat_in(a1),nat_in(a2),a3,a4)), 5),
  "../../../../tools/bend/amount:parted": run_lib((a0,a1,a2,a3) => run_loop($____________tools_bend_amount_parted(a0,nat_in(a1),nat_in(a2),a3)), 4),
  "../../../../tools/bend/amount:trimmed": run_lib((a0,a1,a2) => run_loop($____________tools_bend_amount_trimmed(a0,nat_in(a1),nat_in(a2))), 3),
  "../../../../tools/bend/amount:read": run_lib((a0,a1,a2) => run_loop($____________tools_bend_amount_read(nat_in(a0),nat_in(a1),a2)), 3),
  "../../../../tools/bend/amount:marks": run_lib((a0) => run_loop($____________tools_bend_amount_marks(a0)), 1),
  "../../../../tools/bend/amount:pointed": run_lib((a0,a1) => run_loop($____________tools_bend_amount_pointed(a0,a1)), 2),
  "../../../../tools/bend/amount:low": run_lib((a0,a1) => run_loop($____________tools_bend_amount_low(nat_in(a0),nat_in(a1))), 2),
  "../../../../tools/bend/amount:high": run_lib((a0,a1) => run_loop($____________tools_bend_amount_high(nat_in(a0),nat_in(a1))), 2),
  "../../../../tools/bend/amount:digits": run_lib((a0,a1) => run_loop($____________tools_bend_amount_digits(nat_in(a0),nat_in(a1))), 2),
  "../../../../tools/bend/amount:or_zero": run_lib((a0) => run_loop($____________tools_bend_amount_or_zero(a0)), 1),
  "../../../../tools/bend/amount:numeral": run_lib((a0) => run_loop($____________tools_bend_amount_numeral(nat_in(a0))), 1),
  "../../../../tools/bend/amount:short_or_full": run_lib((a0,a1,a2) => run_loop($____________tools_bend_amount_short_or_full(a0,a1,a2)), 3),
  "../../../../tools/bend/amount:shown": run_lib((a0,a1) => run_loop($____________tools_bend_amount_shown(nat_in(a0),nat_in(a1))), 2),
  "../../../../tools/bend/amount:printed": run_lib((a0,a1) => run_loop($____________tools_bend_amount_printed(nat_in(a0),nat_in(a1))), 2),
  "gift:carry": run_lib((a0,a1) => run_loop($gift_carry(a0,nat_in(a1))), 2),
  "gift:rounded": run_lib((a0,a1,a2) => run_loop($gift_rounded(nat_in(a0),a1,nat_in(a2))), 3),
  "gift:raised": run_lib((a0,a1) => run_loop($gift_raised(nat_in(a0),nat_in(a1))), 2),
  "gift:units": run_lib((a0,a1,a2,a3) => run_loop($gift_units(a0,nat_in(a1),a2,a3)), 4),
  "gift:kept": run_lib((a0,a1,a2) => run_loop($gift_kept(a0,a1,a2)), 3),
  "gift:parted": run_lib((a0,a1) => run_loop($gift_parted(a0,a1)), 2),
  "gift:trimmed": run_lib((a0) => run_loop($gift_trimmed(a0)), 1),
  "gift:split": run_lib((a0) => run_loop($gift_split(a0)), 1),
  "gift:under": run_lib((a0,a1) => run_loop($gift_under(a0,nat_in(a1))), 2),
  "gift:over": run_lib((a0,a1,a2) => run_loop($gift_over(a0,nat_in(a1),nat_in(a2))), 3),
  "gift:held": run_lib((a0,a1,a2) => run_loop($gift_held(nat_in(a0),nat_in(a1),nat_in(a2))), 3),
  "gift:judged": run_lib((a0,a1,a2,a3,a4) => run_loop($gift_judged(a0,nat_in(a1),nat_in(a2),nat_in(a3),nat_in(a4))), 5),
  "gift:read": run_lib((a0,a1,a2,a3,a4) => run_loop($gift_read(nat_in(a0),nat_in(a1),nat_in(a2),nat_in(a3),a4)), 5),
  "gift:to_stripe": run_lib((a0,a1,a2) => run_loop($gift_to_stripe(nat_in(a0),nat_in(a1),nat_in(a2))), 3),
  "gift:whole_only": run_lib((a0,a1) => run_loop($gift_whole_only(a0,nat_in(a1))), 2),
  "gift:from_stripe": run_lib((a0,a1,a2) => run_loop($gift_from_stripe(nat_in(a0),nat_in(a1),nat_in(a2))), 3),
  "gift:opened": run_lib((a0,a1,a2) => run_loop($gift_opened(a0,nat_in(a1),nat_in(a2))), 3),
  "gift:give": run_lib((a0,a1,a2,a3,a4) => run_loop($gift_give(nat_in(a0),nat_in(a1),nat_in(a2),nat_in(a3),a4)), 5),
  "gift:noted": run_lib((a0,a1,a2) => run_loop($gift_noted(nat_in(a0),nat_in(a1),a2)), 3),
  "gift:refunded": run_lib((a0,a1,a2,a3,a4) => run_loop($gift_refunded(a0,nat_in(a1),nat_in(a2),nat_in(a3),nat_in(a4))), 5),
};
