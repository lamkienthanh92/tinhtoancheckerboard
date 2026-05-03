import { useState } from 'react';
import DiagramView from './DiagramView.jsx';

const DEFAULT_ABS = [
  {
    id: 1,
    name: 'Meropenem',
    powderMg: 25.6,
    dissolveVolMl: 5,
    purityPct: 100,
    micMin: 0.125,
    micMax: 128,
    fixed: false,
    fixedConc: '',
    axis: 'column',
  },
  {
    id: 2,
    name: 'Colistin',
    powderMg: 1.28,
    dissolveVolMl: 20,
    purityPct: 100,
    micMin: 0.0312,
    micMax: 2,
    fixed: false,
    fixedConc: '',
    axis: 'row',
  },
  {
    id: 3,
    name: 'Ampicillin/Sulbactam',
    powderMg: 25.6,
    dissolveVolMl: 5,
    purityPct: 100,
    micMin: '',
    micMax: '',
    fixed: true,
    fixedConc: 8,
    axis: 'fixed',
  },
];
let nextId = 4;

export function fmt(n, dec = 2) {
  if (n === undefined || n === null || isNaN(n)) return '—';
  return parseFloat(n.toFixed(dec)).toLocaleString('vi-VN');
}

const STOCK_NAMES = [
  'Primary',
  'Secondary',
  'Tertiary',
  'Quaternary',
  'Quinary',
  'Senary',
];

function buildDilutionSeries(max, min) {
  if (!max || !min || max <= 0 || min <= 0) return [];
  const series = [];
  let v = max;
  while (v >= min - 1e-9) {
    series.push(parseFloat(v.toPrecision(4)));
    v /= 2;
  }
  return series;
}

function calcPrimaryStock(ab) {
  const { powderMg, dissolveVolMl, purityPct } = ab;
  if (!powderMg || !dissolveVolMl) return null;
  return (
    (parseFloat(powderMg) * 1000 * (parseFloat(purityPct) / 100)) /
    parseFloat(dissolveVolMl)
  );
}

/**
 * Chọn nồng độ stock "đẹp" tiếp theo (pha từ prevStock) sao cho:
 *  - falcon có concInFalcon = targetConc lấy được ≥ minVolUl
 *  - vol lấy từ prevStock để pha stock mới cũng ≥ minVolUl (pipette được)
 *  - nồng độ là bội số "đẹp" của targetConc
 *
 * maxAllowed = targetConc × falconVolMl × 1000 / minVolUl
 * (stock phải ≤ maxAllowed để falcon đó lấy ≥ minVolUl)
 */
function chooseNextStock(targetConc, primaryStock, falconVolMl, minVolUl) {
  // Vol lấy từ stock mới vào falcon phải >= minVolUl
  // → stock mới phải <= targetConc * falconVolMl * 1000 / minVolUl
  const maxAllowed = (targetConc * falconVolMl * 1000) / minVolUl;

  // Stock phụ phải pha loãng ít nhất 2x so với Primary
  const maxFromDilution = primaryStock / 2;

  const ceiling = Math.min(maxAllowed, maxFromDilution);
  if (ceiling <= targetConc) {
    // Không thể đáp ứng, fallback: lấy maxAllowed
    return parseFloat(maxAllowed.toPrecision(3));
  }

  // Chọn bội số đẹp của targetConc: ×2, ×4, ×8, ×16... và ×10, ×100...
  const candidates = new Set();
  for (let m = 2; m <= 131072; m *= 2) candidates.add(targetConc * m);
  for (const m of [10, 20, 50, 100, 200, 500, 1000])
    candidates.add(targetConc * m);

  const sorted = [...candidates]
    .filter((c) => c <= ceiling + 1e-9 && c > targetConc)
    .sort((a, b) => b - a);

  if (sorted.length > 0) return parseFloat(sorted[0].toPrecision(4));

  return parseFloat(ceiling.toPrecision(3));
}

/**
 * buildStockLadder:
 * Duyệt falcon từ nồng độ CAO → THẤP.
 * Mỗi khi vol lấy từ currentStock < minVolUl → tạo stock mới (pha từ currentStock).
 * Trả về:
 *   stocks[]: [{ name, conc, fromStock (index của stock trước), volNeeded_mL, fromPrev_uL, camhb_mL }]
 *   falcons[]: [{ ..., stockIdx }] — mỗi falcon biết lấy từ stock nào
 */
