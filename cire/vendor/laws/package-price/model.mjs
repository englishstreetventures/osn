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

function $package_decimals_of(_table_0, _currency_0) {
  if (_table_0.$ === "Nil") {
    return 2;
  } else {
    const _t_0 = _table_0["head"];
    const _code_0 = _t_0["currency"];
    const _decimals_0 = _t_0["decimals"];
    const _rest_0 = _table_0["tail"];
    return $Bool_pick($$Nat_is_eq(_code_0, _currency_0), _decimals_0, $$package_decimals_of(_rest_0, _currency_0));
  }
}

function $package_currency_in($0, $1) {
  for (;;) {
    {
      const _packages_0 = $0;
      const _region_0 = $1;
      if (_packages_0.$ === "Nil") {
        return _region_0;
      } else {
        const _t_0 = _packages_0["head"];
        if (_t_0.$ === "None") {
          const _rest_0 = _packages_0["tail"];
          $0 = _rest_0;
          $1 = _region_0;
          continue;
        } else {
          const _t_1 = _t_0["value"];
          const _currency_0 = _t_1["currency"];
          return _currency_0;
        }
      }
    }
  }
}

function $package_box(_same_0, _decimals_0, _minor_0) {
  if (_same_0) {
    return $____________tools_bend_amount_shown(_decimals_0, _minor_0);
  } else {
    return {$: "Nil"};
  }
}

function $package_draft(_table_0, _currency_0, _package_0) {
  if (_package_0.$ === "None") {
    return {$: "Draft", "kind": {$: "None"}, "amount": {$: "Nil"}};
  } else {
    const _t_0 = _package_0["value"];
    const _minor_0 = _t_0["minor"];
    const _saved_0 = _t_0["currency"];
    const _kind_0 = _t_0["kind"];
    return {$: "Draft", "kind": {$: "Some", "value": _kind_0}, "amount": $$package_box($$Nat_is_eq(_saved_0, _currency_0), $$package_decimals_of(_table_0, _currency_0), _minor_0)};
  }
}

function $package_open(_table_0, _currency_0, _packages_0) {
  if (_packages_0.$ === "Nil") {
    return {$: "Nil"};
  } else {
    const _package_0 = _packages_0["head"];
    const _rest_0 = _packages_0["tail"];
    return {$: "Con", "head": $$package_draft(_table_0, _currency_0, _package_0), "tail": $$package_open(_table_0, _currency_0, _rest_0)};
  }
}

function $package_priced(_amount_0, _currency_0, _kind_0) {
  if (_amount_0.$ === "Stored") {
    const _minor_0 = _amount_0["minor"];
    return {$: "Some", "value": {$: "Some", "value": {$: "Price", "minor": _minor_0, "currency": _currency_0, "kind": _kind_0}}};
  } else if (_amount_0.$ === "Missing") {
    return {$: "None"};
  } else if (_amount_0.$ === "NotPlain") {
    return {$: "None"};
  } else if (_amount_0.$ === "TooFine") {
    return {$: "None"};
  } else {
    return {$: "None"};
  }
}

function $package_package_of(_limit_0, _table_0, _currency_0, _d_0) {
  const _t_0 = _d_0["kind"];
  if (_t_0.$ === "None") {
    return {$: "Some", "value": {$: "None"}};
  } else {
    const _kind_0 = _t_0["value"];
    const _amount_1 = _d_0["amount"];
    return $package_priced($$____________tools_bend_amount_read(_limit_0, $$package_decimals_of(_table_0, _currency_0), _amount_1), _currency_0, _kind_0);
  }
}

function $package_both(_package_0, _rest_0) {
  if (_package_0.$ === "None") {
    return {$: "None"};
  } else {
    const _one_0 = _package_0["value"];
    if (_rest_0.$ === "None") {
      return {$: "None"};
    } else {
      const _more_0 = _rest_0["value"];
      return {$: "Some", "value": {$: "Con", "head": _one_0, "tail": _more_0}};
    }
  }
}

