import React, { useState } from 'react';
import { Calculator } from 'lucide-react';
import { CalculationResult } from '../types';
import {
  evaluateExactCalculation,
  evaluateScientificOperation,
} from '../services/asterEngine';
import { PlotViewer } from './PlotViewer';

type ScienceMode = 'calculate' | 'convert' | 'statistics' | 'root' | 'plot';

export const CalculatorPanel: React.FC = () => {
  const [mode, setMode] = useState<ScienceMode>('calculate');
  const [expression, setExpression] = useState('integrate(sin(x), x, 0, pi)');
  const [convValue, setConvValue] = useState('100');
  const [fromUnit, setFromUnit] = useState('degC');
  const [toUnit, setToUnit] = useState('degF');
  const [statsInput, setStatsInput] = useState('1, 2, 3, 4');
  const [funcExpr, setFuncExpr] = useState('cos(x) - x');
  const [lowerBound, setLowerBound] = useState('-10');
  const [upperBound, setUpperBound] = useState('10');
  const [precision, setPrecision] = useState<number>(50);
  const [error, setError] = useState<string>('');
  const [result, setResult] = useState<CalculationResult | null>(() => {
    try {
      return evaluateExactCalculation('integrate(sin(x), x, 0, pi)', 50);
    } catch {
      return null;
    }
  });
  const [lastLabel, setLastLabel] = useState('integrate(sin(x), x, 0, pi)');

  const handleModeChange = (nextMode: ScienceMode) => {
    setMode(nextMode);
    setError('');
    if (nextMode === 'root' && funcExpr === 'sin(x)') {
      setFuncExpr('cos(x) - x');
      setLowerBound('0');
      setUpperBound('1');
    } else if (nextMode === 'plot' && funcExpr === 'cos(x) - x' && lowerBound === '0' && upperBound === '1') {
      setFuncExpr('sin(x) + 0.3 * cos(3 * x)');
      setLowerBound('-10');
      setUpperBound('10');
    }
  };

  const handleCalculate = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!Number.isInteger(precision) || precision < 15 || precision > 100) {
      setError('Choose a whole-number precision between 15 and 100 significant digits.');
      return;
    }

    try {
      if (mode === 'calculate') {
        const res = evaluateExactCalculation(expression, precision);
        setResult(res);
        setLastLabel(expression);
      } else if (mode === 'convert') {
        const res = evaluateScientificOperation({
          operation: 'convert',
          value: convValue,
          from_unit: fromUnit,
          to_unit: toUnit,
          precision,
        });
        setResult(res);
        setLastLabel(`${convValue} ${fromUnit} → ${toUnit}`);
      } else if (mode === 'statistics') {
        const parts = statsInput
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        const res = evaluateScientificOperation({
          operation: 'statistics',
          values: parts,
          precision,
        });
        setResult(res);
        setLastLabel(`statistics([${parts.slice(0, 6).join(', ')}${parts.length > 6 ? ', …' : ''}])`);
      } else if (mode === 'root') {
        const res = evaluateScientificOperation({
          operation: 'root',
          expression: funcExpr,
          lower: Number(lowerBound),
          upper: Number(upperBound),
          precision,
        });
        setResult(res);
        setLastLabel(`root(${funcExpr}, x ∈ [${lowerBound}, ${upperBound}])`);
      } else if (mode === 'plot') {
        const res = evaluateScientificOperation({
          operation: 'plot',
          expression: funcExpr,
          lower: Number(lowerBound),
          upper: Number(upperBound),
          precision,
        });
        setResult(res);
        setLastLabel(`plot(${funcExpr}, x ∈ [${lowerBound}, ${upperBound}])`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Calculation failed.');
    }
  };

  const symbolicExamples = [
    '0.1 + 0.2',
    'factorial(20)',
    'ln(e^2)',
    'log10(1000)',
    'sqrt(2)',
    'diff(x^3 + sin(x), x)',
    'integrate(sin(x), x, 0, pi)',
    'solve(x^2 - 2, x)',
    'det([[1, 2], [3, 4]])',
    'inv([[1, 2], [3, 4]])',
  ];

  return (
    <div className="space-y-7">
      <div className="flex items-center justify-between border-b border-[#2a3733] pb-5">
        <div>
          <p className="text-xs font-medium text-[#9fbaa9] tracking-wide">
            Deterministic Offline Math &amp; Science Engine
          </p>
          <h2 className="mt-1 font-display text-2xl md:text-3xl font-normal text-[#ecf1ec]">
            For the numbers that matter.
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-[#a2b0a8]">
            Runs 100% offline without guessing. In Aster v3.0, all five scientific modes (Exact Symbolic, Unit Conversion, Exact Statistics, Bracketed Root Finder, and 401-Sample Function Plotter) are wired and active.
          </p>
        </div>
        <span className="text-xs font-mono text-[#a2b0a8] whitespace-nowrap shrink-0">
          Independent of SLM · 15–100 digits
        </span>
      </div>

      <form
        onSubmit={handleCalculate}
        className="rounded-2xl border border-[#2a3733] bg-[#161f1d] p-6 space-y-5"
      >
        <div>
          <label htmlFor="science-tool" className="block text-xs font-medium text-[#ecf1ec] mb-2">
            Math &amp; Scientific Tool
          </label>
          <select
            id="science-tool"
            value={mode}
            onChange={(e) => handleModeChange(e.target.value as ScienceMode)}
            className="w-full rounded-lg border border-[#38473f] bg-[#101716] px-3.5 py-2.5 text-xs text-[#ecf1ec]"
          >
            <option value="calculate">Exact &amp; symbolic calculator (algebra, calculus, matrices)</option>
            <option value="convert">Unit conversion (temperature, mechanics, energy, data)</option>
            <option value="statistics">Exact rational &amp; high-precision statistics</option>
            <option value="root">Bracketed numerical root finder (bisection)</option>
            <option value="plot">Function plot (401-sample discontinuity-aware SVG)</option>
          </select>
        </div>

        {mode === 'calculate' && (
          <div className="space-y-3">
            <label htmlFor="expression" className="block text-xs font-medium text-[#ecf1ec]">
              What would you like to calculate?
            </label>
            <textarea
              id="expression"
              rows={3}
              maxLength={500}
              value={expression}
              onChange={(e) => setExpression(e.target.value)}
              placeholder="e.g. sqrt(2) or solve(x^2 - 2, x)"
              className="w-full rounded-lg border border-[#3c5043] bg-[#101716] p-3.5 font-mono text-sm text-[#ecf1ec] focus:outline-none focus:border-[#b3dec6]"
            />
            <p className="text-xs text-[#a2b0a8]">
              Supports natural log <code className="font-mono text-[#b3dec6]">ln(x)</code>, common log <code className="font-mono text-[#b3dec6]">log10(x)</code>, <code className="font-mono text-[#b3dec6]">factorial(n)</code>, exponents (<code className="font-mono text-[#b3dec6]">^</code> or <code className="font-mono text-[#b3dec6]">**</code>), and exact rationals like <code className="font-mono text-[#b3dec6]">0.1 + 0.2</code> (<code className="font-mono">3/10</code>).
            </p>
            <div>
              <div className="text-[11px] font-medium text-[#7e9186] mb-2">Try an expression</div>
              <div className="flex flex-wrap gap-2">
                {symbolicExamples.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setExpression(ex)}
                    className="rounded-md border border-[#37463c] bg-[#101716] px-2.5 py-1.5 font-mono text-xs text-[#c0cec3] hover:border-[#63836c] hover:text-[#b3dec6] transition-colors whitespace-nowrap"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {mode === 'convert' && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">
                Value to convert
              </label>
              <input
                type="text"
                value={convValue}
                onChange={(e) => setConvValue(e.target.value)}
                className="w-full rounded-lg border border-[#3c5043] bg-[#101716] px-3.5 py-2 font-mono text-sm text-[#ecf1ec]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">From unit</label>
                <input
                  type="text"
                  value={fromUnit}
                  onChange={(e) => setFromUnit(e.target.value)}
                  className="w-full rounded-lg border border-[#3c5043] bg-[#101716] px-3.5 py-2 font-mono text-sm text-[#ecf1ec]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">To unit</label>
                <input
                  type="text"
                  value={toUnit}
                  onChange={(e) => setToUnit(e.target.value)}
                  className="w-full rounded-lg border border-[#3c5043] bg-[#101716] px-3.5 py-2 font-mono text-sm text-[#ecf1ec]"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {[
                { v: '100', f: 'degC', t: 'degF', label: '100 degC → degF' },
                { v: '36', f: 'km/h', t: 'm/s', label: '36 km/h → m/s' },
                { v: '-40', f: 'degF', t: 'degC', label: '-40 degF → degC' },
                { v: '1', f: 'atm', t: 'kPa', label: '1 atm → kPa' },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setConvValue(preset.v);
                    setFromUnit(preset.f);
                    setToUnit(preset.t);
                  }}
                  className="rounded-md border border-[#37463c] bg-[#101716] px-2.5 py-1.5 font-mono text-xs text-[#c0cec3] hover:border-[#63836c] hover:text-[#b3dec6] whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {mode === 'statistics' && (
          <div className="space-y-3">
            <label className="block text-xs font-medium text-[#ecf1ec]">
              Numbers (separated by commas, spaces, or newlines)
            </label>
            <textarea
              rows={3}
              value={statsInput}
              onChange={(e) => setStatsInput(e.target.value)}
              placeholder="1, 2, 3, 4"
              className="w-full rounded-lg border border-[#3c5043] bg-[#101716] p-3.5 font-mono text-sm text-[#ecf1ec]"
            />
            <div className="flex flex-wrap gap-2">
              {['1, 2, 3, 4', '0.1, 0.2, 0.3', '10, 20, 35, 50, 85', '-9, -1, 0, 2, 5'].map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setStatsInput(sample)}
                  className="rounded-md border border-[#37463c] bg-[#101716] px-2.5 py-1.5 font-mono text-xs text-[#c0cec3] hover:border-[#63836c] hover:text-[#b3dec6] whitespace-nowrap"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
        )}

        {(mode === 'root' || mode === 'plot') && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">
                Function of <code className="font-mono text-[#b3dec6]">x</code>
              </label>
              <input
                type="text"
                value={funcExpr}
                onChange={(e) => setFuncExpr(e.target.value)}
                className="w-full rounded-lg border border-[#3c5043] bg-[#101716] px-3.5 py-2 font-mono text-sm text-[#ecf1ec]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">
                  Lower bound
                </label>
                <input
                  type="number"
                  step="any"
                  value={lowerBound}
                  onChange={(e) => setLowerBound(e.target.value)}
                  className="w-full rounded-lg border border-[#3c5043] bg-[#101716] px-3.5 py-2 font-mono text-sm text-[#ecf1ec]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">
                  Upper bound
                </label>
                <input
                  type="number"
                  step="any"
                  value={upperBound}
                  onChange={(e) => setUpperBound(e.target.value)}
                  className="w-full rounded-lg border border-[#3c5043] bg-[#101716] px-3.5 py-2 font-mono text-sm text-[#ecf1ec]"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {mode === 'root' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setFuncExpr('cos(x) - x');
                      setLowerBound('0');
                      setUpperBound('1');
                    }}
                    className="rounded-md border border-[#37463c] bg-[#101716] px-2.5 py-1.5 font-mono text-xs text-[#c0cec3] hover:text-[#b3dec6]"
                  >
                    cos(x) - x on [0, 1]
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFuncExpr('x^3 - x - 2');
                      setLowerBound('1');
                      setUpperBound('2');
                    }}
                    className="rounded-md border border-[#37463c] bg-[#101716] px-2.5 py-1.5 font-mono text-xs text-[#c0cec3] hover:text-[#b3dec6]"
                  >
                    x^3 - x - 2 on [1, 2]
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setFuncExpr('sin(x)');
                      setLowerBound('-10');
                      setUpperBound('10');
                    }}
                    className="rounded-md border border-[#37463c] bg-[#101716] px-2.5 py-1.5 font-mono text-xs text-[#c0cec3] hover:text-[#b3dec6]"
                  >
                    sin(x) on [-10, 10]
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFuncExpr('sin(x) + 0.35 * cos(3*x)');
                      setLowerBound('-10');
                      setUpperBound('10');
                    }}
                    className="rounded-md border border-[#37463c] bg-[#101716] px-2.5 py-1.5 font-mono text-xs text-[#c0cec3] hover:text-[#b3dec6]"
                  >
                    sin(x) + 0.35*cos(3*x)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFuncExpr('1 / x');
                      setLowerBound('-5');
                      setUpperBound('5');
                    }}
                    className="rounded-md border border-[#37463c] bg-[#101716] px-2.5 py-1.5 font-mono text-xs text-[#c0cec3] hover:text-[#b3dec6]"
                  >
                    1/x (discontinuity test)
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-t border-[#2a3733] pt-5">
          <div>
            <label htmlFor="precision" className="block text-xs text-[#a2b0a8] mb-1.5">
              Decimal precision (15–100 significant digits)
            </label>
            <div className="flex items-center gap-2.5">
              <input
                id="precision"
                type="number"
                min={15}
                max={100}
                step={1}
                value={precision}
                onChange={(e) => setPrecision(Number(e.target.value))}
                className="w-24 rounded-lg border border-[#405547] bg-[#101716] px-3 py-2 font-mono text-xs text-[#ecf1ec] tabular-nums"
              />
              <span className="text-xs text-[#7e9186]">significant digits</span>
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#b3dec6] px-5 py-2.5 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors whitespace-nowrap"
          >
            <Calculator className="w-4 h-4" />
            Calculate precisely
          </button>
        </div>
      </form>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#65453c] bg-[#2b211e] px-4 py-3 text-xs text-[#f2b6aa]"
        >
          {error}
        </div>
      )}

      {result && (
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-[#ecf1ec]">
              Verified Result · <span className="font-mono text-xs text-[#b3dec6]">{lastLabel}</span>
            </h3>
            <span className="font-mono text-xs text-[#7e9186] tabular-nums">
              {result.precision} digits · {result.elapsed_ms} ms
            </span>
          </div>

          <div className="rounded-xl border border-[#2a3733] bg-[#141e18] p-4">
            <div className="text-[11px] font-medium text-[#b3dec6] mb-1.5">
              Exact · Symbolic Representation
            </div>
            <pre className="whitespace-pre-wrap break-all font-mono text-sm text-[#ecf1ec] tabular-nums">
              {result.exact}
            </pre>
          </div>

          <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-4">
            <div className="text-[11px] font-medium text-[#a2b0a8] mb-1.5">
              Decimal · Numerical Evaluation ({result.precision} digits)
            </div>
            <pre className="whitespace-pre-wrap break-all font-mono text-sm text-[#ecf1ec] tabular-nums">
              {result.numeric}
            </pre>
          </div>

          {result.warning && (
            <p className="rounded-lg border border-[#494231] bg-[#242219] px-3.5 py-2.5 text-xs text-[#e6c48d]">
              {result.warning}
            </p>
          )}

          {result.plot && <PlotViewer plot={result.plot} />}
        </section>
      )}
    </div>
  );
};