function buildStockLadder(
  series,
  primaryStock,
  falconVolMl,
  minVolUl,
  plateVol,
  volAbPerWell,
  bufferPct,
  minStockCamhbMl = 1
) {
  if (!series.length || !primaryStock) return null;
  const buffer = 1 + bufferPct / 100;

  const falconConcs = series.map((s) => (s * plateVol) / volAbPerWell);

  const secondaryConc = primaryStock / 10;

  const stocks = [
    {
      name: 'Primary',
      conc: primaryStock,
      fromStockIdx: null,
      volNeeded_mL: 0,
    },
    {
      name: 'Secondary',
      conc: secondaryConc,
      fromStockIdx: 0,
      volNeeded_mL: 0,
    },
  ];

  const falconStockIdx = [];

  for (let i = 0; i < falconConcs.length; i++) {
    const fc = falconConcs[i];

    // Thử Primary trước
    const volFromPrimary_uL = (fc * falconVolMl * 1000) / primaryStock;
    if (volFromPrimary_uL >= minVolUl - 1e-6) {
      falconStockIdx.push(0);
      stocks[0].volNeeded_mL += (fc * falconVolMl) / primaryStock;
    } else {
      // Dùng Secondary (Primary / 10)
      falconStockIdx.push(1);
      stocks[1].volNeeded_mL += (fc * falconVolMl) / secondaryConc;
    }
  }

  // Apply buffer
  stocks.forEach((s) => {
    s.volNeeded_mL *= buffer;
  });

  // Tính Secondary: fromPrev_uL & camhb_mL, enforce min CAMHB
  const s1 = stocks[1];
  const abFrac = s1.conc / primaryStock; // = 0.1
  const minVol = minStockCamhbMl / (1 - abFrac); // = 1 / 0.9 ≈ 1.11 mL
  if (s1.volNeeded_mL < minVol) s1.volNeeded_mL = minVol;
  s1.fromPrev_uL = (s1.conc * s1.volNeeded_mL * 1000) / primaryStock;
  s1.camhb_mL = s1.volNeeded_mL - s1.fromPrev_uL / 1000;

  // Nếu Secondary không dùng falcon nào → ẩn khỏi danh sách hiển thị
  const usedStocks = stocks.filter(
    (_, si) => si === 0 || falconStockIdx.includes(si)
  );

  // Build falcon details
  const falcons = falconConcs.map((fc, i) => {
    const si = falconStockIdx[i];
    const stockConc = stocks[si].conc;
    const volFromStock_mL = (fc * falconVolMl) / stockConc;
    const volFromStock_uL = volFromStock_mL * 1000;
    return {
      falconIdx: i + 1,
      finalConc: series[i],
      concInFalcon: fc,
      stockIdx: si,
      stockName: stocks[si].name,
      stockConc,
      volFromStock_uL,
      volFromStock_mL,
      camhb_mL: falconVolMl - volFromStock_mL,
      totalMl: falconVolMl,
    };
  });

  // Tổng vol cần từ Primary
  const totalFromPrimary_mL = stocks[0].volNeeded_mL + s1.fromPrev_uL / 1000;

  // Trả về stocks đã lọc (chỉ Primary + Secondary nếu được dùng)
  return {
    stocks: falconStockIdx.includes(1) ? stocks : [stocks[0]],
    falcons,
    falconConcs,
    totalFromPrimary_mL,
  };
}