function $package_save(_limit_0, _table_0, _currency_0, _drafts_0) {
  if (_drafts_0.$ === "Nil") {
    return {$: "Some", "value": {$: "Nil"}};
  } else {
    const _d_0 = _drafts_0["head"];
    const _rest_0 = _drafts_0["tail"];
    return $package_both($$package_package_of(_limit_0, _table_0, _currency_0, _d_0), $$package_save(_limit_0, _table_0, _currency_0, _rest_0));
  }
}

function $package_untouched(_limit_0, _table_0, _region_0, _packages_0) {
  const _currency_0 = $$package_currency_in(_packages_0, _region_0);
  return $package_save(_limit_0, _table_0, _currency_0, $$package_open(_table_0, _currency_0, _packages_0));
}

function $saving_Packages() {
  return null;
}

function $saving_same_kind(_a_0, _b_0) {
  if (_a_0.$ === "From") {
    if (_b_0.$ === "From") {
      return true;
    } else {
      return false;
    }
  } else if (_a_0.$ === "PerPerson") {
    if (_b_0.$ === "PerPerson") {
      return true;
    } else {
      return false;
    }
  } else {
    if (_b_0.$ === "Fixed") {
      return true;
    } else {
      return false;
    }
  }
}

function $saving_same_price(_a_0, _b_0) {
  if (_a_0.$ === "None") {
    if (_b_0.$ === "None") {
      return true;
    } else {
      return false;
    }
  } else {
    const _t_0 = _a_0["value"];
    const _m_0 = _t_0["minor"];
    const _c_0 = _t_0["currency"];
    const _k_0 = _t_0["kind"];
    if (_b_0.$ === "Some") {
      const _t_1 = _b_0["value"];
      const _n_0 = _t_1["minor"];
      const _d_0 = _t_1["currency"];
      const _l_0 = _t_1["kind"];
      return $Bool_and($$Nat_is_eq(_m_0, _n_0), $$Bool_and($$Nat_is_eq(_c_0, _d_0), $$saving_same_kind(_k_0, _l_0)));
    } else {
      return false;
    }
  }
}

function $saving_same(_a_0, _b_0) {
  if (_a_0.$ === "Nil") {
    if (_b_0.$ === "Nil") {
      return true;
    } else {
      return false;
    }
  } else {
    const _one_0 = _a_0["head"];
    const _rest_0 = _a_0["tail"];
    if (_b_0.$ === "Con") {
      const _other_0 = _b_0["head"];
      const _more_0 = _b_0["tail"];
      return $Bool_and($$saving_same_price(_one_0, _other_0), $$saving_same(_rest_0, _more_0));
    } else {
      return false;
    }
  }
}

function $saving_sends(_shown_0, _known_0) {
  if (_known_0.$ === "None") {
    return true;
  } else {
    const _stored_0 = _known_0["value"];
    return $Bool_not($$saving_same(_shown_0, _stored_0));
  }
}

function $saving_kept(_shown_0, _known_0, _stored_0) {
  return $Bool_pick($$saving_sends(_shown_0, _known_0), _shown_0, _stored_0);
}

function $saving_answered(_now_0) {
  return {$: "Form", "shown": _now_0, "known": {$: "Some", "value": _now_0}, "stored": _now_0};
}

function $saving_step(_s_0, _form_0) {
  if (_s_0.$ === "Edit") {
    const _to_0 = _s_0["to"];
    const _known_0 = _form_0["known"];
    const _stored_0 = _form_0["stored"];
    return {$: "Form", "shown": _to_0, "known": _known_0, "stored": _stored_0};
  } else if (_s_0.$ === "Answered") {
    const _shown_1 = _form_0["shown"];
    const _known_1 = _form_0["known"];
    const _stored_1 = _form_0["stored"];
    return $saving_answered($$saving_kept(_shown_1, _known_1, _stored_1));
  } else if (_s_0.$ === "LostStored") {
    const _shown_2 = _form_0["shown"];
    const _known_2 = _form_0["known"];
    const _stored_2 = _form_0["stored"];
    return {$: "Form", "shown": _shown_2, "known": {$: "None"}, "stored": $$saving_kept(_shown_2, _known_2, _stored_2)};
  } else if (_s_0.$ === "LostUnstored") {
    const _shown_3 = _form_0["shown"];
    const _stored_3 = _form_0["stored"];
    return {$: "Form", "shown": _shown_3, "known": {$: "None"}, "stored": _stored_3};
  } else {
    const _shown_4 = _form_0["shown"];
    return {$: "Form", "shown": _shown_4, "known": {$: "Some", "value": {$: "Nil"}}, "stored": {$: "Nil"}};
  }
}

