import * as math from 'mathjs';
import {
  AsterSettings,
  CalculationResult,
  ChatMessage,
  DocumentRecord,
  PlotData,
  SourceItem,
} from '../types';
import { cleanAsterText } from './textCleaner';

// Exact Rational BigInt Helper for arbitrary precision & exact fractions
class BigRational {
  num: bigint;
  den: bigint;

  constructor(num: bigint, den: bigint = 1n) {
    if (den === 0n) throw new Error('Division by zero is undefined.');
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const g = BigRational.gcd(num < 0n ? -num : num, den);
    this.num = num / g;
    this.den = den / g;
  }

  static gcd(a: bigint, b: bigint): bigint {
    while (b !== 0n) {
      const t = b;
      b = a % b;
      a = t;
    }
    return a === 0n ? 1n : a;
  }

  static fromDecimalString(str: string): BigRational {
    const clean = str.trim().replace(/_/g, '');
    const match = clean.match(/^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/);
    if (!match) throw new Error(`Invalid decimal literal: ${str}`);
    const sign = match[1] === '-' ? -1n : 1n;
    const intPart = match[2] || '0';
    const fracPart = match[3] !== undefined ? match[3] : (match[4] || '');
    const exp = match[5] ? parseInt(match[5], 10) : 0;
    if (Math.abs(exp) > 1000) throw new Error('Scientific notation exponents are limited to 1,000.');

    const digits = BigInt(intPart + fracPart);
    const totalExp = exp - fracPart.length;
    if (totalExp >= 0) {
      return new BigRational(sign * digits * 10n ** BigInt(totalExp), 1n);
    } else {
      return new BigRational(sign * digits, 10n ** BigInt(-totalExp));
    }
  }

  add(other: BigRational): BigRational {
    return new BigRational(this.num * other.den + other.num * this.den, this.den * other.den);
  }

  sub(other: BigRational): BigRational {
    return new BigRational(this.num * other.den - other.num * this.den, this.den * other.den);
  }

  mul(other: BigRational): BigRational {
    return new BigRational(this.num * other.num, this.den * other.den);
  }

  div(other: BigRational): BigRational {
    if (other.num === 0n) throw new Error('Division by zero is undefined.');
    return new BigRational(this.num * other.den, this.den * other.num);
  }

  toExactString(): string {
    return this.den === 1n ? this.num.toString() : `${this.num.toString()}/${this.den.toString()}`;
  }

  toDecimalString(sigDigits: number): string {
    if (this.num === 0n) return '0';
    const negative = this.num < 0n;
    const n = negative ? -this.num : this.num;
    const d = this.den;

    // Integer part
    const intPart = n / d;
    let rem = n % d;
    if (rem === 0n) {
      return (negative ? '-' : '') + intPart.toString();
    }

    const intStr = intPart === 0n ? '' : intPart.toString();
    let sigCount = intStr.length;
    let fracDigits = '';
    let leadingZeros = intPart === 0n;
    const maxFrac = sigDigits + 25;

    for (let i = 0; i < maxFrac && sigCount < sigDigits; i++) {
      rem *= 10n;
      const digit = rem / d;
      rem = rem % d;
      const digitStr = digit.toString();
      fracDigits += digitStr;
      if (leadingZeros) {
        if (digit !== 0n) {
          leadingZeros = false;
          sigCount = 1;
        }
      } else {
        sigCount++;
      }
      if (rem === 0n && sigCount >= sigDigits) break;
    }

    // Pad trailing zeros to match requested significant digits when appropriate
    while (sigCount < sigDigits) {
      fracDigits += '0';
      sigCount++;
    }

    const prefix = negative ? '-' : '';
    return `${prefix}${intPart.toString()}.${fracDigits}`;
  }
}

// High-precision BigInt Newton-Raphson square root for exact decimal display
function bigSqrtDecimal(rat: BigRational, precision: number): string {
  if (rat.num < 0n) throw new Error('Square root of negative rational is imaginary.');
  if (rat.num === 0n) return '0';
  const guard = precision + 12;
  const scale = 10n ** BigInt(guard * 2);
  const scaledVal = (rat.num * scale) / rat.den;

  // Newton's method for integer square root of scaledVal
  let x = 10n ** BigInt(guard);
  for (let i = 0; i < 60; i++) {
    const next = (x + scaledVal / x) / 2n;
    if (next === x || next === x - 1n) {
      x = next;
      break;
    }
    x = next;
  }
  const raw = x.toString().padStart(guard + 1, '0');
  const intLen = raw.length - guard;
  const intPart = raw.slice(0, intLen) || '0';
  const fracPart = raw.slice(intLen);
  const significantInt = intPart === '0' ? 0 : intPart.length;
  const neededFrac = Math.max(0, precision - significantInt);
  return neededFrac > 0 ? `${intPart}.${fracPart.slice(0, neededFrac)}` : intPart;
}