export default function App() {
  const [abs, setAbs] = useState(DEFAULT_ABS);
  const [plateVol, setPlateVol] = useState(200);
  const [abFracPct, setAbFracPct] = useState(50);
  const [numPlates, setNumPlates] = useState(10);
  const [bufferPct, setBufferPct] = useState(20);
  const [falconVolMl, setFalconVolMl] = useState(50);
  const [minVolUl, setMinVolUl] = useState(50);
  const [bacTargetCfu, setBacTargetCfu] = useState(500000);
  const [bacStockCfu, setBacStockCfu] = useState(150000000);
  const [bacVolMl, setBacVolMl] = useState(25);
  const [results, setResults] = useState(null);
  const [activeTab, setActiveTab] = useState('summary');

  const abFrac = abFracPct / 100;
  const bacFrac = 1 - abFrac;
  const volAbPerWell = plateVol * abFrac;
  const volBacPerWell = plateVol * bacFrac;

  function addAb() {
    setAbs((p) => [
      ...p,
      {
        id: nextId++,
        name: '',
        powderMg: '',
        dissolveVolMl: 5,
        purityPct: 100,
        micMin: '',
        micMax: '',
        fixed: false,
        fixedConc: '',
        axis: 'column',
      },
    ]);
  }
  function updateAb(id, field, val) {
    setAbs((p) => p.map((a) => (a.id === id ? { ...a, [field]: val } : a)));
  }
  function removeAb(id) {
    setAbs((p) => p.filter((a) => a.id !== id));
  }

  function calculate() {
    const abResults = abs.map((ab) => {
      const primaryStock = calcPrimaryStock(ab);
      const name = ab.name || 'Antibiotic';

      if (ab.fixed) {
        const finalConc = parseFloat(ab.fixedConc) || 0;
        const concInBacSusp = finalConc / bacFrac;
        const volNeededFromPrimaryMl = primaryStock
          ? (concInBacSusp * parseFloat(bacVolMl)) / primaryStock
          : null;
        const primaryAvailMl = parseFloat(ab.dissolveVolMl) || 0;
        const volWarning =
          volNeededFromPrimaryMl && volNeededFromPrimaryMl > primaryAvailMl
            ? {
                needed: volNeededFromPrimaryMl,
                available: primaryAvailMl,
                recommendedDissolveMl:
                  Math.ceil(volNeededFromPrimaryMl * 1.3 * 10) / 10,
              }
            : null;
        return {
          ...ab,
          name,
          primaryStock,
          finalConc,
          concInBacSusp,
          volNeededFromPrimaryMl,
          volWarning,
          type: 'fixed',
        };
      }

      const series = buildDilutionSeries(
        parseFloat(ab.micMax),
        parseFloat(ab.micMin)
      );
      const volAbPerWellEach = (plateVol * abFrac) / 2;
      const ladder = buildStockLadder(
        series,
        primaryStock,
        falconVolMl,
        minVolUl,
        plateVol,
        volAbPerWellEach,
        bufferPct
      );

      // Volume overflow check
      let volWarning = null;
      const primaryAvailMl = parseFloat(ab.dissolveVolMl) || 0;
      if (ladder && ladder.totalFromPrimary_mL > primaryAvailMl) {
        const recommendedDissolveMl =
          Math.ceil(ladder.totalFromPrimary_mL * 1.3 * 2) / 2;
        volWarning = {
          needed: ladder.totalFromPrimary_mL,
          available: primaryAvailMl,
          recommendedDissolveMl,
        };
      }

      return {
        ...ab,
        name,
        primaryStock,
        series,
        ladder,
        volWarning,
        type: 'variable',
      };
    });

    const dilFactor = bacTargetCfu / bacFrac / bacStockCfu;
    const volMcFarlandMl = dilFactor * bacVolMl;
    const camhbForBacMl = bacVolMl - volMcFarlandMl;
    setResults({ abResults, dilFactor, volMcFarlandMl, camhbForBacMl });
    setActiveTab('summary');
  }

  const inp = {
    width: '100%',
    padding: '6px 10px',
    border: '1px solid #d1d5db',
    borderRadius: 6,
    fontSize: 13,
    background: '#fff',
  };
  const lbl = {
    display: 'block',
    fontSize: 12,
    color: '#6b7280',
    marginBottom: 3,
  };
  const card = {
    background: '#fff',
    border: '1px solid #e5e7eb',
    borderRadius: 10,
    padding: '16px 20px',
    marginBottom: 14,
  };
  const metric = {
    background: '#f9fafb',
    borderRadius: 8,
    padding: '10px 14px',
  };
  const step = {
    borderLeft: '3px solid #3b82f6',
    paddingLeft: 12,
    marginBottom: 14,
  };
  const TABS = ['summary', 'bacteria', 'stocks', 'plates', 'diagram'];
  const TAB_LBL = {
    summary: 'Tổng quan',
    bacteria: 'Vi khuẩn',
    stocks: 'Stock KS',
    plates: 'Nạp plate',
    diagram: 'Sơ đồ',
  };

  const allWarnings = results
    ? results.abResults.filter((r) => r.volWarning)
    : [];

  // Stock badge colors
  const STOCK_COLORS = [
    '#3b82f6',
    '#f59e0b',
    '#10b981',
    '#8b5cf6',
    '#ec4899',
    '#f97316',
  ];
  const STOCK_BG = [
    '#eff6ff',
    '#fffbeb',
    '#f0fdf4',
    '#f5f3ff',
    '#fdf2f8',
    '#fff7ed',
  ];

  function stockBadge(stockName, stockIdx) {
    const ci = stockIdx % STOCK_COLORS.length;
    return (
      <span
        style={{
          fontSize: 10,
          fontWeight: 600,
          background: STOCK_BG[ci],
          color: STOCK_COLORS[ci],
          border: `1px solid ${STOCK_COLORS[ci]}44`,
          borderRadius: 8,
          padding: '1px 7px',
        }}
      >
        {stockName}
      </span>
    );
  }

  return (
    <div
      style={{
        maxWidth: 980,
        margin: '0 auto',
        padding: '24px 20px',
        fontFamily: 'system-ui, sans-serif',
        color: '#111',
        fontSize: 14,
      }}
    >
      <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 4 }}>
        Antibiotic Dilution Calculator
      </h1>
      <p style={{ color: '#6b7280', marginBottom: 20, fontSize: 13 }}>
        Tính stock ladder (primary → secondary → tertiary...) · pha từng falcon
        độc lập · nạp plate
      </p>

      {/* 1. PLATE SETUP */}
      <div style={card}>
        <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 15 }}>
          1. Thông số plate & falcon
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 12,
          }}
        >
          {[
            {
              label: 'Thể tích/giếng (µL)',
              el: (
                <select
                  style={inp}
                  value={plateVol}
                  onChange={(e) => setPlateVol(+e.target.value)}
                >
                  <option value={100}>100 µL</option>
                  <option value={200}>200 µL</option>
                  <option value={50}>50 µL</option>
                </select>
              ),
            },
            {
              label: 'Tỉ lệ KS : VK',
              el: (
                <select
                  style={inp}
                  value={abFracPct}
                  onChange={(e) => setAbFracPct(+e.target.value)}
                >
                  <option value={50}>50 : 50</option>
                  <option value={90}>90 : 10</option>
                  <option value={25}>25 : 75</option>
                  <option value={75}>75 : 25</option>
                </select>
              ),
            },
            {
              label: 'Số plate (replicate)',
              el: (
                <input
                  type="number"
                  style={inp}
                  value={numPlates}
                  min={1}
                  onChange={(e) => setNumPlates(+e.target.value)}
                />
              ),
            },
            {
              label: 'Buffer thừa (%)',
              el: (
                <input
                  type="number"
                  style={inp}
                  value={bufferPct}
                  min={0}
                  onChange={(e) => setBufferPct(+e.target.value)}
                />
              ),
            },
            {
              label: 'Vol mỗi falcon (mL)',
              el: (
                <select
                  style={inp}
                  value={falconVolMl}
                  onChange={(e) => setFalconVolMl(+e.target.value)}
                >
                  <option value={5}>5 mL</option>
                  <option value={10}>10 mL</option>
                  <option value={15}>15 mL</option>
                  <option value={20}>20 mL</option>
                  <option value={50}>50 mL</option>
                </select>
              ),
            },
            {
              label: 'Vol tối thiểu pipette (µL)',
              el: (
                <select
                  style={inp}
                  value={minVolUl}
                  onChange={(e) => setMinVolUl(+e.target.value)}
                >
                  <option value={20}>20 µL</option>
                  <option value={50}>50 µL</option>
                  <option value={100}>100 µL</option>
                  <option value={200}>200 µL</option>
                </select>
              ),
            },
          ].map(({ label, el }) => (
            <div key={label}>
              <label style={lbl}>{label}</label>
              {el}
            </div>
          ))}
        </div>
        <div
          style={{
            marginTop: 10,
            fontSize: 12,
            color: '#6b7280',
            background: '#f0f9ff',
            borderRadius: 6,
            padding: '6px 10px',
          }}
        >
          → KS: <b>{fmt(volAbPerWell, 0)} µL</b>/giếng · VK:{' '}
          <b>{fmt(volBacPerWell, 0)} µL</b>/giếng · Tổng: <b>{plateVol} µL</b>
          /giếng
        </div>
      </div>

      {/* 2. ANTIBIOTICS */}
      <div style={card}>
        <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 15 }}>
          2. Kháng sinh
        </div>
        {abs.map((ab, idx) => (
          <div
            key={ab.id}
            style={{
              border: '1px solid #e5e7eb',
              borderRadius: 8,
              padding: '12px 14px',
              marginBottom: 10,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 10,
              }}
            >
              <span style={{ fontWeight: 500, fontSize: 13 }}>
                Kháng sinh {idx + 1}
              </span>
              <button
                onClick={() => removeAb(ab.id)}
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: '#9ca3af',
                  fontSize: 16,
                }}
              >
                ✕
              </button>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                gap: 10,
              }}
            >
              <div>
                <label style={lbl}>Tên</label>
                <input
                  type="text"
                  style={inp}
                  value={ab.name}
                  placeholder="Meropenem"
                  onChange={(e) => updateAb(ab.id, 'name', e.target.value)}
                />
              </div>
              <div>
                <label style={lbl}>Bột (mg)</label>
                <input
                  type="number"
                  style={inp}
                  value={ab.powderMg}
                  onChange={(e) => updateAb(ab.id, 'powderMg', e.target.value)}
                />
              </div>
              <div>
                <label style={lbl}>Hoà tan (mL)</label>
                <input
                  type="number"
                  style={inp}
                  value={ab.dissolveVolMl}
                  onChange={(e) =>
                    updateAb(ab.id, 'dissolveVolMl', e.target.value)
                  }
                />
              </div>
              <div>
                <label style={lbl}>Độ tinh khiết (%)</label>
                <input
                  type="number"
                  style={inp}
                  value={ab.purityPct}
                  min={50}
                  max={100}
                  step={0.1}
                  onChange={(e) => updateAb(ab.id, 'purityPct', e.target.value)}
                />
              </div>
              <div>
                <label style={lbl}>Loại</label>
                <select
                  style={inp}
                  value={ab.fixed ? 'fixed' : ab.axis}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'fixed') {
                      updateAb(ab.id, 'fixed', true);
                      updateAb(ab.id, 'axis', 'fixed');
                    } else {
                      updateAb(ab.id, 'fixed', false);
                      updateAb(ab.id, 'axis', v);
                    }
                  }}
                >
                  <option value="column">Pha loãng theo cột</option>
                  <option value="row">Pha loãng theo hàng</option>
                  <option value="fixed">Nồng độ cố định</option>
                </select>
              </div>
              {ab.fixed ? (
                <div>
                  <label style={lbl}>Nồng độ cố định (µg/mL)</label>
                  <input
                    type="number"
                    style={inp}
                    value={ab.fixedConc}
                    onChange={(e) =>
                      updateAb(ab.id, 'fixedConc', e.target.value)
                    }
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label style={lbl}>MIC min (µg/mL)</label>
                    <input
                      type="number"
                      style={inp}
                      value={ab.micMin}
                      onChange={(e) =>
                        updateAb(ab.id, 'micMin', e.target.value)
                      }
                    />
                  </div>
                  <div>
                    <label style={lbl}>MIC max (µg/mL)</label>
                    <input
                      type="number"
                      style={inp}
                      value={ab.micMax}
                      onChange={(e) =>
                        updateAb(ab.id, 'micMax', e.target.value)
                      }
                    />
                  </div>
                </>
              )}
            </div>
            {!ab.fixed && calcPrimaryStock(ab) && (
              <div
                style={{
                  marginTop: 8,
                  fontSize: 12,
                  color: '#6b7280',
                  background: '#fafafa',
                  borderRadius: 6,
                  padding: '4px 10px',
                }}
              >
                Primary stock: <b>{fmt(calcPrimaryStock(ab))} µg/mL</b> · Khả
                dụng: <b>{ab.dissolveVolMl} mL</b>
              </div>
            )}
          </div>
        ))}
        <button
          onClick={addAb}
          style={{
            width: '100%',
            border: '1px dashed #d1d5db',
            borderRadius: 8,
            background: 'none',
            padding: '8px',
            fontSize: 13,
            cursor: 'pointer',
            color: '#6b7280',
          }}
        >
          + Thêm kháng sinh
        </button>
      </div>

      {/* 3. BACTERIA */}
      <div style={card}>
        <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 15 }}>
          3. Huyền dịch vi khuẩn
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 12,
          }}
        >
          <div>
            <label style={lbl}>Inoculum đích trong giếng (CFU/mL)</label>
            <input
              type="number"
              style={inp}
              value={bacTargetCfu}
              step={10000}
              onChange={(e) => setBacTargetCfu(+e.target.value)}
            />
          </div>
          <div>
            <label style={lbl}>McFarland 0.5 stock (CFU/mL)</label>
            <input
              type="number"
              style={inp}
              value={bacStockCfu}
              step={1000000}
              onChange={(e) => setBacStockCfu(+e.target.value)}
            />
          </div>
          <div>
            <label style={lbl}>Thể tích huyền dịch cần pha (mL)</label>
            <input
              type="number"
              style={inp}
              value={bacVolMl}
              step={1}
              onChange={(e) => setBacVolMl(+e.target.value)}
            />
          </div>
        </div>
      </div>

      <button
        onClick={calculate}
        style={{
          background: '#3b82f6',
          color: '#fff',
          border: 'none',
          borderRadius: 8,
          padding: '10px 28px',
          fontSize: 14,
          fontWeight: 600,
          cursor: 'pointer',
          marginBottom: 24,
        }}
      >
        Tính toán →
      </button>

      {/* RESULTS */}
      {results && (
        <div>
          {/* WARNINGS */}
          {allWarnings.length > 0 && (
            <div
              style={{
                background: '#fef2f2',
                border: '1px solid #fca5a5',
                borderRadius: 10,
                padding: '14px 18px',
                marginBottom: 16,
              }}
            >
              <div
                style={{
                  fontWeight: 700,
                  fontSize: 14,
                  color: '#b91c1c',
                  marginBottom: 10,
                }}
              >
                ⚠️ Thể tích primary stock không đủ
              </div>
              {allWarnings.map((r) => (
                <div
                  key={r.id}
                  style={{
                    marginBottom: 10,
                    paddingLeft: 8,
                    borderLeft: '3px solid #f87171',
                  }}
                >
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>
                    {r.name}
                  </div>
                  <div style={{ fontSize: 13, color: '#7f1d1d' }}>
                    Cần <b>{fmt(r.volWarning.needed, 2)} mL</b> từ primary
                    stock, nhưng chỉ có{' '}
                    <b>{fmt(r.volWarning.available, 1)} mL</b>.
                  </div>
                  <div
                    style={{
                      marginTop: 6,
                      fontSize: 13,
                      background: '#fff7ed',
                      border: '1px solid #fdba74',
                      borderRadius: 6,
                      padding: '6px 10px',
                      color: '#92400e',
                    }}
                  >
                    💡 Hoà tan <b>{r.powderMg} mg</b> trong{' '}
                    <b style={{ fontSize: 14, color: '#b45309' }}>
                      {fmt(r.volWarning.recommendedDissolveMl, 1)} mL
                    </b>{' '}
                    dung môi → primary ={' '}
                    <b>
                      {fmt(
                        (parseFloat(r.powderMg) *
                          1000 *
                          parseFloat(r.purityPct)) /
                          100 /
                          r.volWarning.recommendedDissolveMl
                      )}{' '}
                      µg/mL
                    </b>{' '}
                    (vẫn đủ để pha)
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* TABS */}
          <div
            style={{
              display: 'flex',
              gap: 6,
              marginBottom: 16,
              flexWrap: 'wrap',
            }}
          >
            {TABS.map((t) => (
              <button
                key={t}
                onClick={() => setActiveTab(t)}
                style={{
                  border: '1px solid',
                  borderColor: activeTab === t ? '#3b82f6' : '#d1d5db',
                  borderRadius: 20,
                  padding: '5px 14px',
                  fontSize: 13,
                  cursor: 'pointer',
                  background: activeTab === t ? '#eff6ff' : '#fff',
                  color: activeTab === t ? '#1d4ed8' : '#374151',
                  fontWeight: activeTab === t ? 600 : 400,
                }}
              >
                {TAB_LBL[t]}
              </button>
            ))}
          </div>

          {/* SUMMARY */}
          {activeTab === 'summary' && (
            <div style={card}>
              <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 15 }}>
                Tổng quan
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(130px,1fr))',
                  gap: 10,
                  marginBottom: 16,
                }}
              >
                {[
                  ['Số plate', numPlates],
                  ['Vol/giếng', `${plateVol} µL`],
                  ['KS/giếng', `${fmt(volAbPerWell, 0)} µL`],
                  ['VK/giếng', `${fmt(volBacPerWell, 0)} µL`],
                  ['Vol/falcon', `${falconVolMl} mL`],
                  ['Min pipette', `${minVolUl} µL`],
                ].map(([l, v]) => (
                  <div key={l} style={metric}>
                    <div style={{ fontSize: 20, fontWeight: 600 }}>{v}</div>
                    <div
                      style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}
                    >
                      {l}
                    </div>
                  </div>
                ))}
              </div>
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: 13,
                }}
              >
                <thead>
                  <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                    {[
                      'Kháng sinh',
                      'Loại',
                      'Primary stock',
                      'Stock ladder',
                      'Số falcon',
                      'Dãy MIC',
                    ].map((h) => (
                      <th
                        key={h}
                        style={{
                          textAlign: 'left',
                          padding: '6px 8px',
                          fontWeight: 500,
                          color: '#6b7280',
                          fontSize: 12,
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {results.abResults.map((r) => (
                    <tr
                      key={r.id}
                      style={{ borderBottom: '1px solid #f3f4f6' }}
                    >
                      <td style={{ padding: '8px 8px', fontWeight: 500 }}>
                        {r.name}
                        {r.volWarning && (
                          <span style={{ marginLeft: 6, color: '#b91c1c' }}>
                            ⚠️
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 8px', color: '#6b7280' }}>
                        {r.type === 'fixed'
                          ? 'Cố định'
                          : r.axis === 'row'
                          ? 'Theo hàng'
                          : 'Theo cột'}
                      </td>
                      <td style={{ padding: '8px 8px' }}>
                        {fmt(r.primaryStock)} µg/mL
                      </td>
                      <td style={{ padding: '8px 8px' }}>
                        {r.type === 'fixed'
                          ? 'N/A'
                          : r.ladder
                          ? r.ladder.stocks.map((s, si) => (
                              <span key={si}>
                                {stockBadge(s.name, si)}
                                {si < r.ladder.stocks.length - 1 ? ' → ' : ''}
                              </span>
                            ))
                          : '—'}
                      </td>
                      <td style={{ padding: '8px 8px' }}>
                        {r.type === 'fixed' ? '—' : r.series?.length}
                      </td>
                      <td style={{ padding: '8px 8px', fontSize: 12 }}>
                        {r.type === 'fixed'
                          ? `${fmt(r.finalConc)} µg/mL`
                          : `${r.series?.[r.series.length - 1]} → ${
                              r.series?.[0]
                            } µg/mL`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* BACTERIA */}
          {activeTab === 'bacteria' && (
            <div style={card}>
              <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 15 }}>
                Pha huyền dịch vi khuẩn
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(140px,1fr))',
                  gap: 10,
                  marginBottom: 16,
                }}
              >
                {[
                  [
                    'Inoculum đích',
                    `${fmt(bacTargetCfu / 1e5, 1)} × 10⁵ CFU/mL`,
                  ],
                  ['Phần VK/giếng', `${fmt(bacFrac * 100, 0)}%`],
                  ['Vol VK/giếng', `${fmt(volBacPerWell, 0)} µL`],
                  ['Hệ số pha loãng', `1 : ${fmt(1 / results.dilFactor, 0)}`],
                ].map(([l, v]) => (
                  <div key={l} style={metric}>
                    <div style={{ fontSize: 16, fontWeight: 600 }}>{v}</div>
                    <div
                      style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}
                    >
                      {l}
                    </div>
                  </div>
                ))}
              </div>
              <div style={step}>
                <b style={{ fontSize: 11, color: '#3b82f6' }}>
                  Bước 1 — McFarland 0.5
                </b>
                <div style={{ marginTop: 2 }}>
                  Điều chỉnh VK đạt McFarland 0.5 ≈ <b>1.5 × 10⁸ CFU/mL</b>.
                </div>
              </div>
              <div style={step}>
                <b style={{ fontSize: 11, color: '#3b82f6' }}>
                  Bước 2 — Pha vào CAMHB
                </b>
                <div style={{ marginTop: 2 }}>
                  Lấy <b>{fmt(results.volMcFarlandMl * 1000, 1)} µL</b>{' '}
                  McFarland + <b>{fmt(results.camhbForBacMl, 2)} mL</b> CAMHB
                  {results.abResults.some((r) => r.type === 'fixed')
                    ? ' (đã pha KS cố định)'
                    : ''}{' '}
                  → <b>{bacVolMl} mL</b>, nồng độ{' '}
                  <b>~{fmt(bacTargetCfu / bacFrac / 1e5, 1)} × 10⁵ CFU/mL</b>.
                </div>
              </div>
              <div style={step}>
                <b style={{ fontSize: 11, color: '#3b82f6' }}>
                  Bước 3 — Nạp plate
                </b>
                <div style={{ marginTop: 2 }}>
                  Nạp <b>{fmt(volBacPerWell, 0)} µL</b>/giếng trong vòng{' '}
                  <b>60 phút</b>.
                </div>
              </div>
            </div>
          )}

          {/* STOCKS */}
          {activeTab === 'stocks' && (
            <div>
              {results.abResults.map((r) => (
                <div
                  key={r.id}
                  style={{
                    ...card,
                    borderColor: r.volWarning ? '#fca5a5' : '#e5e7eb',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 15 }}>
                      {r.name}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        background: r.type === 'fixed' ? '#fef3c7' : '#eff6ff',
                        color: r.type === 'fixed' ? '#92400e' : '#1d4ed8',
                        borderRadius: 10,
                        padding: '2px 8px',
                        fontWeight: 500,
                      }}
                    >
                      {r.type === 'fixed'
                        ? 'Cố định'
                        : r.axis === 'row'
                        ? 'Theo hàng'
                        : 'Theo cột'}
                    </span>
                    {r.ladder && r.ladder.stocks.length > 1 && (
                      <span style={{ fontSize: 11, color: '#6b7280' }}>
                        {r.ladder.stocks.map((s, si) => (
                          <span key={si}>
                            {stockBadge(s.name, si)}
                            {si < r.ladder.stocks.length - 1 ? (
                              <span style={{ color: '#9ca3af' }}> → </span>
                            ) : (
                              ''
                            )}
                          </span>
                        ))}
                      </span>
                    )}
                    {r.volWarning && (
                      <span
                        style={{
                          fontSize: 11,
                          background: '#fef2f2',
                          color: '#b91c1c',
                          borderRadius: 10,
                          padding: '2px 8px',
                          fontWeight: 600,
                        }}
                      >
                        ⚠️ Thiếu dung môi
                      </span>
                    )}
                  </div>

                  {r.volWarning && (
                    <div
                      style={{
                        background: '#fef2f2',
                        border: '1px solid #fca5a5',
                        borderRadius: 8,
                        padding: '10px 14px',
                        marginBottom: 14,
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 600,
                          color: '#b91c1c',
                          marginBottom: 4,
                        }}
                      >
                        ⚠️ Cần {fmt(r.volWarning.needed, 2)} mL từ primary, chỉ
                        có {fmt(r.volWarning.available, 1)} mL
                      </div>
                      <div
                        style={{
                          fontSize: 13,
                          background: '#fff7ed',
                          border: '1px solid #fdba74',
                          borderRadius: 6,
                          padding: '6px 10px',
                          color: '#92400e',
                        }}
                      >
                        💡 Hoà tan <b>{r.powderMg} mg</b> trong{' '}
                        <b style={{ fontSize: 14, color: '#b45309' }}>
                          {fmt(r.volWarning.recommendedDissolveMl, 1)} mL
                        </b>{' '}
                        dung môi → primary ={' '}
                        <b>
                          {fmt(
                            (parseFloat(r.powderMg) *
                              1000 *
                              parseFloat(r.purityPct)) /
                              100 /
                              r.volWarning.recommendedDissolveMl
                          )}{' '}
                          µg/mL
                        </b>
                      </div>
                    </div>
                  )}

                  {r.type === 'fixed' ? (
                    <>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns:
                            'repeat(auto-fit,minmax(140px,1fr))',
                          gap: 10,
                          marginBottom: 14,
                        }}
                      >
                        {[
                          ['Primary stock', `${fmt(r.primaryStock)} µg/mL`],
                          ['Nồng độ đích/giếng', `${fmt(r.finalConc)} µg/mL`],
                          [
                            'Nồng độ trong VK susp.',
                            `${fmt(r.concInBacSusp)} µg/mL`,
                          ],
                          [
                            'Lấy từ primary',
                            `${fmt(r.volNeededFromPrimaryMl * 1000, 1)} µL`,
                          ],
                        ].map(([l, v]) => (
                          <div key={l} style={metric}>
                            <div style={{ fontSize: 15, fontWeight: 600 }}>
                              {v}
                            </div>
                            <div
                              style={{
                                fontSize: 11,
                                color: '#6b7280',
                                marginTop: 2,
                              }}
                            >
                              {l}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div style={step}>
                        <b style={{ fontSize: 11, color: '#3b82f6' }}>
                          Primary stock
                        </b>
                        <div style={{ marginTop: 2 }}>
                          Hoà tan <b>{r.powderMg} mg</b> /{' '}
                          <b>{r.dissolveVolMl} mL</b> →{' '}
                          <b>{fmt(r.primaryStock)} µg/mL</b>
                        </div>
                      </div>
                      <div style={step}>
                        <b style={{ fontSize: 11, color: '#3b82f6' }}>
                          Thêm vào VK
                        </b>
                        <div style={{ marginTop: 2 }}>
                          Thêm{' '}
                          <b>{fmt(r.volNeededFromPrimaryMl * 1000, 1)} µL</b>{' '}
                          primary → {bacVolMl} mL CAMHB → nồng độ cuối giếng{' '}
                          <b>{fmt(r.finalConc)} µg/mL</b>.
                        </div>
                      </div>
                    </>
                  ) : r.ladder ? (
                    <>
                      {/* Stock ladder steps */}
                      {r.ladder.stocks.map((s, si) => {
                        const ci = si % STOCK_COLORS.length;
                        const borderColor = STOCK_COLORS[ci];
                        const isLast = si === r.ladder.stocks.length - 1;
                        return (
                          <div
                            key={si}
                            style={{
                              borderLeft: `3px solid ${borderColor}`,
                              paddingLeft: 12,
                              marginBottom: 14,
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                marginBottom: 6,
                              }}
                            >
                              {stockBadge(s.name, si)}
                              <b style={{ fontSize: 13, color: borderColor }}>
                                {fmt(s.conc)} µg/mL
                              </b>
                              {si === 0 && (
                                <span
                                  style={{ fontSize: 11, color: '#6b7280' }}
                                >
                                  ← hoà tan {r.powderMg} mg / {r.dissolveVolMl}{' '}
                                  mL dung môi
                                </span>
                              )}
                            </div>
                            {si === 0 ? (
                              <div style={{ fontSize: 12, color: '#374151' }}>
                                Hoà tan <b>{r.powderMg} mg</b> bột trong{' '}
                                <b>{r.dissolveVolMl} mL</b> dung môi →{' '}
                                <b>{fmt(s.conc)} µg/mL</b> (
                                {fmt(s.conc / 1000, 2)} mg/mL). Khả dụng:{' '}
                                <b>{r.dissolveVolMl} mL</b>.
                              </div>
                            ) : (
                              <div style={{ fontSize: 12, color: '#374151' }}>
                                Lấy <b>{fmt(s.fromPrev_uL, 1)} µL</b>{' '}
                                {r.ladder.stocks[s.fromStockIdx].name} (
                                {fmt(r.ladder.stocks[s.fromStockIdx].conc)}{' '}
                                µg/mL) + <b>{fmt(s.camhb_mL * 1000, 1)} µL</b>{' '}
                                CAMHB ={' '}
                                <b>{fmt(s.volNeeded_mL * 1000, 0)} µL</b>{' '}
                                {s.name} stock ở <b>{fmt(s.conc)} µg/mL</b>
                                <span
                                  style={{
                                    marginLeft: 6,
                                    fontSize: 11,
                                    color: '#9ca3af',
                                  }}
                                >
                                  (+{bufferPct}% buffer)
                                </span>
                              </div>
                            )}
                            {/* Falcons using this stock */}
                            <div
                              style={{
                                marginTop: 8,
                                fontSize: 11,
                                color: '#6b7280',
                              }}
                            >
                              Falcon dùng stock này:{' '}
                              {r.ladder.falcons
                                .filter((f) => f.stockIdx === si)
                                .map((f) => (
                                  <span
                                    key={f.falconIdx}
                                    style={{
                                      marginRight: 4,
                                      display: 'inline-block',
                                      background: STOCK_BG[ci],
                                      color: borderColor,
                                      border: `1px solid ${borderColor}44`,
                                      borderRadius: 6,
                                      padding: '1px 6px',
                                      fontSize: 10,
                                      fontWeight: 600,
                                    }}
                                  >
                                    {r.axis === 'row'
                                      ? String.fromCharCode(64 + f.falconIdx)
                                      : f.falconIdx}
                                  </span>
                                ))}
                            </div>
                          </div>
                        );
                      })}

                      {/* Per-falcon table */}
                      <div style={{ ...step, borderLeftColor: '#6b7280' }}>
                        <b style={{ fontSize: 11, color: '#374151' }}>
                          Chi tiết từng falcon — {r.series?.length} falcon ×{' '}
                          {falconVolMl} mL (mỗi falcon độc lập)
                        </b>
                        <div
                          style={{
                            fontSize: 12,
                            color: '#6b7280',
                            marginTop: 4,
                            marginBottom: 8,
                          }}
                        >
                          V = (conc. trong falcon × {falconVolMl} mL) / conc.
                          stock → thêm CAMHB đủ {falconVolMl} mL
                        </div>
                        <div style={{ overflowX: 'auto' }}>
                          <table
                            style={{
                              borderCollapse: 'collapse',
                              fontSize: 12,
                              width: '100%',
                              minWidth: 540,
                            }}
                          >
                            <thead>
                              <tr
                                style={{
                                  borderBottom: '2px solid #e5e7eb',
                                  background: '#f9fafb',
                                }}
                              >
                                {[
                                  r.axis === 'row' ? 'Hàng' : 'Cột',
                                  'MIC cuối/giếng',
                                  'Conc. trong falcon',
                                  'Stock dùng',
                                  'Vol lấy',
                                  'CAMHB',
                                  'Tổng',
                                ].map((h) => (
                                  <th
                                    key={h}
                                    style={{
                                      padding: '7px 10px',
                                      textAlign: 'left',
                                      fontWeight: 600,
                                      color: '#374151',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {r.ladder.falcons.map((f, i) => {
                                const ci = f.stockIdx % STOCK_COLORS.length;
                                return (
                                  <tr
                                    key={i}
                                    style={{
                                      borderBottom: '1px solid #f3f4f6',
                                      background:
                                        i % 2 === 0 ? '#fff' : '#fafafa',
                                    }}
                                  >
                                    <td
                                      style={{
                                        padding: '6px 10px',
                                        fontWeight: 700,
                                      }}
                                    >
                                      {r.axis === 'row'
                                        ? String.fromCharCode(65 + i)
                                        : i + 1}
                                    </td>
                                    <td
                                      style={{
                                        padding: '6px 10px',
                                        color: '#1d4ed8',
                                        fontWeight: 600,
                                      }}
                                    >
                                      {fmt(f.finalConc, 4)} µg/mL
                                    </td>
                                    <td style={{ padding: '6px 10px' }}>
                                      {fmt(f.concInFalcon, 4)} µg/mL
                                    </td>
                                    <td style={{ padding: '6px 10px' }}>
                                      {stockBadge(f.stockName, f.stockIdx)}
                                    </td>
                                    <td
                                      style={{
                                        padding: '6px 10px',
                                        fontWeight: 700,
                                      }}
                                    >
                                      {f.volFromStock_uL >= 900
                                        ? `${fmt(f.volFromStock_mL, 2)} mL`
                                        : `${fmt(f.volFromStock_uL, 1)} µL`}
                                    </td>
                                    <td style={{ padding: '6px 10px' }}>
                                      {fmt(f.camhb_mL, 2)} mL
                                    </td>
                                    <td
                                      style={{
                                        padding: '6px 10px',
                                        color: '#9ca3af',
                                      }}
                                    >
                                      {fmt(f.totalMl, 0)} mL
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <div
                          style={{
                            fontSize: 12,
                            color: '#6b7280',
                            marginTop: 8,
                          }}
                        >
                          Dãy MIC: <b>{r.series?.join(' → ')} µg/mL</b>
                        </div>
                      </div>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {/* PLATES */}
          {activeTab === 'plates' && (
            <div style={card}>
              <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 15 }}>
                Nạp plate
              </div>
              <div style={step}>
                <b style={{ fontSize: 11, color: '#3b82f6' }}>
                  Bước 1 — Nạp kháng sinh
                </b>
                <div style={{ marginTop: 2 }}>
                  Multichannel pipette (<b>{fmt(volAbPerWell, 0)} µL</b>) từ
                  từng falcon vào cột/hàng trên {numPlates} plate.
                </div>
              </div>
              {results.abResults
                .filter((r) => r.type !== 'fixed')
                .map((r) => (
                  <div
                    key={r.id}
                    style={{
                      background: '#f9fafb',
                      borderRadius: 8,
                      padding: '10px 14px',
                      marginBottom: 10,
                    }}
                  >
                    <div
                      style={{ fontWeight: 500, marginBottom: 6, fontSize: 13 }}
                    >
                      {r.name} — theo{' '}
                      {r.axis === 'row' ? 'hàng (A→H)' : 'cột (1→12)'}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {r.series?.map((s, idx) => {
                        const f = r.ladder?.falcons[idx];
                        const ci = (f?.stockIdx || 0) % STOCK_COLORS.length;
                        return (
                          <div
                            key={idx}
                            style={{
                              background: '#fff',
                              border: `1px solid ${STOCK_COLORS[ci]}44`,
                              borderRadius: 6,
                              padding: '4px 10px',
                              fontSize: 12,
                            }}
                          >
                            <span style={{ color: '#6b7280' }}>
                              {r.axis === 'row'
                                ? `Hàng ${String.fromCharCode(65 + idx)}`
                                : `Cột ${idx + 1}`}
                              :
                            </span>{' '}
                            <b>{fmt(s * 2, 4)} µg/mL</b>{' '}
                            {stockBadge(
                              f?.stockName || 'Primary',
                              f?.stockIdx || 0
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              <div style={step}>
                <b style={{ fontSize: 11, color: '#3b82f6' }}>
                  Bước 2 — Nạp vi khuẩn
                </b>
                <div style={{ marginTop: 2 }}>
                  Nạp <b>{fmt(volBacPerWell, 0)} µL</b>/giếng. Hoàn tất trong 60
                  phút.
                </div>
              </div>
              <div style={step}>
                <b style={{ fontSize: 11, color: '#3b82f6' }}>
                  Bước 3 — Ủ & đọc
                </b>
                <div style={{ marginTop: 2 }}>Ủ 35–37°C, 18–24 giờ.</div>
              </div>
              <div
                style={{
                  background: '#f0f9ff',
                  borderRadius: 8,
                  padding: '10px 14px',
                  marginTop: 10,
                }}
              >
                <table
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: 13,
                  }}
                >
                  <thead>
                    <tr style={{ borderBottom: '1px solid #bfdbfe' }}>
                      {[
                        'Thành phần',
                        'µL/giếng',
                        'mL/plate',
                        `Tổng ${numPlates} plate`,
                      ].map((h) => (
                        <th
                          key={h}
                          style={{
                            textAlign: 'left',
                            padding: '5px 8px',
                            fontWeight: 500,
                            fontSize: 12,
                            color: '#1d4ed8',
                          }}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ['Kháng sinh', volAbPerWell],
                      ['Vi khuẩn', volBacPerWell],
                      ['Total', plateVol],
                    ].map(([l, µl]) => (
                      <tr
                        key={l}
                        style={{
                          borderBottom: '1px solid #dbeafe',
                          fontWeight: l === 'Total' ? 600 : 400,
                        }}
                      >
                        <td style={{ padding: '5px 8px' }}>{l}</td>
                        <td style={{ padding: '5px 8px' }}>{fmt(µl, 0)} µL</td>
                        <td style={{ padding: '5px 8px' }}>
                          {fmt((µl * 96) / 1000, 2)} mL
                        </td>
                        <td style={{ padding: '5px 8px' }}>
                          {fmt((µl * 96 * numPlates) / 1000, 1)} mL
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'diagram' && (
            <DiagramView
              results={results}
              plateVol={plateVol}
              abFrac={abFrac}
              bacFrac={bacFrac}
              numPlates={numPlates}
              volAbPerWell={volAbPerWell}
              volBacPerWell={volBacPerWell}
              falconVolMl={falconVolMl}
              minVolUl={minVolUl}
              bufferPct={bufferPct}
            />
          )}
        </div>
      )}
    </div>
  );
}