function $saving_walk($0, $1) {
  for (;;) {
    {
      const _steps_0 = $0;
      const _form_0 = $1;
      if (_steps_0.$ === "Nil") {
        return _form_0;
      } else {
        const _s_0 = _steps_0["head"];
        const _rest_0 = _steps_0["tail"];
        $0 = _rest_0;
        $1 = $$saving_step(_s_0, _form_0);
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

function $Bool_pick(_c_0, _a_0, _b_0) {
  if (!_c_0) {
    return _b_0;
  } else {
    return _a_0;
  }
}

function $Bool_not(_b_0) {
  if (!_b_0) {
    return true;
  } else {
    return false;
  }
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
const $$package_decimals_of = $package_decimals_of;
const $$package_box = $package_box;
const $$package_draft = $package_draft;
const $$package_open = $package_open;
const $$____________tools_bend_amount_read = $____________tools_bend_amount_read;
const $$package_package_of = $package_package_of;
const $$package_save = $package_save;
const $$package_currency_in = $package_currency_in;
const $$saving_same_kind = $saving_same_kind;
const $$saving_same_price = $saving_same_price;
const $$saving_same = $saving_same;
const $$saving_sends = $saving_sends;
const $$saving_kept = $saving_kept;
const $$saving_step = $saving_step;export default {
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
  "package:decimals_of": run_lib((a0,a1) => run_loop($package_decimals_of(a0,nat_in(a1))), 2),
  "package:currency_in": run_lib((a0,a1) => run_loop($package_currency_in(a0,nat_in(a1))), 2),
  "package:box": run_lib((a0,a1,a2) => run_loop($package_box(a0,nat_in(a1),nat_in(a2))), 3),
  "package:draft": run_lib((a0,a1,a2) => run_loop($package_draft(a0,nat_in(a1),a2)), 3),
  "package:open": run_lib((a0,a1,a2) => run_loop($package_open(a0,nat_in(a1),a2)), 3),
  "package:priced": run_lib((a0,a1,a2) => run_loop($package_priced(a0,nat_in(a1),a2)), 3),
  "package:package_of": run_lib((a0,a1,a2,a3) => run_loop($package_package_of(nat_in(a0),a1,nat_in(a2),a3)), 4),
  "package:both": run_lib((a0,a1) => run_loop($package_both(a0,a1)), 2),
  "package:save": run_lib((a0,a1,a2,a3) => run_loop($package_save(nat_in(a0),a1,nat_in(a2),a3)), 4),
  "package:untouched": run_lib((a0,a1,a2,a3) => run_loop($package_untouched(nat_in(a0),a1,nat_in(a2),a3)), 4),
  "saving:Packages": run_lib(() => run_loop($saving_Packages()), 0),
  "saving:same_kind": run_lib((a0,a1) => run_loop($saving_same_kind(a0,a1)), 2),
  "saving:same_price": run_lib((a0,a1) => run_loop($saving_same_price(a0,a1)), 2),
  "saving:same": run_lib((a0,a1) => run_loop($saving_same(a0,a1)), 2),
  "saving:sends": run_lib((a0,a1) => run_loop($saving_sends(a0,a1)), 2),
  "saving:kept": run_lib((a0,a1,a2) => run_loop($saving_kept(a0,a1,a2)), 3),
  "saving:answered": run_lib((a0) => run_loop($saving_answered(a0)), 1),
  "saving:step": run_lib((a0,a1) => run_loop($saving_step(a0,a1)), 2),
  "saving:walk": run_lib((a0,a1) => run_loop($saving_walk(a0,a1)), 2),
};