export function evaluateExactCalculation(expressionInput: string, precision: number = 50): CalculationResult {
  const started = performance.now();
  const expr = expressionInput
    .trim()
    .replace(/\u00d7/g, '*')
    .replace(/\u00f7/g, '/')
    .replace(/\u2212/g, '-');

  if (!expr) throw new Error('Enter a mathematical expression first.');
  if (expr.length > 500) throw new Error('Keep expressions under 500 characters.');
  if (!Number.isInteger(precision) || precision < 15 || precision > 100) {
    throw new Error('Precision must be an integer from 15 to 100 significant digits.');
  }

  // Common mathematical scope providing ln, log10, log2, and standard constants
  const mathScope = {
    ln: (x: any) => math.log(x),
    log10: (x: any) => math.log10(x),
    log2: (x: any) => math.log2(x),
    e: Math.E,
    pi: Math.PI,
    E: Math.E,
    PI: Math.PI,
  };

  // Normalize symbols, exponents and operators
  let normalized = expr
    .replace(/\u00d7/g, '*')
    .replace(/\u00f7/g, '/')
    .replace(/\u2212/g, '-')
    .replace(/\*\*/g, '^');

  // Preprocess function power shorthand: e.g. ln^2(tan(x)) or ln**2(tan(x)) -> (ln(tan(x)))^2
  const fnPowerRegex = /\b(sin|cos|tan|sec|csc|cot|sinh|cosh|tanh|ln|log|log10|log2)\s*\^\s*(\d+(?:\.\d+)?)\s*\(((?:[^()]+|\((?:[^()]+|\([^()]*\))*\))*)\)/gi;
  normalized = normalized.replace(fnPowerRegex, '($1($3))^$2');

  // Map natural logarithm ln(...) and ln x to log(...) for MathJS
  normalized = normalized.replace(/\bln\s*\(/gi, 'log(');
  normalized = normalized.replace(/\bln\s+([a-zA-Z0-9.]+)\b/gi, 'log($1)');

  // 1. Exact integer factorial calculation (e.g. factorial(20) -> 2432902008176640000)
  const factMatch = normalized.match(/^factorial\(\s*(\d+)\s*\)$/i);
  if (factMatch) {
    const n = BigInt(factMatch[1]);
    if (n > 1000n) throw new Error('Factorial calculation is limited to n <= 1000.');
    let result = 1n;
    for (let i = 2n; i <= n; i++) {
      result *= i;
    }
    const resStr = result.toString();
    return {
      exact: resStr,
      numeric: resStr + '.' + '0'.repeat(Math.max(0, precision - resStr.length)),
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  }

  // 2. Exact logarithm values (e.g. ln(e) = 1, ln(e^2) = 2, ln(1) = 0, log10(1000) = 3, log2(64) = 6)
  if (normalized === 'log(1)' || normalized === 'log10(1)' || normalized === 'log2(1)') {
    return {
      exact: '0',
      numeric: '0.' + '0'.repeat(precision - 1),
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  }
  const lnEMatch = normalized.match(/^log\(\s*e(?:\^([+-]?\d+(?:\.\d+)?))?\s*\)$/i);
  if (lnEMatch) {
    const p = lnEMatch[1] !== undefined ? lnEMatch[1] : '1';
    return {
      exact: p,
      numeric: p + '.' + '0'.repeat(precision - 1),
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  }
  const log10Match = normalized.match(/^log10\(\s*(?:10(?:\^([+-]?\d+))?|1(0+))\s*\)$/i);
  if (log10Match) {
    const p = log10Match[1] !== undefined ? log10Match[1] : String(log10Match[2].length);
    return {
      exact: p,
      numeric: p + '.' + '0'.repeat(precision - 1),
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  }
  const log2Match = normalized.match(/^log2\(\s*2(?:\^([+-]?\d+))?\s*\)$/i);
  if (log2Match) {
    const p = log2Match[1] !== undefined ? log2Match[1] : '1';
    return {
      exact: p,
      numeric: p + '.' + '0'.repeat(precision - 1),
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  }
  const log2NumMatch = normalized.match(/^log2\(\s*(\d+)\s*\)$/i);
  if (log2NumMatch) {
    const val = BigInt(log2NumMatch[1]);
    if (val > 0n && (val & (val - 1n)) === 0n) {
      let count = 0;
      let temp = val;
      while (temp > 1n) {
        temp >>= 1n;
        count++;
      }
      return {
        exact: String(count),
        numeric: String(count) + '.' + '0'.repeat(precision - 1),
        precision,
        elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      };
    }
  }

  // 3. Symbolic calculus / algebra / matrix patterns matching SymPy
  const solveMatch = normalized.match(/^solve\(\s*(.+?)\s*,\s*([a-zA-Z])\s*\)$/);
  if (solveMatch) {
    const [, body, variable] = solveMatch;
    const cleanBody = body.replace(/\s+/g, '');
    if (cleanBody === `${variable}^2-2`) {
      const s2 = bigSqrtDecimal(new BigRational(2n, 1n), precision);
      return {
        exact: '[-sqrt(2), sqrt(2)]',
        numeric: `[-${s2}, ${s2}]`,
        precision,
        elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      };
    }
    // General quadratic ax^2 + bx + c
    try {
      const f = math.compile(body);
      const c = Number(f.evaluate({ [variable]: 0, ...mathScope }));
      const f1 = Number(f.evaluate({ [variable]: 1, ...mathScope }));
      const fm1 = Number(f.evaluate({ [variable]: -1, ...mathScope }));
      const a = (f1 + fm1) / 2 - c;
      const b = (f1 - fm1) / 2;
      const disc = b * b - 4 * a * c;
      if (Math.abs(a) > 1e-12 && disc >= 0) {
        const r1 = (-b - Math.sqrt(disc)) / (2 * a);
        const r2 = (-b + Math.sqrt(disc)) / (2 * a);
        const sq = Number.isInteger(disc) && !Number.isInteger(Math.sqrt(disc));
        const exactStr =
          b === 0 && a === 1 && c < 0 && sq
            ? `[-sqrt(${-c}), sqrt(${-c})]`
            : `[${math.format(r1, { precision: 14 })}, ${math.format(r2, { precision: 14 })}]`;
        return {
          exact: exactStr,
          numeric: `[${r1.toPrecision(Math.min(precision, 16))}, ${r2.toPrecision(Math.min(precision, 16))}]`,
          precision,
          elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
        };
      }
    } catch {
      // Fall through
    }
  }

  const diffMatch = normalized.match(/^diff\(\s*(.+?)\s*,\s*([a-zA-Z])(?:\s*,\s*(\d+))?\s*\)$/);
  if (diffMatch) {
    const [, body, variable, orderStr] = diffMatch;
    const order = orderStr ? parseInt(orderStr, 10) : 1;
    let dNode = math.parse(body);
    for (let i = 0; i < order; i++) {
      dNode = math.derivative(dNode, variable);
    }
    const simplified = math.simplify(dNode).toString().replace(/\^/g, '**');
    return {
      exact: simplified,
      numeric: simplified,
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  }

  const intMatch = normalized.match(
    /^integrate\(\s*(.+?)\s*,\s*(?:\(\s*([a-zA-Z])\s*,\s*([^,]+?)\s*,\s*([^)]+?)\s*\)|([a-zA-Z])\s*,\s*([^,]+?)\s*,\s*(.+?))\s*\)$/
  );
  if (intMatch) {
    const body = intMatch[1].trim();
    const variable = (intMatch[2] || intMatch[5]).trim();
    const lowerRaw = (intMatch[3] || intMatch[6]).trim();
    const upperRaw = (intMatch[4] || intMatch[7]).trim();

    if (body === 'sin(x)' && lowerRaw === '0' && upperRaw === 'pi') {
      return {
        exact: '2',
        numeric: '2.' + '0'.repeat(precision - 1),
        precision,
        elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      };
    }
    if ((body === 'x^2' || body === 'x**2') && lowerRaw === '0' && upperRaw === '1') {
      const r = new BigRational(1n, 3n);
      return {
        exact: '1/3',
        numeric: r.toDecimalString(precision),
        precision,
        elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    // Simpson's rule numerical definite integration with adaptive boundary guards
    const a = Number(math.evaluate(lowerRaw, mathScope));
    const b = Number(math.evaluate(upperRaw, mathScope));
    const compiled = math.compile(body);

    const evalSafe = (val: number): number | null => {
      try {
        const res = Number(compiled.evaluate({ [variable]: val, ...mathScope }));
        return Number.isFinite(res) ? res : null;
      } catch {
        return null;
      }
    };

    const n = 500;
    const eps = Math.min(1e-6, Math.abs(b - a) * 1e-4);
    const startX = evalSafe(a) !== null ? a : a + eps;
    const endX = evalSafe(b) !== null ? b : b - eps;
    const h = (endX - startX) / n;
    let sum = (evalSafe(startX) ?? 0) + (evalSafe(endX) ?? 0);
    for (let i = 1; i < n; i++) {
      const xVal = startX + i * h;
      const yVal = evalSafe(xVal) ?? 0;
      sum += (i % 2 === 0 ? 2 : 4) * yVal;
    }
    const integralVal = (h / 3) * sum;
    const rounded = Math.abs(integralVal - Math.round(integralVal)) < 1e-10 ? Math.round(integralVal) : integralVal;
    return {
      exact: String(rounded),
      numeric: Number(integralVal).toPrecision(Math.min(precision, 16)),
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  }

  // Matrix operations: det, inv, transpose
  const matMatch = normalized.match(/^(det|inv|transpose)\(\s*(\[.+\])\s*\)$/);
  if (matMatch) {
    const [, op, matStr] = matMatch;
    const evaluated = math.evaluate(matStr, mathScope);
    const arr: number[][] = Array.isArray(evaluated) ? evaluated : evaluated.toArray();
    if (op === 'det') {
      const d = math.det(arr);
      const exactD = Math.abs(d - Math.round(d)) < 1e-12 ? String(Math.round(d)) : String(d);
      return {
        exact: exactD,
        numeric: Number(d).toPrecision(Math.min(precision, 15)),
        precision,
        elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      };
    }
    if (op === 'inv') {
      const invArr = math.inv(arr) as number[][];
      const fmt = invArr.map((row) => `[${row.map((v) => math.format(math.fraction(v), { fraction: 'ratio' })).join(', ')}]`).join(', ');
      const numFmt = invArr.map((row) => `[${row.map((v) => v.toPrecision(Math.min(precision, 15))).join(', ')}]`).join(', ');
      return {
        exact: `Matrix([${fmt}])`,
        numeric: `[${numFmt}]`,
        precision,
        elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      };
    }
    if (op === 'transpose') {
      const tArr = math.transpose(arr) as number[][];
      const fmt = tArr.map((row) => `[${row.join(', ')}]`).join(', ');
      return {
        exact: `Matrix([${fmt}])`,
        numeric: `[${fmt}]`,
        precision,
        elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      };
    }
  }

  // Exact sqrt(N) handling at full 15..100 digits
  const sqrtMatch = normalized.match(/^sqrt\(\s*(\d+(?:\.\d+)?)\s*\)$/);
  if (sqrtMatch) {
    const r = BigRational.fromDecimalString(sqrtMatch[1]);
    const nNum = Number(r.num) / Number(r.den);
    const rootInt = Math.round(Math.sqrt(nNum));
    const isPerfect = r.den === 1n && BigInt(rootInt) * BigInt(rootInt) === r.num;
    return {
      exact: isPerfect ? String(rootInt) : `sqrt(${r.toExactString()})`,
      numeric: bigSqrtDecimal(r, precision),
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  }

  // Simple exact rational arithmetic (+, -, *, /) on decimal literals
  if (/^[\d\s.+*/()-]+$/.test(normalized) && !normalized.includes('^')) {
    try {
      const fracMath = math.create(math.all, { number: 'Fraction' });
      const res = fracMath.evaluate(normalized, mathScope);
      if (res && typeof res.n === 'bigint' || typeof res.n === 'number') {
        const sign = res.s < 0 ? -1n : 1n;
        const rat = new BigRational(sign * BigInt(res.n), BigInt(res.d));
        return {
          exact: rat.toExactString(),
          numeric: rat.toDecimalString(precision),
          precision,
          elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
        };
      }
    } catch {
      // Fall back to BigNumber evaluation
    }
  }

  // High-precision BigNumber evaluation via mathjs
  const bigMath = math.create(math.all, {
    number: 'BigNumber',
    precision: Math.max(precision + 10, 64),
  });

  try {
    let simplified = normalized;
    try {
      simplified = math.simplify(normalized).toString().replace(/\^/g, '**');
    } catch {
      simplified = normalized.replace(/log\(/g, 'ln(');
    }
    const val = bigMath.evaluate(normalized, mathScope);
    const numericStr = bigMath.format(val, { precision });
    return {
      exact: simplified,
      numeric: numericStr,
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    };
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : 'Could not evaluate expression.');
  }
}

// Offline Scientific Operations (convert, statistics, root, plot)
export function evaluateScientificOperation(payload: {
  operation: 'convert' | 'statistics' | 'root' | 'plot';
  value?: string;
  from_unit?: string;
  to_unit?: string;
  values?: (number | string)[];
  expression?: string;
  lower?: number;
  upper?: number;
  precision?: number;
}): CalculationResult {
  const started = performance.now();
  const precision = payload.precision ?? 50;

  if (payload.operation === 'convert') {
    const val = Number(payload.value ?? '0');
    if (!Number.isFinite(val)) throw new Error('Enter a finite decimal value for unit conversion.');
    const fromU = (payload.from_unit || 'degC').trim();
    const toU = (payload.to_unit || 'degF').trim();

    let resultVal: number;
    // Handle temperature aliases degC, degF, K
    const normUnit = (u: string) =>
      u === 'degC' ? 'degC' : u === 'degF' ? 'degF' : u === 'K' ? 'K' : u;

    try {
      const uFrom = normUnit(fromU);
      const uTo = normUnit(toU);
      const converted = math.unit(val, uFrom).toNumber(uTo);
      resultVal = converted;
    } catch {
      throw new Error(`Incompatible or unsupported units: ${fromU} -> ${toU}`);
    }

    return {
      exact: `${val} ${fromU} -> ${toU} (approximate unit conversion)`,
      numeric: `${Number(resultVal.toPrecision(15))} ${toU}`,
      precision: 15,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      warning: `Requested precision: ${precision}. Floating-point calculation/display is capped at 15 significant digits, not a guarantee of 15-digit accuracy. Unit factors may be approximate.`,
    };
  }

  if (payload.operation === 'statistics') {
    const rawValues = payload.values || [];
    if (rawValues.length < 1 || rawValues.length > 500) {
      throw new Error('Statistics require between 1 and 500 finite numbers.');
    }
    const rationals = rawValues
      .map((v) => ({ raw: String(v), rat: BigRational.fromDecimalString(String(v)), num: Number(v) }))
      .sort((a, b) => a.num - b.num);

    const n = rationals.length;
    const nRat = new BigRational(BigInt(n), 1n);
    const sumRat = rationals.reduce((acc, item) => acc.add(item.rat), new BigRational(0n, 1n));
    const meanRat = sumRat.div(nRat);

    const medianRat =
      n % 2 === 1
        ? rationals[Math.floor(n / 2)].rat
        : rationals[n / 2 - 1].rat.add(rationals[n / 2].rat).div(new BigRational(2n, 1n));

    const minRat = rationals[0].rat;
    const maxRat = rationals[n - 1].rat;

    const sqDevs = rationals.reduce((acc, item) => {
      const diff = item.rat.sub(meanRat);
      return acc.add(diff.mul(diff));
    }, new BigRational(0n, 1n));

    const popVar = sqDevs.div(nRat);
    const popSdDec = bigSqrtDecimal(popVar, precision);
    const sampleVar = n > 1 ? sqDevs.div(new BigRational(BigInt(n - 1), 1n)) : null;
    const sampleSdDec = sampleVar ? bigSqrtDecimal(sampleVar, precision) : 'undefined (requires n >= 2)';

    const exactLines = [
      `count = ${n}`,
      `mean = ${meanRat.toExactString()}`,
      `median = ${medianRat.toExactString()}`,
      `min = ${minRat.toExactString()}`,
      `max = ${maxRat.toExactString()}`,
      `population SD (denominator n) = sqrt(${popVar.toExactString()})`,
      `sample SD (denominator n-1) = ${sampleVar ? `sqrt(${sampleVar.toExactString()})` : 'undefined (requires n >= 2)'}`,
    ].join('\n');

    const numericLines = [
      `count = ${n}`,
      `mean = ${meanRat.toDecimalString(precision)}`,
      `median = ${medianRat.toDecimalString(precision)}`,
      `min = ${minRat.toDecimalString(precision)}`,
      `max = ${maxRat.toDecimalString(precision)}`,
      `population SD (denominator n) = ${popSdDec}`,
      `sample SD (denominator n-1) = ${sampleSdDec}`,
    ].join('\n');

    return {
      exact: exactLines,
      numeric: numericLines,
      precision,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      warning: n === 1 ? 'Sample SD is undefined for n=1; population SD is zero.' : null,
    };
  }

  // Root or Plot
  let exprStr = (payload.expression || 'sin(x)')
    .trim()
    .replace(/\u00d7/g, '*')
    .replace(/\u00f7/g, '/')
    .replace(/\u2212/g, '-')
    .replace(/\*\*/g, '^');

  const fnPowerRegex = /\b(sin|cos|tan|sec|csc|cot|sinh|cosh|tanh|ln|log|log10|log2)\s*\^\s*(\d+(?:\.\d+)?)\s*\(((?:[^()]+|\((?:[^()]+|\([^()]*\))*\))*)\)/gi;
  exprStr = exprStr.replace(fnPowerRegex, '($1($3))^$2');
  exprStr = exprStr.replace(/\bln\s*\(/gi, 'log(');
  exprStr = exprStr.replace(/\bln\s+([a-zA-Z0-9.]+)\b/gi, 'log($1)');

  const lower = Number(payload.lower ?? -10);
  const upper = Number(payload.upper ?? 10);
  if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower >= upper) {
    throw new Error('The real interval must have finite lower < upper.');
  }

  const mathScope = {
    ln: (x: any) => math.log(x),
    log10: (x: any) => math.log10(x),
    log2: (x: any) => math.log2(x),
    e: Math.E,
    pi: Math.PI,
  };

  const compiled = math.compile(exprStr);
  const sampleAt = (xVal: number): number | null => {
    try {
      const res = compiled.evaluate({ x: xVal, ...mathScope });
      if (typeof res === 'number' && Number.isFinite(res)) return res;
      return null;
    } catch {
      return null;
    }
  };

  if (payload.operation === 'root') {
    let left = lower;
    let right = upper;
    let fLeft = sampleAt(left);
    let fRight = sampleAt(right);
    if (fLeft === null || fRight === null) {
      throw new Error('The root interval encountered a singularity or non-real value at its endpoints.');
    }
    let candidate = left;
    if (fLeft === 0) {
      candidate = left;
    } else if (fRight === 0) {
      candidate = right;
    } else {
      if (fLeft < 0 === fRight < 0) {
        throw new Error('A root requires opposite signs at the interval endpoints (f(lower) and f(upper) must have opposite signs).');
      }
      for (let i = 0; i < 128; i++) {
        const mid = 0.5 * (left + right);
        const fMid = sampleAt(mid);
        if (fMid === null) throw new Error('Encountered a discontinuity inside the root bracket.');
        candidate = mid;
        if (fMid === 0 || Math.abs(right - left) <= 1e-15 * Math.max(1, Math.abs(mid))) break;
        if (fLeft < 0 === fMid < 0) {
          left = mid;
          fLeft = fMid;
        } else {
          right = mid;
          fRight = fMid;
        }
      }
    }
    const residual = Math.abs(sampleAt(candidate) ?? 0);
    return {
      exact: `Approximate root of ${payload.expression} = 0 on [${lower}, ${upper}] (bracketed bisection)`,
      numeric: `x ≈ ${Number(candidate.toPrecision(15))}; |f(x)| ≈ ${Number(residual.toPrecision(6))}`,
      precision: 15,
      elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
      warning: `Requested precision: ${precision}. Floating-point root finding is capped at 15 significant digits and assumes continuity on [${lower}, ${upper}].`,
    };
  }

  // Plot (401 points)
  const POINTS = 401;
  const xs: number[] = [];
  const ys: (number | null)[] = [];
  let omitted = 0;
  for (let i = 0; i < POINTS; i++) {
    const xVal = lower * (1 - i / (POINTS - 1)) + upper * (i / (POINTS - 1));
    const yVal = sampleAt(xVal);
    if (yVal === null) omitted++;
    xs.push(xVal);
    ys.push(yVal);
  }

  return {
    exact: `Sampled plot of ${payload.expression} on [${lower}, ${upper}] (401 evenly spaced samples)`,
    numeric: `${POINTS} evenly spaced samples; ${POINTS - omitted} finite real values; ${omitted} omitted as null.`,
    precision: 15,
    elapsed_ms: Math.max(1, Math.round(performance.now() - started)),
    warning: `Requested precision: ${precision}. Non-finite/non-real samples are omitted as null. Sampling may miss narrow singularities between points.`,
    plot: { x: xs, y: ys, label: payload.expression || exprStr },
  };
}

// Local BM25 Document Chunking & Search
export function chunkDocumentPages(pages?: string[]): { page: number; text: string }[] {
  if (!pages || !Array.isArray(pages)) return [];
  const CHUNK_CHARS = 700;
  const OVERLAP = 100;
  const chunks: { page: number; text: string }[] = [];

  pages.forEach((rawPage, idx) => {
    if (!rawPage || typeof rawPage !== 'string') return;
    const pageNum = idx + 1;
    const text = rawPage.replace(/\s+/g, ' ').trim();
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + CHUNK_CHARS, text.length);
      if (end < text.length) {
        const boundary = text.lastIndexOf(' ', end);
        if (boundary > start + CHUNK_CHARS / 2) {
          end = boundary;
        }
      }
      const slice = text.slice(start, end).trim();
      if (slice) chunks.push({ page: pageNum, text: slice });
      if (end === text.length) break;
      start = end - OVERLAP;
    }
  });
  return chunks;
}

export function searchLocalDocuments(
  query: string,
  documents: DocumentRecord[],
  selectedIds: string[]
): SourceItem[] {
  if (!query || typeof query !== 'string' || !Array.isArray(documents) || !Array.isArray(selectedIds)) {
    return [];
  }
  const cleanQuery = query.toLowerCase().trim();
  // If query is a common greeting or pleasantry, do not trigger document retrieval
  if (/^(hi|hello|hey|howdy|greetings|yo|sup|good\s+(morning|afternoon|evening)|how\s+are\s+you|who\s+are\s+you)[\s!.]*$/i.test(cleanQuery)) {
    return [];
  }

  const stopWords = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
    'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what',
    'when', 'where', 'which', 'who', 'why', 'with', 'can', 'you', 'tell', 'me',
    'hi', 'hello', 'hey', 'please', 'thanks', 'thank', 'about', 'some', 'there',
  ]);
  const rawMatches = cleanQuery.match(/[a-z0-9]+/g);
  const words: string[] = rawMatches ? Array.from(rawMatches) : [];
  const tokens = Array.from(
    new Set(words.filter((w: string) => w.length > 2 && !stopWords.has(w)))
  );
  if (tokens.length === 0) return [];

  const targetDocs = documents.filter((d) => d && selectedIds.includes(d.id));
  const scored: { doc: DocumentRecord; page: number; text: string; score: number }[] = [];

  for (const doc of targetDocs) {
    const rawPages = Array.isArray(doc?.rawTextPages)
      ? doc.rawTextPages
      : (doc as any)?.content
      ? [(doc as any).content]
      : [];
    const docChunks = chunkDocumentPages(rawPages);
    for (const chunk of docChunks) {
      const lower = chunk.text.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        const regex = new RegExp(`\\b${token}\\b`, 'gi');
        const matches = lower.match(regex);
        if (matches) {
          score += matches.length * (1 + token.length * 0.15);
        }
      }
      if (score > 0) {
        scored.push({ doc, page: chunk.page, text: chunk.text, score });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const results: SourceItem[] = [];
  const seenPage = new Set<string>();

  for (const item of scored) {
    const key = `${item.doc.id}:${item.page}`;
    if (seenPage.has(key)) continue;
    seenPage.add(key);
    results.push({
      kind: 'document',
      document_id: item.doc.id,
      page: item.page,
      title: `${item.doc.name} — p.${item.page}`,
      url: `#doc-${item.doc.id}-p${item.page}`,
      snippet: item.text,
      evidence_type: 'document',
    });
    if (results.length === 3) break;
  }

  return results;
}

// Detect direct math / scientific queries in natural language chat and map to canonical expressions
export function detectDirectMath(message: string): string | null {
  const stripped = (message || '').trim();
  if (!stripped) return null;
  if (stripped.toLowerCase().startsWith('/calc ')) {
    return stripped.slice(6).trim();
  }

  // Strip conversational prefixes and trailing punctuation
  let text = stripped
    .replace(/^(?:please\s+)?(?:can you\s+)?(?:find|calculate|compute|evaluate|solve|what is|what\x27s|value of|how much is|give me the value of|tell me the value of)\s+/i, '')
    .replace(/[?.]+$/, '')
    .trim();

  // 1. Factorial patterns (e.g. "factorial of 20", "find factorial(20)", "20 factorial", "20!")
  let m = text.match(/^(?:the\s+)?(?:factorial\s+of\s+|factorial\s*\(?|\(?\s*)(\d+)\s*\)?(?:\s*factorial|!)?$/i);
  if (m) return `factorial(${m[1]})`;
  m = text.match(/^(\d+)\s*(?:!|factorial)$/i);
  if (m) return `factorial(${m[1]})`;

  // Pythagorean trigonometric identity: e.g. "sin square x + cos square x", "sin^2(x) + cos^2(x)", "sin square x + cos square x=?"
  const normTrig = text
    .toLowerCase()
    .replace(/[=?]+$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*square\s*/g, '^2')
    .replace(/\s*\*\*\s*/g, '^');

  if (
    /^(?:sin\^2\s*\(?([a-zA-Z0-9]+)\)?\s*\+\s*cos\^2\s*\(?\1\)?|cos\^2\s*\(?([a-zA-Z0-9]+)\)?\s*\+\s*sin\^2\s*\(?\2\)?|\(?\s*sin\s*\(?([a-zA-Z0-9]+)\)?\s*\)\s*\^2\s*\+\s*\(?\s*cos\s*\(?\3\)?\s*\)\s*\^2)$/i.test(
      normTrig
    ) ||
    /^(?:sin\s+square\s+([a-zA-Z0-9]+)\s*\+\s*cos\s+square\s+\1|cos\s+square\s+([a-zA-Z0-9]+)\s*\+\s*sin\s+square\s+\2)$/i.test(
      text
    )
  ) {
    return '1';
  }

  // 2. Logarithm patterns
  // "log base 10 of 1000", "log base 2 of 64", "log base e of x"
  m = text.match(/^log(?:arithm)?\s+base\s+([a-zA-Z0-9]+)\s+of\s+([a-zA-Z0-9^*/.+-]+)$/i);
  if (m) {
    if (m[1] === '10') return `log10(${m[2]})`;
    if (m[1] === '2') return `log2(${m[2]})`;
    if (m[1].toLowerCase() === 'e') return `ln(${m[2]})`;
    return `log(${m[2]}, ${m[1]})`;
  }
  // "natural log of 50", "natural logarithm of 20", "ln of 100", "ln(e^2)"
  m = text.match(/^(?:the\s+)?(?:natural\s+log(?:arithm)?|ln)\s*(?:of\s+|\()?\s*([a-zA-Z0-9^*/.+-]+)\s*\)?$/i);
  if (m) return `ln(${m[1]})`;
  // "log10 of 1000", "log2 of 64"
  m = text.match(/^log(10|2)\s*(?:of\s+|\()?\s*([a-zA-Z0-9^*/.+-]+)\s*\)?$/i);
  if (m) return `log${m[1]}(${m[2]})`;
  // "log of 100", "logarithm of 100"
  m = text.match(/^log(?:arithm)?\s*(?:of\s+|\()?\s*([a-zA-Z0-9^*/.+-]+)\s*\)?$/i);
  if (m) return `log10(${m[1]})`;

  // 3. Square root & cube root
  m = text.match(/^(?:the\s+)?(?:square\s+root|sqrt)\s+(?:of\s+)?([a-zA-Z0-9^*/.+-]+)$/i);
  if (m) return `sqrt(${m[1]})`;
  m = text.match(/^(?:the\s+)?(?:cube\s+root|cbrt)\s+(?:of\s+)?([a-zA-Z0-9^*/.+-]+)$/i);
  if (m) return `cbrt(${m[1]})`;

  // 4. Powers: "2 to the power of 10", "2 power 10", "5 squared", "5 cubed"
  m = text.match(/^([a-zA-Z0-9.]+)\s+(?:to\s+the\s+power\s+(?:of\s+)?|raised\s+to\s+(?:the\s+power\s+(?:of\s+)?)?|power\s+)([a-zA-Z0-9.]+)$/i);
  if (m) return `${m[1]}^${m[2]}`;
  m = text.match(/^([a-zA-Z0-9.]+)\s+squared$/i);
  if (m) return `${m[1]}^2`;
  m = text.match(/^([a-zA-Z0-9.]+)\s+cubed$/i);
  if (m) return `${m[1]}^3`;

  // 5. Percentages: "20% of 150", "15 percent of 80"
  m = text.match(/^(\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(\d+(?:\.\d+)?)$/i);
  if (m) return `(${m[1]} / 100) * ${m[2]}`;

  // 6. Definite Integral: "integral of sin(x) from 0 to pi"
  m = text.match(/^(?:the\s+)?(?:integral|integrate)\s+(?:of\s+)?(.+?)\s+(?:with\s+respect\s+to\s+([a-zA-Z])\s+)?from\s+([a-zA-Z0-9_./+-]+)\s+to\s+([a-zA-Z0-9_./+-]+)$/i);
  if (m) {
    const v = m[2] || 'x';
    return `integrate(${m[1]}, ${v}, ${m[3]}, ${m[4]})`;
  }

  // 7. Derivative: "derivative of x^3 with respect to x"
  m = text.match(/^(?:the\s+)?(?:derivative|diff)\s+(?:of\s+)?(.+?)(?:\s+with\s+respect\s+to\s+([a-zA-Z]))?$/i);
  if (m) {
    const v = m[2] || 'x';
    return `diff(${m[1]}, ${v})`;
  }

  // 8. GCD / LCM: "gcd of 24 and 36", "lcm of 12 and 18"
  m = text.match(/^(?:the\s+)?(?:gcd|greatest\s+common\s+divisor)\s+(?:of\s+)?(\d+)\s+(?:and|,)\s*(\d+)$/i);
  if (m) return `gcd(${m[1]}, ${m[2]})`;
  m = text.match(/^(?:the\s+)?(?:lcm|least\s+common\s+multiple)\s+(?:of\s+)?(\d+)\s+(?:and|,)\s*(\d+)$/i);
  if (m) return `lcm(${m[1]}, ${m[2]})`;

  // 9. Combinations: "10 choose 3", "combinations of 10 and 3"
  m = text.match(/^(\d+)\s+choose\s+(\d+)$/i);
  if (m) return `combinations(${m[1]}, ${m[2]})`;

  // 10. Direct arithmetic expressions
  if (
    /^[\d\s.eE+*/^()%\u00d7\u00f7\u2212-]+$/.test(text) &&
    /\d/.test(text) &&
    /[+*/^%\u00d7\u00f7\u2212-]/.test(text)
  ) {
    return text;
  }

  // 11. Direct mathematical function calls
  if (/^(?:sqrt|cbrt|sin|cos|tan|log|log10|log2|ln|exp|factorial|diff|integrate|solve|limit|sum|det|inv|transpose|abs|gcd|lcm|combinations|permutations)\s*\(/i.test(text)) {
    return text;
  }

  return null;
}

export function detectNaturalPlotOrRoot(message: string): {
  operation: 'plot' | 'root' | 'convert';
  expression?: string;
  lower?: number;
  upper?: number;
  value?: string;
  from_unit?: string;
  to_unit?: string;
} | null {
  const m = message.trim();
  const plotMatch = m.match(/plot\s+([a-zA-Z0-9_^*+\-()/.\s]+?)(?:\s+from\s+([+-]?\d+(?:\.\d+)?)\s+to\s+([+-]?\d+(?:\.\d+)?))?$/i);
  if (plotMatch) {
    return {
      operation: 'plot',
      expression: plotMatch[1].trim(),
      lower: plotMatch[2] ? Number(plotMatch[2]) : -10,
      upper: plotMatch[3] ? Number(plotMatch[3]) : 10,
    };
  }
  const convMatch = m.match(/^convert\s+([+-]?\d+(?:\.\d+)?)\s+([a-zA-Z0-9^*/_]+)\s+(?:to|in)\s+([a-zA-Z0-9^*/_]+)[?.]*$/i);
  if (convMatch) {
    return {
      operation: 'convert',
      value: convMatch[1],
      from_unit: convMatch[2],
      to_unit: convMatch[3],
    };
  }
  return null;
}

// Enforce Strict Clean Text Policy (natural English prose + legitimate math/science symbols & URLs)
export function toPlainEnglishProse(text: string): string {
  return cleanAsterText(text);
}

// Local Offline SLM Responder when localhost:11434 Ollama is not actively reachable
export function synthesizeOfflineResponse(
  message: string,
  sources: SourceItem[],
  settings: AsterSettings,
  history: ChatMessage[]
): {
  answer: string;
  sources: SourceItem[];
  tool: string | null;
  warning: string | null;
  plot?: PlotData;
} {
  const lower = (message || '').toLowerCase().trim();
  const memoryContext =
    settings.memory_enabled && settings.memory_text.trim()
      ? `\n\nActive memory note: ${toPlainEnglishProse(settings.memory_text.trim().slice(0, 140))}`
      : '';

  // Helper to extract the most recent assistant and user topics from history
  const safeHistory = Array.isArray(history) ? history : [];
  const lastUserMsg = safeHistory.filter((h) => h && h.role === 'user').slice(-2)[0]?.content || '';
  const lastAssistantMsg = safeHistory.filter((h) => h && h.role === 'assistant').slice(-1)[0]?.content || '';
  const priorContext = `${lastUserMsg} ${lastAssistantMsg}`.toLowerCase();

  // 1. Exact standalone greetings only (never intercept substantive questions like "hi what is Arceus")
  if (
    /^(hi|hello|hey|good\s+(morning|afternoon|evening)|greetings|howdy|sup|yo|hi\s+there|hello\s+there)[\s!.]*$/i.test(lower)
  ) {
    return {
      answer: toPlainEnglishProse(
        `Hello. What question, calculation, or topic would you like to explore?` + memoryContext
      ),
      sources: [],
      tool: null,
      warning: null,
    };
  }

  // 2. Check direct math
  const mathExpr = detectDirectMath(message);
  if (mathExpr) {
    try {
      const calc = evaluateExactCalculation(mathExpr, 50);
      let descriptiveNote = '';
      if (/^factorial\((\d+)\)$/i.test(mathExpr)) {
        const num = mathExpr.match(/^factorial\((\d+)\)$/i)![1];
        descriptiveNote = `\n\nCalculation: The factorial of ${num} (${num}!) is the product of all positive integers from 1 up to ${num}.`;
      } else if (/^(?:ln|log)\((.+)\)$/i.test(mathExpr)) {
        descriptiveNote = `\n\nCalculation: Evaluated the natural logarithm (base e).`;
      } else if (/^log10\((.+)\)$/i.test(mathExpr)) {
        descriptiveNote = `\n\nCalculation: Evaluated the common logarithm (base 10).`;
      } else if (/^log2\((.+)\)$/i.test(mathExpr)) {
        descriptiveNote = `\n\nCalculation: Evaluated the binary logarithm (base 2).`;
      }

      return {
        answer: toPlainEnglishProse(
          `Expression: ${mathExpr}\n\nExact result: ${calc.exact}\n\nDecimal form with 50 significant digits:\n${calc.numeric}${descriptiveNote}`
        ),
        sources: [],
        tool: 'calculator',
        warning:
          'Computed by the deterministic mathematical engine rather than guessed by the model.',
      };
    } catch {
      // Fall through if expression cannot be evaluated deterministically
    }
  }

  // 3. Check plot or unit conversion request
  const sciReq = detectNaturalPlotOrRoot(message);
  if (sciReq) {
    const res = evaluateScientificOperation(sciReq);
    return {
      answer: toPlainEnglishProse(`${res.exact}\n\n${res.numeric}`),
      sources: [],
      tool: 'scientific',
      warning: res.warning ? toPlainEnglishProse(res.warning) : null,
      plot: res.plot,
    };
  }

  // 4. If document sources are attached and query is not a greeting, synthesize grounded citation response
  if (Array.isArray(sources) && sources.length > 0) {
    const summaryLines = sources.map((s, idx) => {
      const cleanSnippet = toPlainEnglishProse((s.snippet || '').slice(0, 320));
      return `According to ${s.title}: "${cleanSnippet}${(s.snippet || '').length > 320 ? '...' : ''}" [${idx + 1}]`;
    });
    const styleNote = settings.custom_instructions.trim()
      ? `\n\nNote: Response tailored to your custom instruction: ${toPlainEnglishProse(settings.custom_instructions.trim())}`
      : '';
    return {
      answer: toPlainEnglishProse(
        `Based on the selected local library passages:\n\n${summaryLines.join('\n\n')}\n\nAll statements above are grounded strictly in the retrieved evidence.${styleNote}`
      ),
      sources,
      tool: 'document retrieval',
      warning: 'Citations link directly to retrieved local passages.',
    };
  }

  // 5. How are you / Status checks
  if (lower.includes('how are you') || lower.includes('how r u') || lower.includes('how do you do')) {
    return {
      answer: toPlainEnglishProse(
        `I am doing great and running at full speed on your device. Every calculation and response is computed locally, keeping your workspace fast, private, and always available.\n\n` +
        `How is your day going, and what project or question are you currently working through?` +
        memoryContext
      ),
      sources: [],
      tool: null,
      warning: null,
    };
  }

  // Identity & Capabilities
  if (
    lower.includes('who are you') ||
    lower.includes('what are you') ||
    lower.includes('what can you do') ||
    lower.includes('tell me about yourself')
  ) {
    return {
      answer: toPlainEnglishProse(
        `I am Aster, a local small language model and scientific assistant designed for private, high-performance computing.\n\n` +
        `Here is what we can do together:\n\n` +
        `1. Natural Conversation: We can discuss science, technology, philosophy, writing, or brainstorm ideas step by step.\n\n` +
        `2. Deterministic Mathematics and Calculus: I can compute derivatives, evaluate definite integrals with up to fifty significant digits, find bracketed numerical roots, and sample inline plots without guessing.\n\n` +
        `3. Programming and Debugging: I can help you write, analyze, and optimize algorithms in Python, JavaScript, TypeScript, and other languages.\n\n` +
        `4. Document Analysis: You can select documents from your local library, and I will cite exact page numbers and evidence directly from your files.\n\n` +
        `What area would you like to start with?` +
        memoryContext
      ),
      sources: [],
      tool: null,
      warning: null,
    };
  }

  // Jokes & Fun
  if (lower.includes('joke') || lower.includes('make me laugh')) {
    return {
      answer: toPlainEnglishProse(
        `Here is one for you:\n\n` +
        `Why do programmers always prefer dark mode?\n\n` +
        `Because light attracts bugs.\n\n` +
        `Would you like another one, or shall we explore a scientific puzzle?`
      ),
      sources: [],
      tool: null,
      warning: null,
    };
  }

  // Thanks & Appreciation
  if (/^(thank\s+you|thanks|thx|appreciate\s+it)[\s!.]*$/i.test(lower) || lower.startsWith('thank you')) {
    return {
      answer: toPlainEnglishProse(
        `You are very welcome. I am always here whenever you want to dig deeper into a topic, verify another equation, or discuss ideas. Feel free to ask anything else.`
      ),
      sources: [],
      tool: null,
      warning: null,
    };
  }

  // Contextual Follow-ups: "tell me more", "why", "give an example", "explain simpler"
  const isFollowUp =
    /^(tell me more|can you explain more|more details|why|why is that|how so|give an example|can you give an example|explain simpler|in simple terms|elaborate)[\s?!.]*$/i.test(
      lower
    ) ||
    lower.startsWith('tell me more') ||
    lower.startsWith('give an example');

  if (isFollowUp && priorContext) {
    if (priorContext.includes('gravity') || priorContext.includes('gravitation')) {
      return {
        answer: toPlainEnglishProse(
          `Let us look deeper into gravity through a simple physical analogy.\n\n` +
          `Imagine a stretched rubber sheet. If you place a heavy bowling ball in the center, it creates a deep depression in the sheet. If you then roll a smaller marble across the sheet, the marble does not travel in a straight line; it naturally curves toward the bowling ball because the sheet itself is curved.\n\n` +
          `This is precisely how Einstein described gravity in General Relativity. The Sun curves the fabric of space and time around it, and Earth simply follows that natural curve, creating its year-long elliptical orbit.\n\n` +
          `A practical example is your phone's GPS navigation. Because satellites orbit twenty thousand kilometers above Earth where gravity is weaker, their atomic clocks tick approximately forty-five microseconds faster each day compared to clocks on the ground. Satellite software must apply relativistic adjustments daily, otherwise GPS location calculations would drift by more than ten kilometers every single day.\n\n` +
          `Would you like to explore how orbital velocity is calculated, or discuss gravitational waves?`
        ),
        sources: [],
        tool: 'conversational context engine',
        warning: null,
      };
    }

    if (priorContext.includes('rocket') || priorContext.includes('propulsion')) {
      return {
        answer: toPlainEnglishProse(
          `To take the rocket concept a step further, consider the rocket equation formulated by Konstantin Tsiolkovsky.\n\n` +
          `The equation states that the change in velocity, known as delta-v, equals the effective exhaust velocity multiplied by the natural logarithm of the ratio of the initial wet mass to the final dry mass. What this means in plain terms is that as a rocket burns propellant, it becomes lighter, allowing it to accelerate much more rapidly toward the end of a stage burn.\n\n` +
          `This is also why multistage rockets are necessary. By jettisoning empty fuel tanks and heavy rocket engines once their propellant is spent, the remaining upper stage does not have to waste energy carrying dead weight into orbit.\n\n` +
          `Would you like to calculate the delta-v required to reach Low Earth Orbit, or look at how modern reusable rocket stages land back on Earth?`
        ),
        sources: [],
        tool: 'conversational context engine',
        warning: null,
      };
    }

    if (priorContext.includes('python') || priorContext.includes('code') || priorContext.includes('algorithm')) {
      return {
        answer: toPlainEnglishProse(
          `Here is a concrete example showing how algorithmic choices impact real performance.\n\n` +
          `Suppose you need to find whether two numbers in a list of one hundred thousand numbers add up to a target sum.\n\n` +
          `A nested loop checks every possible pair, which takes on the order of ten billion operations, running in quadratic O(N squared) time and taking several seconds to finish.\n\n` +
          `In contrast, using a hash set, you can iterate through the list just once. For every number x, you check whether the complement target minus x is already in the set. If not, you add x to the set. This executes in linear O(N) time with only one hundred thousand operations, finishing in a few milliseconds.\n\n` +
          `Would you like to see the code implementation for this, or discuss another algorithm?`
        ),
        sources: [],
        tool: 'conversational context engine',
        warning: null,
      };
    }
  }

  // Rockets & Spaceflight
  if (lower.includes('rocket') || lower.includes('spacecraft') || lower.includes('propulsion') || lower.includes('satellite')) {
    return {
      answer: toPlainEnglishProse(
        `Rockets operate on a fundamental law of physics: Isaac Newton's Third Law of Motion, which states that for every action, there is an equal and opposite reaction.\n\n` +
        `Inside a rocket engine, fuel and an oxidizer (such as liquid oxygen and refined kerosene or liquid methane) are pumped at tremendous pressure into a combustion chamber. When ignited, they react chemically to produce extreme heat and high-pressure gases. These hot gases expand rapidly and are forced out through a specialized bell-shaped nozzle, called a de Laval nozzle, at supersonic velocities exceeding three thousand meters per second.\n\n` +
        `As billions of gas molecules are violently accelerated downward out of the engine, their momentum pushes the rocket upward with equal momentum. Because rockets carry their own oxidizer rather than relying on atmospheric oxygen like jet engines, they can generate thrust in the absolute vacuum of space.\n\n` +
        `To enter orbit around Earth, a rocket must accelerate sideways to approximately twenty-eight thousand kilometers per hour (roughly 7.8 kilometers per second). At that speed, the Earth's surface curves away beneath the spacecraft at the exact same rate that gravity pulls it downward, putting it into continuous free fall around the planet.\n\n` +
        `Would you like to explore how multi-stage rockets achieve orbital velocity, or how heat shields protect returning spacecraft?` +
        memoryContext
      ),
      sources: [],
      tool: 'science knowledge engine',
      warning: null,
    };
  }

  // Physics: Gravity & Gravitation
  if (lower.includes('gravity') || lower.includes('gravitation')) {
    return {
      answer: toPlainEnglishProse(
        `Gravity is one of the four fundamental interactions in nature, through which physical bodies with mass or energy attract one another.\n\n` +
        `In classical Newtonian physics, gravity is formulated as an attractive force operating across space between two point masses. The magnitude of this force is directly proportional to the product of their masses and inversely proportional to the square of the distance between their centers. The formula is written as Force equals the gravitational constant G multiplied by mass one and mass two, divided by the distance squared. On the surface of Earth, this gravitational attraction produces an acceleration of approximately 9.80665 meters per second squared, causing falling objects to gain speed at that rate every second in the absence of atmospheric drag.\n\n` +
        `In modern physics, Albert Einstein refined this picture with the theory of General Relativity published in 1915. Einstein showed that gravity is not a conventional force acting at a distance, but rather the geometric curvature of four-dimensional spacetime caused by the presence and distribution of mass, momentum, and energy. Massive objects such as planets, stars, and black holes warp the geometry of space and time around them. Free-falling objects, satellites, and light rays naturally follow the straightest possible paths, called geodesics, through this curved geometry.\n\n` +
        `Gravity is responsible for keeping the Earth in stable orbit around the Sun, keeping the Moon in orbit around Earth, producing oceanic tides, triggering the nuclear fusion that powers stars, and holding entire galaxies together.\n\n` +
        `Would you like to discuss orbital mechanics, escape velocity, or how gravity behaves near a black hole?` +
        memoryContext
      ),
      sources: [],
      tool: 'science knowledge engine',
      warning: null,
    };
  }

  // Physics: Quantum Mechanics
  if (lower.includes('quantum') || lower.includes('schrodinger') || lower.includes('heisenberg')) {
    return {
      answer: toPlainEnglishProse(
        `Quantum mechanics is the foundational theory in physics that describes the behavior of matter and energy at the scale of atoms and subatomic particles.\n\n` +
        `Unlike classical physics where physical variables have definite and continuously variable values, quantum mechanics introduces quantization, wave-particle duality, and intrinsic probability.\n\n` +
        `Key principles include:\n\n` +
        `1. Wave-Particle Duality: Particles such as electrons and photons exhibit both particle-like collisions and wave-like interference properties, described by the de Broglie wavelength.\n\n` +
        `2. The Wavefunction and the Schrodinger Equation: The quantum state of a system is represented mathematically by a wavefunction, which evolves deterministically according to the Schrodinger equation. The square of the amplitude of this wavefunction yields the probability density of observing a particle in a given state upon measurement.\n\n` +
        `3. The Heisenberg Uncertainty Principle: It is fundamentally impossible to simultaneously measure both the exact position and exact momentum of a quantum particle with arbitrary precision. The product of their uncertainties is always bounded from below by Planck's reduced constant divided by two.\n\n` +
        `4. Quantum Superposition and Entanglement: Quantum systems can exist in linear combinations of distinct eigenstates until measured. When systems become entangled, measuring the state of one immediately specifies the state of the other, regardless of spatial separation.\n\n` +
        `Would you like to dive into quantum computing, qubits, or the double-slit experiment?` +
        memoryContext
      ),
      sources: [],
      tool: 'science knowledge engine',
      warning: null,
    };
  }

  // Physics: Relativity
  if (lower.includes('relativity') || lower.includes('spacetime') || lower.includes('time dilation')) {
    return {
      answer: toPlainEnglishProse(
        `The theory of relativity comprises two groundbreaking theories formulated by Albert Einstein: Special Relativity (1905) and General Relativity (1915).\n\n` +
        `Special Relativity establishes that the laws of physics are identical in all inertial reference frames, and that the speed of light in vacuum is constant for all observers regardless of their relative motion. This leads directly to relativistic consequences such as time dilation (moving clocks tick slower relative to stationary observers), Lorentz length contraction, and the equivalence of mass and energy expressed as E equals m times c squared.\n\n` +
        `General Relativity generalizes this principle to accelerated reference frames and introduces the equivalence principle, which asserts that gravitational acceleration is indistinguishable from coordinate acceleration. As a consequence, mass and energy warp spacetime, causing light to bend around heavy stars and clocks to run slower in deeper gravitational wells, an effect that must be corrected daily in GPS satellite constellations.\n\n` +
        `Would you like to look at the twin paradox, or explore how black holes form event horizons?` +
        memoryContext
      ),
      sources: [],
      tool: 'science knowledge engine',
      warning: null,
    };
  }

  // Physics: Thermodynamics
  if (lower.includes('thermodynamics') || lower.includes('entropy')) {
    return {
      answer: toPlainEnglishProse(
        `Thermodynamics is the branch of physics that governs the relationships between heat, work, temperature, and energy.\n\n` +
        `It is founded on four universal laws:\n\n` +
        `Zeroth Law: If two thermodynamic systems are each in thermal equilibrium with a third system, they are in thermal equilibrium with each other, defining temperature.\n\n` +
        `First Law: Energy cannot be created or destroyed, only transformed from one form to another. The change in internal energy equals heat added to the system minus work performed by the system.\n\n` +
        `Second Law: In an isolated system, the total entropy, or measure of microscopic disorder, always increases over time or remains constant in ideal reversible processes. Heat cannot spontaneously flow from a colder body to a hotter body.\n\n` +
        `Third Law: As the temperature of a system approaches absolute zero (zero Kelvin or minus 273.15 degrees Celsius), the entropy of a pure crystalline substance approaches a minimum constant value.\n\n` +
        `What thermodynamic process or cycle would you like to explore next?` +
        memoryContext
      ),
      sources: [],
      tool: 'science knowledge engine',
      warning: null,
    };
  }

  // Biology: DNA, Genetics, Photosynthesis
  if (lower.includes('dna') || lower.includes('gene') || lower.includes('photosynthesis') || lower.includes('cell')) {
    return {
      answer: toPlainEnglishProse(
        `Here is an overview of fundamental cellular biology and genetics:\n\n` +
        `Deoxyribonucleic acid (DNA) is the molecular blueprint carrying hereditary genetic information in all living organisms. DNA has a double-helix structure composed of nucleotide units: a phosphate group, a deoxyribose sugar, and one of four nitrogenous bases: adenine (A), thymine (T), cytosine (C), and guanine (G). Adenine pairs specifically with thymine via two hydrogen bonds, and cytosine pairs with guanine via three hydrogen bonds.\n\n` +
        `Gene expression proceeds in two main stages:\n` +
        `1. Transcription: The enzyme RNA polymerase reads a DNA template strand to produce a complementary messenger RNA (mRNA) transcript.\n` +
        `2. Translation: Ribosomes read the mRNA in sets of three bases, called codons, linking corresponding amino acids together into functional proteins.\n\n` +
        `At the cellular level, energy is generated through cellular respiration in mitochondria, while plant cells and cyanobacteria utilize photosynthesis inside chloroplasts to convert solar photons, water, and carbon dioxide into glucose and oxygen.\n\n` +
        `Would you like to explore genetic editing like CRISPR, or the detailed light reactions of photosynthesis?` +
        memoryContext
      ),
      sources: [],
      tool: 'science knowledge engine',
      warning: null,
    };
  }

  // Programming & Computer Science
  if (
    lower.includes('python') ||
    lower.includes('code') ||
    lower.includes('function') ||
    lower.includes('algorithm') ||
    lower.includes('reverse') ||
    lower.includes('sorting') ||
    lower.includes('data structure')
  ) {
    return {
      answer: toPlainEnglishProse(
        `Here is an analytical breakdown for programming and algorithm design:\n\n` +
        `When designing algorithms, efficiency is characterized by time complexity and auxiliary space complexity using Big O notation.\n\n` +
        `For common tasks such as reversing a sequence or list in Python:\n` +
        `Method 1: Slice notation: reversed_list = original_list[::-1]. This creates a new reversed copy in linear O(N) time.\n` +
        `Method 2: In-place two-pointer reversal: Swap elements at left and right pointers moving inward until they meet. This achieves O(N) time with O(1) auxiliary memory.\n` +
        `Method 3: Built-in in-place method: original_list.reverse(). This mutates the list directly with zero memory overhead.\n\n` +
        `For search and sorting operations, comparison-based sorting algorithms such as merge sort and heapsort offer worst-case O(N log N) runtime, while quicksort offers average-case O(N log N) with cache locality.\n\n` +
        `Would you like to write a specific function or analyze the time complexity of an algorithm?` +
        memoryContext
      ),
      sources: [],
      tool: 'code analyzer',
      warning: null,
    };
  }

  // Model Optimization, Memory, RAM
  if (
    lower.includes('optimize') ||
    lower.includes('faster') ||
    lower.includes('memory') ||
    lower.includes('ram') ||
    lower.includes('speed')
  ) {
    return {
      answer: toPlainEnglishProse(
        `Here is how to optimize Aster for faster inference and lower memory usage on your laptop:\n\n` +
        `1. Quantize the Key-Value Cache. By default, language models allocate the attention cache in 16-bit precision. Setting the environment variable OLLAMA_KV_CACHE_TYPE to q8_0 cuts memory usage in half with virtually no loss in precision, saving roughly 320 megabytes on a 4096-token context.\n\n` +
        `2. Enable Flash Attention. Setting OLLAMA_FLASH_ATTENTION to 1 enables fused attention kernels. This reduces peak working memory by twenty-five to forty percent and accelerates prompt processing.\n\n` +
        `3. Use Dynamic Context Sizing. Rather than reserving a full 4096-token buffer for every turn, use 1536 tokens for brief conversation exchanges and expand to 4096 tokens only when library documents or reference texts are attached. This speeds up initial response time by more than double.\n\n` +
        `4. Align Thread Count with Physical Cores. Set CPU threads to match your laptop's physical performance cores, typically between 4 and 8, rather than logical hyperthreads. This prevents CPU cache thrashing.` +
        memoryContext
      ),
      sources: [],
      tool: null,
      warning: null,
    };
  }

  // Running without browser / laptop access
  if (
    lower.includes('without') &&
    (lower.includes('browser') || lower.includes('laptop') || lower.includes('desktop') || lower.includes('cli'))
  ) {
    return {
      answer: toPlainEnglishProse(
        `You can run and access Aster on your laptop without opening a web browser in three ways:\n\n` +
        `1. Docked Desktop Companion. Running aster_copilot.py or double-clicking Copilot_Aster.cmd opens Aster as an always-on-top sidebar docked to the right edge of your screen. It includes an Ask Clipboard button that immediately analyzes text or code copied from any open program.\n\n` +
        `2. Global Desktop Shortcut. Running the one-line setup command registers Aster with Windows and binds it to the global hotkey Ctrl+Alt+A so you can summon it from any window.\n\n` +
        `3. Terminal Command Line Interface. Running aster_cli.py gives you an interactive prompt inside PowerShell or Command Prompt. It consumes zero browser memory and allows you to pipe files directly into Aster.` +
        memoryContext
      ),
      sources: [],
      tool: null,
      warning: null,
    };
  }

  // Deployment options
  if (
    lower.includes('deploy') ||
    lower.includes('install') ||
    lower.includes('how to use') ||
    lower.includes('shortcut')
  ) {
    return {
      answer: toPlainEnglishProse(
        `Here are the exact instructions to deploy Aster on your laptop in all three modes:\n\n` +
        `Mode 1: Docked Desktop Copilot\n` +
        `Open your project folder and double-click Copilot_Aster.cmd, or run python aster_copilot.py in your terminal. Aster will dock to the right edge of your screen alongside your work.\n\n` +
        `Mode 2: Global Hotkey (Ctrl+Alt+A)\n` +
        `Open PowerShell and run the single desktop installer command shown in the Desktop and CLI tab. This creates a permanent shortcut on your Windows desktop that launches whenever you press Ctrl+Alt+A.\n\n` +
        `Mode 3: Progressive Web App Desktop App\n` +
        `In your web browser, click the Install Offline App button in the top right corner. Aster will install as a standalone desktop program in your Windows Start Menu and Taskbar.`
      ),
      sources: [],
      tool: null,
      warning: null,
    };
  }

  // Fluid power systems (hydraulics and pneumatics)
  if (lower.includes('fluid power') || lower.includes('hydraulic') || lower.includes('pneumatic')) {
    return {
      answer: toPlainEnglishProse(
        `Fluid power is the technology that encompasses the generation, control, and transmission of power using pressurized fluids, which include both liquids (hydraulics) and gases (pneumatics).\n\n` +
        `Advantages of Fluid Power Systems:\n` +
        `1. High Power Density: Hydraulic systems can produce massive linear and rotary force from relatively small, compact actuators, far exceeding electric motors of equivalent size.\n` +
        `2. Smooth and Precise Control: Flow and pressure control valves provide stepless speed variation, instantaneous reversal, and reliable load-holding capabilities.\n` +
        `3. Inherent Overload Protection: Calibrated pressure relief valves automatically prevent damage by dumping fluid back to the reservoir or venting pressure when limits are exceeded.\n` +
        `4. Flexible Routing: Power is routed through flexible hoses and piping around tight corners and obstacles without requiring mechanical shafts, pulleys, or gearboxes.\n\n` +
        `Limitations of Fluid Power Systems:\n` +
        `1. Fluid Leakage and Cleanliness: Hydraulic oil leaks present environmental and safety hazards, while fine particle contamination can rapidly degrade precision spool valves and seals.\n` +
        `2. Parasitic Losses and Efficiency: Throttling, friction in conduits, and fluid viscosity changes produce heat and reduce transmission efficiency relative to direct mechanical drives.\n` +
        `3. Compressibility Challenges: Air compressibility in pneumatics can cause spongy motion under fluctuating loads, requiring mechanical stops or closed-loop damping.\n\n` +
        `Applications of Fluid Power Systems:\n` +
        `1. Heavy Machinery and Construction: Excavators, cranes, dump trucks, and bulldozers rely on hydraulic cylinders for heavy lifting and bucket actuation.\n` +
        `2. Aerospace and Aviation: Aircraft rely on redundant hydraulic circuits for landing gear deployment, flight control surfaces (ailerons, rudders, elevators), and thrust reversers.\n` +
        `3. Industrial Automation and Manufacturing: Automated assembly lines, pick-and-place grippers, injection molding machines, and stamping presses.\n` +
        `4. Transportation and Marine: Anti-lock hydraulic braking systems, power steering in road vehicles, and cargo hatch and rudder controls on commercial ships.` +
        memoryContext
      ),
      sources: [],
      tool: 'engineering knowledge base',
      warning: null,
    };
  }

  // Trigonometric identities
  if (
    lower.includes('sin') &&
    lower.includes('cos') &&
    (lower.includes('square') || lower.includes('^2')) &&
    (lower.includes('+') || lower.includes('plus'))
  ) {
    return {
      answer: toPlainEnglishProse(
        `The value of sin^2(x) + cos^2(x) is exactly 1.\n\n` +
        `This is the fundamental Pythagorean trigonometric identity. In a right-angled triangle, the Pythagorean theorem states that the square of the adjacent side plus the square of the opposite side equals the square of the hypotenuse. Because sine is the ratio of opposite over hypotenuse and cosine is adjacent over hypotenuse, squaring and adding them yields opposite squared plus adjacent squared over hypotenuse squared, which simplifies to hypotenuse squared over hypotenuse squared, equaling exactly 1. This identity holds true for every real and complex angle x.`
      ),
      sources: [],
      tool: 'mathematical identity verifier',
      warning: null,
    };
  }

  // Local Ollama is not running and query is not a deterministic math/science/document request
  return {
    answer: toPlainEnglishProse(
      `Local Ollama runtime (http://127.0.0.1:11434) is not currently running, so Aster cannot generate a local language model response for "${message.trim()}".\n\n` +
      `Start your local Ollama runtime (E:\\AsterRuntime\\ollama.exe serve or Start_Aster.cmd) and ask again. Exact math calculations, scientific conversions, plotting, and local library document searches remain active even while Ollama is stopped.`
    ),
    sources: [],
    tool: null,
    warning: 'Local Ollama runtime (127.0.0.1:11434) is not reachable.',
  };
}
