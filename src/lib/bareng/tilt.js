// Materi untuk "Miring Pilih": setiap soal punya tepat dua pilihan, kiri dan kanan,
// supaya bisa dijawab dengan memiringkan HP. Laptop menggambar kedua sisi, HP cukup tahu kiri/kanan.
import { genCount, genSize, CATEGORIES, rand, pick, shuffle } from '../generate.js';
import { letterName } from '../letters.js';

/** Hindari soal yang persis sama dengan soal sebelumnya pada materi yang sama. */
const last = {};
function fresh(id, make) {
  for (let i = 0; i < 20; i++) {
    const q = make();
    const key = JSON.stringify(q.sides) + q.text;
    if (key !== last[id]) {
      last[id] = key;
      return q;
    }
  }
  return make();
}

const SIDE = ['kiri', 'kanan'];
const BIG = ['🐘', '🐻', '🐱', '🐶', '🐰', '🍎', '🍉', '🎈', '🌳', '⚽', '🚗', '🧸', '🐟', '🍩'];
const CRAYONS = ['#e8435f', '#2fa6dc', '#ffb703', '#5aae22', '#8f4fd9', '#ec4fa8'];

function big() {
  const emoji = pick(BIG);
  const most = Math.random() < 0.55;
  const scales = shuffle([1, rand(42, 58) / 100]);
  const answer = scales.indexOf(most ? 1 : Math.min(...scales));
  const word = most ? 'besar' : 'kecil';
  return {
    text: `Mana yang lebih ${word}?`,
    spoken: `Mana yang lebih ${word}?`,
    sides: scales.map((scale) => ({ kind: 'emoji', emoji, scale })),
    answer,
    okText: `Betul, yang ${SIDE[answer]} lebih ${word}!`,
  };
}

function many() {
  const q = genCount({ type: 'compare', max: 7 });
  const word = q.ask === 'more' ? 'banyak' : 'sedikit';
  const g = q.groups[q.answer];
  return {
    text: `Mana yang lebih ${word}?`,
    spoken: `Mana yang lebih ${word}?`,
    sides: q.groups.map((gr) => ({ kind: 'herd', field: gr.field, label: `${gr.n} ${gr.animal.name}` })),
    answer: q.answer,
    okText: `Betul, ${g.animal.name} lebih ${word}!`,
  };
}

function long() {
  let a, b;
  do {
    a = rand(30, 100);
    b = rand(30, 100);
  } while (Math.abs(a - b) < 25);
  const most = Math.random() < 0.55;
  const answer = (a > b) === most ? 0 : 1;
  const word = most ? 'panjang' : 'pendek';
  const [c1, c2] = shuffle(CRAYONS);
  return {
    text: `Mana pensil yang lebih ${word}?`,
    spoken: `Mana pensil yang lebih ${word}?`,
    sides: [
      { kind: 'bar', len: a, color: c1 },
      { kind: 'bar', len: b, color: c2 },
    ],
    answer,
    okText: `Betul, pensil ${SIDE[answer]} lebih ${word}!`,
  };
}

function heavy() {
  const q = genSize({ type: 'heavy' });
  const word = q.ask;
  const right = q.items[q.answer];
  return {
    text: `Mana yang lebih ${word}?`,
    spoken: `${q.items[0].name} atau ${q.items[1].name}? Mana yang lebih ${word}?`,
    sides: q.items.map((it) => ({ kind: 'emoji', emoji: it.emoji, scale: 0.8, label: it.name })),
    answer: q.answer,
    okText: `Betul, ${right.name} lebih ${word}!`,
    showLabels: true,
  };
}

function sort() {
  const keys = shuffle(Object.keys(CATEGORIES)).slice(0, 2);
  const answer = rand(0, 1);
  const item = pick(CATEGORIES[keys[answer]].items);
  return {
    text: `Masuk kelompok mana?`,
    spoken: `Ini termasuk ${keys[0]} atau ${keys[1]}?`,
    center: item,
    sides: keys.map((k) => ({ kind: 'basket', emoji: CATEGORIES[k].icon, label: k })),
    answer,
    okText: `Betul, ${item} termasuk ${keys[answer]}!`,
    showLabels: true,
  };
}

function numeral() {
  const [x, y] = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const answer = rand(0, 1);
  const pair = [x, y];
  return {
    text: 'Dengarkan, lalu cari angkanya!',
    spoken: `Mana angka ${pair[answer]}?`,
    sides: pair.map((n) => ({ kind: 'glyph', text: String(n) })),
    answer,
    listen: true,
    okText: `Betul, ini angka ${pair[answer]}!`,
  };
}

function letter(pool) {
  const [x, y] = shuffle([...pool]);
  const answer = rand(0, 1);
  const pair = [x, y];
  const name = letterName(pair[answer]);
  return {
    text: 'Dengarkan, lalu cari hurufnya!',
    spoken: `Mana huruf ${name}?`,
    sides: pair.map((l) => ({ kind: 'glyph', text: l })),
    answer,
    listen: true,
    okText: `Betul, ini huruf ${pair[answer]}!`,
    okSpoken: `Betul, ini huruf ${name}!`,
  };
}

export const TILT_TOPICS = [
  { id: 'besar', icon: '🐘', title: 'Besar & kecil', desc: 'Mana yang besar?', make: big },
  { id: 'banyak', icon: '🐥', title: 'Lebih banyak', desc: 'Banyak atau sedikit', make: many },
  { id: 'panjang', icon: '✏️', title: 'Panjang & pendek', desc: 'Pensil mana?', make: long },
  { id: 'berat', icon: '⚖️', title: 'Berat & ringan', desc: 'Gajah atau tikus?', make: heavy },
  { id: 'kelompok', icon: '🧺', title: 'Kelompok', desc: 'Hewan, buah, kendaraan', make: sort },
  { id: 'angka', icon: '🔢', title: 'Cari angka', desc: 'Angka 1–10', make: numeral },
  { id: 'vokal', icon: '🅰️', title: 'Cari huruf', desc: 'a, i, u, e, o', make: () => letter('aiueo') },
  { id: 'abjad', icon: '🔤', title: 'Cari huruf', desc: 'Huruf a–z', make: () => letter('abcdefghijklmnopqrstuvwxyz') },
].map((t) => ({ ...t, make: () => fresh(t.id, t.make) }));
