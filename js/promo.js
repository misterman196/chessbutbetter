// Promotion is a weighted wheel, not a picker. Queen shows up one time in
// seventeen and the spin is the only feedback you get.
export const WHEEL = [
  { t: "n", w: 35 },
  { t: "b", w: 25 },
  { t: "r", w: 20 },
  { t: "q", w: 5 },
];

export const WHEEL_TOTAL = WHEEL.reduce((a, e) => a + e.w, 0);

export const PIECE_COL = {
  n: [0.47, 0.55, 0.38],
  b: [0.44, 0.58, 0.72],
  r: [0.66, 0.30, 0.18],
  q: [0.90, 0.72, 0.24],
};

export const SECTORS = (() => {
  const out = [];
  let a = -Math.PI / 2;
  for (const e of WHEEL) {
    const span = (e.w / WHEEL_TOTAL) * Math.PI * 2;
    out.push({ a0: a, a1: a + span, mid: a + span / 2, span });
    a += span;
  }
  return out;
})();

const TWO_PI = Math.PI * 2;

export function sectorArc(sec, rot) {
  const s = ((sec.a0 + rot) % TWO_PI + TWO_PI) % TWO_PI;
  return [s, s + (sec.a1 - sec.a0)];
}

export function rollPromotion() {
  const r = Math.random() * WHEEL_TOTAL;
  let acc = 0;
  for (let i = 0; i < WHEEL.length; i++) {
    acc += WHEEL[i].w;
    if (r <= acc) return { t: WHEEL[i].t, prob: WHEEL[i].w / WHEEL_TOTAL, idx: i };
  }
  return { t: WHEEL[0].t, prob: WHEEL[0].w / WHEEL_TOTAL, idx: 0 };
}

// Builds the spin: four to six full turns landing on the pre-rolled sector,
// decelerating over roughly two seconds.
export function buildSpin(move, previousRot) {
  const { t, prob, idx } = rollPromotion();
  const startRot = previousRot ?? Math.random() * TWO_PI;
  const base = -Math.PI / 2 - SECTORS[idx].mid;
  const turns = 4 + Math.floor(Math.random() * 3);
  const k = Math.ceil((startRot + TWO_PI * turns - base) / TWO_PI);
  return {
    move,
    idx,
    result: t,
    prob,
    rot: startRot,
    startRot,
    endRot: base + k * TWO_PI,
    t: 0,
    dur: 2.0 + Math.random() * 0.8,
    phase: "spin",
    settled: 0,
  };
}
