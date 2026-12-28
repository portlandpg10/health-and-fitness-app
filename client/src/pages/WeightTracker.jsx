import { useState, useEffect, useMemo } from 'react';
import {
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  ReferenceLine,
  ComposedChart,
  Scatter,
} from 'recharts';
const API = '/api';
const TREND_PRESETS = [30, 90, 180];
const NET_BURN_TARGET = 10;

function formatLocalDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function todayLocal() {
  return formatLocalDate(new Date());
}

function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return formatLocalDate(dt);
}

function lastNDaysRange(days) {
  const end = todayLocal();
  return { start: addDays(end, -(days - 1)), end };
}

function parseLocalDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatTickDate(iso) {
  if (!iso) return '';
  return parseLocalDate(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function daysInclusive(start, end) {
  const ms = parseLocalDate(end) - parseLocalDate(start);
  return Math.round(ms / 86400000) + 1;
}

function eachDate(start, end) {
  const dates = [];
  if (!start || !end || start > end) return dates;
  for (let d = start; d <= end; d = addDays(d, 1)) dates.push(d);
  return dates;
}

function trendTicks(start, end) {
  const n = daysInclusive(start, end);
  const step = n <= 40 ? 7 : n <= 100 ? 14 : 30;
  const ticks = [];
  for (let d = start; d <= end; d = addDays(d, step)) ticks.push(d);
  if (ticks.length && ticks[ticks.length - 1] !== end) ticks.push(end);
  return ticks;
}

function numericOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isNaN(n) ? null : n;
}

function buildTrendSeries(entries, start, end) {
  const byDate = new Map(entries.map((e) => [e.date, e]));
  const weightByDate = new Map();
  for (const e of entries) {
    const w = numericOrNull(e.weight);
    if (w != null) weightByDate.set(e.date, w);
  }

  return eachDate(start, end).map((date) => {
    const e = byDate.get(date);
    const weight = e ? numericOrNull(e.weight) : null;
    const net_burn = e ? (e.steps / 1000) - (e.bad_calories / 100) : null;

    let maSum = 0;
    let maCount = 0;
    for (let i = -6; i <= 0; i += 1) {
      const w = weightByDate.get(addDays(date, i));
      if (w != null) {
        maSum += w;
        maCount += 1;
      }
    }

    return {
      date,
      net_burn,
      weight,
      weight_ma7: maCount ? maSum / maCount : null,
      logged: Boolean(e),
    };
  });
}

function trendSummary(series) {
  const netVals = series.map((d) => d.net_burn).filter((v) => v != null);
  const weights = series.filter((d) => d.weight != null);
  const avgNet = netVals.length
    ? netVals.reduce((a, b) => a + b, 0) / netVals.length
    : null;
  const firstW = weights[0]?.weight ?? null;
  const lastW = weights[weights.length - 1]?.weight ?? null;
  return {
    avgNet,
    firstW,
    lastW,
    delta: firstW != null && lastW != null ? lastW - firstW : null,
    logged: series.filter((d) => d.logged).length,
  };
}

function formatDelta(delta) {
  if (delta == null) return null;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(1)}`;
}

function formatTrendSummary(summary) {
  const parts = [];
  if (summary.avgNet != null) parts.push(`Avg net burn ${summary.avgNet.toFixed(1)}`);
  if (summary.firstW != null && summary.lastW != null) {
    parts.push(
      `Weight ${summary.firstW.toFixed(1)} → ${summary.lastW.toFixed(1)} (${formatDelta(summary.delta)})`
    );
  } else {
    parts.push('No weigh-ins');
  }
  const dayLabel = summary.logged === 1 ? 'day' : 'days';
  parts.push(`${summary.logged} ${dayLabel} logged`);
  return parts.join(' · ');
}

function paddedDomain(values, pad = 2) {
  const nums = values.filter((v) => v != null && !Number.isNaN(v));
  if (!nums.length) return [0, 1];
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  if (min === max) return [min - pad, max + pad];
  return [Math.floor(min - pad), Math.ceil(max + pad)];
}

function fmtNum(value, digits = 1) {
  if (value == null || Number.isNaN(value)) return '—';
  return Number(value).toFixed(digits);
}

function formatDrinks(value) {
  const n = numericOrNull(value);
  if (n == null) return '—';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function snapDrinks(value) {
  const n = numericOrNull(value);
  if (n == null) return 0;
  return Math.min(20, Math.max(0, Math.round(n * 2) / 2));
}

const KPI_WINDOW_DAYS = 7;
const DRINKS_ALLOWANCE = 10;

const KPI_METRICS = [
  {
    id: 'weight',
    label: 'Weight',
    pick: (entry) => numericOrNull(entry.weight),
    format: (value) => value.toFixed(1),
    higherIsBetter: false,
  },
  {
    id: 'drinks',
    label: 'Drinks',
    pick: (entry) => numericOrNull(entry.drinks),
    format: (value) => (Number.isInteger(value) ? String(value) : value.toFixed(1)),
    aggregate: 'sum',
    higherIsBetter: false,
  },
  {
    id: 'waist',
    label: 'Waist',
    pick: (entry) => numericOrNull(entry.measurements),
    format: (value) => value.toFixed(1),
    higherIsBetter: false,
  },
];

function averageOf(values) {
  const nums = values.filter((value) => value != null && !Number.isNaN(value));
  if (!nums.length) return null;
  return nums.reduce((sum, value) => sum + value, 0) / nums.length;
}

function sumOf(values) {
  const nums = values.filter((value) => value != null && !Number.isNaN(value));
  if (!nums.length) return null;
  return nums.reduce((sum, value) => sum + value, 0);
}

function aggregateMetric(metric, entries) {
  const values = entries.map(metric.pick);
  return metric.aggregate === 'sum' ? sumOf(values) : averageOf(values);
}

function entriesBetween(entries, start, end) {
  return entries.filter((entry) => entry.date >= start && entry.date <= end);
}

function buildWeekKpi(entries) {
  if (!entries.length) return null;
  const latest = entries.reduce((max, entry) => (entry.date > max ? entry.date : max), entries[0].date);
  const currentEnd = latest;
  const currentStart = addDays(latest, -(KPI_WINDOW_DAYS - 1));
  const priorEnd = addDays(currentStart, -1);
  const priorStart = addDays(priorEnd, -(KPI_WINDOW_DAYS - 1));
  const currentEntries = entriesBetween(entries, currentStart, currentEnd);
  const priorEntries = entriesBetween(entries, priorStart, priorEnd);

  return {
    currentStart,
    currentEnd,
    priorStart,
    priorEnd,
    metrics: KPI_METRICS.map((metric) => {
      const current = aggregateMetric(metric, currentEntries);
      const prior = aggregateMetric(metric, priorEntries);
      const delta = current != null && prior != null ? current - prior : null;
      return { ...metric, current, prior, delta };
    }),
  };
}

function formatAllowance(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function kpiTrend(metric) {
  if (metric.id === 'drinks') {
    if (metric.current == null) return { text: 'No entries', tone: 'neutral' };
    const remaining = DRINKS_ALLOWANCE - metric.current;
    return {
      text: `${formatAllowance(remaining)} remaining`,
      tone: remaining < 0 ? 'bad' : 'neutral',
    };
  }
  if (metric.current == null) return { text: 'No entries', tone: 'neutral' };
  if (metric.prior == null || metric.delta == null) return { text: 'No prior week', tone: 'neutral' };
  if (Math.abs(metric.delta) < 0.05) return { text: 'Flat vs prior week', tone: 'neutral' };
  const improved = metric.higherIsBetter ? metric.delta > 0 : metric.delta < 0;
  const arrow = metric.delta > 0 ? '↑' : '↓';
  return {
    text: `${arrow} ${metric.format(Math.abs(metric.delta))} vs ${metric.format(metric.prior)}`,
    tone: improved ? 'good' : 'bad',
  };
}

const KPI_TONE_CLASS = {
  neutral: 'text-slate-500',
  good: 'text-emerald-600',
  bad: 'text-rose-600',
};

function WeekKpi({ kpi }) {
  if (!kpi) return null;
  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-3">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h2 className="font-semibold text-slate-700">Last 7 days</h2>
        <p className="text-sm text-slate-500">
          {formatTickDate(kpi.currentStart)} – {formatTickDate(kpi.currentEnd)}
          <span className="text-slate-400"> · vs {formatTickDate(kpi.priorStart)} – {formatTickDate(kpi.priorEnd)}</span>
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {kpi.metrics.map((metric) => {
          const trend = kpiTrend(metric);
          return (
            <div key={metric.id} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-3">
              <p className="text-xs font-medium text-slate-500">{metric.label}</p>
              <p className="mt-1 text-2xl font-semibold text-slate-800 tabular-nums">
                {metric.current == null ? '—' : metric.format(metric.current)}
              </p>
              <p className={`mt-1 text-xs font-medium ${KPI_TONE_CLASS[trend.tone]}`}>{trend.text}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function TrendTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm px-3 py-2 text-sm">
      <p className="font-medium text-slate-800 mb-1">{formatTickDate(label)}</p>
      <p className="text-blue-600">Net burn: {fmtNum(row.net_burn)}</p>
      <p className="text-emerald-600">
        Weight: {row.weight != null ? `${fmtNum(row.weight)} lbs` : '—'}
      </p>
      {row.weight_ma7 != null && (
        <p className="text-slate-500">7-day avg: {fmtNum(row.weight_ma7)} lbs</p>
      )}
    </div>
  );
}

const TREND_CHART_MARGIN = { top: 8, right: 16, left: 4, bottom: 0 };
const TREND_Y_WIDTH = 40;

function csvCell(value) {
  if (value == null || value === '') return '';
  const s = String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadBodyTrackerCsv(rows) {
  const header = [
    'id',
    'date',
    'steps',
    'bad_calories',
    'drinks',
    'weight',
    'measurements',
    'created_at',
    'steps_1k',
    'bad_calories_100',
    'net_burn',
  ];
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const lines = [
    header.join(','),
    ...sorted.map((e) =>
      [
        csvCell(e.id),
        csvCell(e.date),
        csvCell(e.steps ?? 0),
        csvCell(e.bad_calories ?? 0),
        csvCell(e.drinks ?? ''),
        csvCell(e.weight ?? ''),
        csvCell(e.measurements ?? ''),
        csvCell(e.created_at ?? ''),
        csvCell((e.steps ?? 0) / 1000),
        csvCell((e.bad_calories ?? 0) / 100),
        csvCell((e.steps ?? 0) / 1000 - (e.bad_calories ?? 0) / 100),
      ].join(',')
    ),
  ];
  const csv = lines.join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `body-tracker-export-${new Date().toISOString().slice(0, 10)}.csv`;
  a.rel = 'noopener';
  a.click();
  URL.revokeObjectURL(url);
}

export default function WeightTracker() {
  const [entries, setEntries] = useState([]);
  const [model, setModel] = useState(null);
  const [loading, setLoading] = useState(true);

  const [form, setForm] = useState({
    date: todayLocal(),
    steps: 10,
    bad_calories: 0,
    drinks: 0,
    weight: '',
    waist: '',
  });
  const [chartRange, setChartRange] = useState(() => lastNDaysRange(90));

  const formDefaultsForDate = (date) => ({
    date,
    steps: 10,
    bad_calories: 0,
    drinks: 0,
    weight: '',
    waist: '',
  });

  const formFromEntry = (date, entry) => {
    if (!entry) return formDefaultsForDate(date);
    const stepsK = Math.round((entry.steps ?? 0) / 1000);
    const badUnits = Math.round((entry.bad_calories ?? 0) / 100);
    return {
      date,
      steps: Math.min(50, Math.max(0, stepsK)),
      bad_calories: Math.min(20, Math.max(0, badUnits)),
      drinks: snapDrinks(entry.drinks),
      weight: entry.weight != null && entry.weight !== '' ? String(entry.weight) : '',
      waist: entry.measurements != null ? String(entry.measurements) : '',
    };
  };

  useEffect(() => {
    fetch(`${API}/weight`).then(r => r.json()).then(setEntries).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const entry = entries.find((x) => x.date === form.date);
    setForm(formFromEntry(form.date, entry));
  }, [form.date, entries]);

  useEffect(() => {
    fetch(`${API}/weight/model`).then(r => r.json()).then(data => {
      if (!data.error) setModel(data);
    });
  }, [entries]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const waist = parseFloat(form.waist);
    const measurements = Number.isFinite(waist) ? waist : null;

    await fetch(`${API}/weight`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: form.date,
        steps: form.steps * 1000,
        bad_calories: form.bad_calories * 100,
        drinks: snapDrinks(form.drinks),
        weight: form.weight ? parseFloat(form.weight) : null,
        measurements,
      }),
    });
    const updated = await fetch(`${API}/weight`).then(r => r.json());
    setEntries(updated);
  };

  const stepsOptions = Array.from({ length: 51 }, (_, i) => i);
  const caloriesOptions = Array.from({ length: 21 }, (_, i) => i); // 0–20 → 0–2000 cal
  const drinksOptions = Array.from({ length: 41 }, (_, i) => i / 2); // 0–20 in 0.5 increments

  const applyTrendPreset = (days) => setChartRange(lastNDaysRange(days));

  const setChartStart = (value) => {
    if (!value) return;
    setChartRange((r) => ({
      start: value,
      end: r.end < value ? value : r.end,
    }));
  };

  const setChartEnd = (value) => {
    if (!value) return;
    setChartRange((r) => ({
      start: r.start > value ? value : r.start,
      end: value,
    }));
  };

  const activeTrendPreset = TREND_PRESETS.find((days) => {
    const range = lastNDaysRange(days);
    return range.start === chartRange.start && range.end === chartRange.end;
  }) ?? null;

  const trendSeries = useMemo(
    () => buildTrendSeries(entries, chartRange.start, chartRange.end),
    [entries, chartRange.start, chartRange.end]
  );
  const trendStats = useMemo(() => trendSummary(trendSeries), [trendSeries]);
  const trendTickMarks = useMemo(
    () => trendTicks(chartRange.start, chartRange.end),
    [chartRange.start, chartRange.end]
  );
  const weightDomain = useMemo(
    () => paddedDomain(trendSeries.flatMap((d) => [d.weight, d.weight_ma7])),
    [trendSeries]
  );
  const netBurnDomain = useMemo(() => {
    const vals = trendSeries.map((d) => d.net_burn).filter((v) => v != null);
    if (!vals.length) return [0, NET_BURN_TARGET + 1];
    const min = Math.min(0, ...vals);
    const max = Math.max(NET_BURN_TARGET, ...vals);
    return [min, Math.ceil(max + 1)];
  }, [trendSeries]);
  const hasTrendData = trendStats.logged > 0;

  const RECENT_MOBILE_COUNT = 7;
  const recentMobileEntries = entries.slice(0, RECENT_MOBILE_COUNT);
  const weekKpi = useMemo(() => buildWeekKpi(entries), [entries]);

  const avgOf = (rows, pick) => {
    const vals = rows.map(pick).filter((v) => v != null && !Number.isNaN(v));
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };

  const recentMobileAvg = recentMobileEntries.length > 0
    ? {
        steps: avgOf(recentMobileEntries, (e) => e.steps / 1000),
        badCal: avgOf(recentMobileEntries, (e) => e.bad_calories / 100),
        drinks: avgOf(recentMobileEntries, (e) => numericOrNull(e.drinks)),
        weight: avgOf(recentMobileEntries, (e) => (
          e.weight != null && e.weight !== '' ? Number(e.weight) : null
        )),
        measurements: avgOf(recentMobileEntries, (e) => (
          e.measurements != null && e.measurements !== '' ? Number(e.measurements) : null
        )),
      }
    : null;

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-slate-800">Weight Tracker</h1>

      {/* Mobile-friendly daily entry form */}
      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow p-6 space-y-4">
        <h2 className="font-semibold text-slate-700">Daily Entry</h2>
        <div>
          <label className="block text-sm text-slate-600 mb-1">Date</label>
          <input
            type="date"
            value={form.date}
            onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
            className="w-full px-4 py-3 border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-sm text-slate-600 mb-1">Steps (1k)</label>
          <select
            value={form.steps}
            onChange={e => setForm(f => ({ ...f, steps: +e.target.value }))}
            className="w-full px-4 py-3 border border-slate-300 rounded-lg text-lg"
          >
            {stepsOptions.map(n => (
              <option key={n} value={n}>{n}k</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-slate-600 mb-1">Bad Calories (100)</label>
          <select
            value={form.bad_calories}
            onChange={e => setForm(f => ({ ...f, bad_calories: +e.target.value }))}
            className="w-full px-4 py-3 border border-slate-300 rounded-lg text-lg"
          >
            {caloriesOptions.map(n => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-slate-600 mb-1">Drinks</label>
          <select
            value={form.drinks}
            onChange={e => setForm(f => ({ ...f, drinks: +e.target.value }))}
            className="w-full px-4 py-3 border border-slate-300 rounded-lg text-lg"
          >
            {drinksOptions.map(n => (
              <option key={n} value={n}>{formatDrinks(n)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-slate-600 mb-1">Weight (lbs)</label>
          <input
            type="number"
            step="0.1"
            value={form.weight}
            onChange={e => setForm(f => ({ ...f, weight: e.target.value }))}
            placeholder="Optional"
            className="w-full px-4 py-3 border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-sm text-slate-600 mb-1">Waist (in)</label>
          <input
            type="number"
            step="0.1"
            value={form.waist}
            onChange={e => setForm(f => ({ ...f, waist: e.target.value }))}
            placeholder="Optional"
            className="w-full px-4 py-3 border border-slate-300 rounded-lg"
          />
        </div>
        <button type="submit" className="w-full py-3 bg-slate-800 text-white rounded-lg font-medium hover:bg-slate-700">
          Save
        </button>
      </form>

      <WeekKpi kpi={weekKpi} />

      {/* Mobile: last 7 entries with averages for confirmation */}
      {entries.length > 0 && (
        <div className="md:hidden bg-white rounded-xl shadow overflow-hidden">
          <div className="flex flex-row items-center justify-between gap-3 p-4 border-b border-slate-100">
            <h2 className="font-semibold text-slate-700">Recent entries</h2>
            <button
              type="button"
              disabled={loading || entries.length === 0}
              onClick={() => downloadBodyTrackerCsv(entries)}
              className="shrink-0 px-3 py-2 border border-slate-300 rounded-lg text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:pointer-events-none"
            >
              Export CSV
            </button>
          </div>
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="text-left px-4 py-2 text-slate-500 font-medium">Date</th>
                <th className="text-right px-4 py-2 text-slate-500 font-medium">Steps</th>
                <th className="text-right px-4 py-2 text-slate-500 font-medium">Bad Cal</th>
                <th className="text-right px-4 py-2 text-slate-500 font-medium">Drinks</th>
                <th className="text-right px-4 py-2 text-slate-500 font-medium">Weight</th>
                <th className="text-right px-4 py-2 text-slate-500 font-medium">Meas.</th>
              </tr>
            </thead>
            <tbody>
              {recentMobileAvg && (
                <tr className="bg-slate-50 font-medium">
                  <td className="px-4 py-3">Average</td>
                  <td className="px-4 py-3 text-right">
                    {recentMobileAvg.steps != null ? `${recentMobileAvg.steps.toFixed(1)}k` : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {recentMobileAvg.badCal != null ? recentMobileAvg.badCal.toFixed(1) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {recentMobileAvg.drinks != null ? recentMobileAvg.drinks.toFixed(1) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {recentMobileAvg.weight != null ? recentMobileAvg.weight.toFixed(1) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {recentMobileAvg.measurements != null ? recentMobileAvg.measurements.toFixed(1) : '—'}
                  </td>
                </tr>
              )}
              {recentMobileEntries.map((e) => (
                <tr key={e.id} className="border-t border-slate-100">
                  <td className="px-4 py-3">{e.date}</td>
                  <td className="px-4 py-3 text-right">{(e.steps / 1000).toFixed(0)}k</td>
                  <td className="px-4 py-3 text-right">{e.bad_calories / 100}</td>
                  <td className="px-4 py-3 text-right">{formatDrinks(e.drinks)}</td>
                  <td className="px-4 py-3 text-right">{e.weight ?? '—'}</td>
                  <td className="px-4 py-3 text-right">{e.measurements ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Desktop: Table and Graphs */}
      <div className="hidden md:block space-y-6">
          <div className="bg-white rounded-xl shadow overflow-hidden">
            <div className="flex flex-row items-center justify-between gap-3 p-4 border-b border-slate-100">
              <h2 className="font-semibold text-slate-700">History</h2>
              <button
                type="button"
                disabled={loading || entries.length === 0}
                onClick={() => downloadBodyTrackerCsv(entries)}
                className="shrink-0 px-4 py-2 border border-slate-300 rounded-lg text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:pointer-events-none"
              >
                Export CSV
              </button>
            </div>
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-100 sticky top-0">
                  <tr>
                    <th className="text-left p-3">Date</th>
                    <th className="text-right p-3">Steps</th>
                    <th className="text-right p-3">Bad Cal</th>
                    <th className="text-right p-3">Drinks</th>
                    <th className="text-right p-3">Weight</th>
                    <th className="text-right p-3">Measurements</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map(e => (
                    <tr key={e.id} className="border-t border-slate-100">
                      <td className="p-3">{e.date}</td>
                      <td className="p-3 text-right">{(e.steps / 1000).toFixed(0)}k</td>
                      <td className="p-3 text-right">{e.bad_calories}</td>
                      <td className="p-3 text-right">{formatDrinks(e.drinks)}</td>
                      <td className="p-3 text-right">{e.weight ?? '—'}</td>
                      <td className="p-3 text-right">{e.measurements ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {entries.length > 0 && (
            <div className="bg-white rounded-xl shadow p-4">
              <div className="flex flex-col gap-3 mb-4 lg:flex-row lg:items-end lg:justify-between">
                <h2 className="font-semibold text-slate-700">Trends</h2>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:flex-wrap">
                  <div className="flex gap-2">
                    {TREND_PRESETS.map((days) => {
                      const active = activeTrendPreset === days;
                      return (
                        <button
                          key={days}
                          type="button"
                          aria-pressed={active}
                          onClick={() => applyTrendPreset(days)}
                          className={`px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap ${
                            active
                              ? 'bg-slate-800 text-white'
                              : 'border border-slate-300 text-slate-700 bg-white hover:bg-slate-50'
                          }`}
                        >
                          Last {days}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-2">
                    <div>
                      <label htmlFor="trend-start" className="block text-xs text-slate-500 mb-1">Start</label>
                      <input
                        id="trend-start"
                        type="date"
                        value={chartRange.start}
                        max={chartRange.end}
                        onChange={(e) => setChartStart(e.target.value)}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="trend-end" className="block text-xs text-slate-500 mb-1">End</label>
                      <input
                        id="trend-end"
                        type="date"
                        value={chartRange.end}
                        min={chartRange.start}
                        max={todayLocal()}
                        onChange={(e) => setChartEnd(e.target.value)}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                  </div>
                </div>
              </div>
              {hasTrendData ? (
                <div className="space-y-4">
                  <p className="text-sm text-slate-500">{formatTrendSummary(trendStats)}</p>
                  <div>
                    <p className="text-sm font-medium text-slate-600 mb-1">Net burn</p>
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={trendSeries} syncId="body-trends" margin={TREND_CHART_MARGIN}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis
                            dataKey="date"
                            ticks={trendTickMarks}
                            interval={0}
                            tick={false}
                            axisLine={false}
                            tickLine={false}
                            height={8}
                          />
                          <YAxis
                            width={TREND_Y_WIDTH}
                            domain={netBurnDomain}
                            tick={{ fontSize: 11, fill: '#64748b' }}
                            allowDecimals={false}
                          />
                          <Tooltip content={<TrendTooltip />} />
                          <ReferenceLine
                            y={NET_BURN_TARGET}
                            stroke="#64748b"
                            strokeWidth={2}
                            strokeDasharray="4 4"
                            label={{
                              value: 'Target',
                              position: 'insideTopRight',
                              fill: '#64748b',
                              fontSize: 11,
                            }}
                          />
                          <Scatter
                            dataKey="net_burn"
                            name="Net burn"
                            fill="#3b82f6"
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-slate-600 mb-1">Weight (lbs)</p>
                    {trendStats.firstW != null ? (
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart
                          data={trendSeries}
                          syncId="body-trends"
                          margin={{ ...TREND_CHART_MARGIN, bottom: 8 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis
                            dataKey="date"
                            ticks={trendTickMarks}
                            interval={0}
                            tickFormatter={formatTickDate}
                            tick={{ fontSize: 11, fill: '#64748b' }}
                          />
                          <YAxis
                            width={TREND_Y_WIDTH}
                            domain={weightDomain}
                            tick={{ fontSize: 11, fill: '#64748b' }}
                            tickFormatter={(v) => Number(v).toFixed(0)}
                          />
                          <Tooltip content={<TrendTooltip />} />
                          <Legend />
                          <Line
                            type="linear"
                            dataKey="weight_ma7"
                            name="7-day avg"
                            stroke="#059669"
                            strokeWidth={2}
                            dot={false}
                            connectNulls={false}
                          />
                          <Scatter
                            dataKey="weight"
                            name="Weight"
                            fill="#10b981"
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                    ) : (
                      <p className="text-sm text-slate-400 py-8 text-center">No weigh-ins in this date range.</p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-500 py-10 text-center">No entries in this date range.</p>
              )}
            </div>
          )}

          {model && !model.error && (
            <div className="bg-white rounded-xl shadow p-6">
              <h2 className="font-semibold text-slate-700 mb-2">Model: Steps & Bad Calories → Weight</h2>
              <p className="text-slate-600 text-sm mb-2">R² = {model.r2?.toFixed(3)} ({model.dataPoints} data points)</p>
              <p className="text-slate-700">{model.interpretation?.stepsEffect}</p>
              <p className="text-slate-700">{model.interpretation?.badCaloriesEffect}</p>
            </div>
          )}
      </div>
    </div>
  );
}
