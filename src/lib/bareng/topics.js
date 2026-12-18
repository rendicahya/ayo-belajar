// Materi untuk kuis "Siapa Cepat?". Soal dibuat oleh generator yang sama dengan latihan biasa,
// lalu diubah ke bentuk kuis: laptop menampilkan/membacakan soal, HP menampilkan pilihan jawaban.
import { genCount, genNumeral, genObjOp, rand } from '../generate.js';
import { genLetter } from '../words.js';
import { letterName } from '../letters.js';
import { MODES } from '../modes.js';

const level = (id, i) => MODES[id].levels[i];

function count(lv) {
  const q = genCount(lv);
  return {
    text: `Ada berapa ${q.animal.name}?`,
    spoken: `Ada berapa ${q.animal.name}?`,
    show: { kind: 'herd', field: q.field },
    choices: q.choices.map(String),
    answer: String(q.answer),
    okText: `Betul, ada ${q.answer} ${q.animal.name}!`,
  };
}

function numeral(lv) {
  const q = genNumeral(lv);
  return {
    text: 'Dengarkan, lalu cari angkanya!',
    spoken: `Mana angka ${q.answer}?`,
    show: { kind: 'listen' },
    choices: q.choices.map(String),
    answer: String(q.answer),
    okText: `Betul, ini angka ${q.answer}!`,
    answerSpoken: `angka ${q.answer}`,
  };
}

function letter(lv) {
  const q = genLetter(lv);
  const name = letterName(q.answer);
  if (q.type === 'initial') {
    return {
      text: 'Dimulai dengan huruf apa?',
      spoken: `${q.word.word}. ${q.word.word} dimulai dengan huruf apa?`,
      show: { kind: 'word', emoji: q.word.emoji, word: q.word.word },
      choices: q.choices,
      answer: q.answer,
      okText: `Betul, ${q.word.word} dimulai dengan huruf ${q.answer}!`,
      okSpoken: `Betul, ${q.word.word} dimulai dengan huruf ${name}!`,
      answerSpoken: `huruf ${name}`,
    };
  }
  return {
    text: 'Dengarkan, lalu cari hurufnya!',
    spoken: `Mana huruf ${name}?`,
    show: { kind: 'listen' },
    choices: q.choices,
    answer: q.answer,
    okText: `Betul, ini huruf ${q.answer}!`,
    okSpoken: `Betul, ini huruf ${name}!`,
    answerSpoken: `huruf ${name}`,
  };
}

function objop(lv) {
  const { op, animal, a, b, answer, choices } = genObjOp(lv);
  const add = op === 'tambah';
  const place = () => ({ emoji: animal.emoji, rot: rand(-12, 12), dy: rand(-6, 6) });
  const text = add
    ? `Ada ${a} ${animal.name}. Datang ${b} ${animal.name} lagi. Sekarang ada berapa ${animal.name}?`
    : `Ada ${a} ${animal.name}. ${b} ${animal.name} pergi. Sisa berapa ${animal.name}?`;
  return {
    text,
    spoken: text,
    show: { kind: 'objop', add, first: Array.from({ length: add ? a : a - b }, place), second: Array.from({ length: b }, place) },
    choices: choices.map(String),
    answer: String(answer),
    okText: add ? `Betul! ${a} tambah ${b} sama dengan ${answer}.` : `Betul! ${a} kurang ${b} sama dengan ${answer}.`,
  };
}

export const TOPICS = [
  { id: 'hitung5', icon: '🐱', title: 'Hitung hewan', desc: 'Sampai 5', make: () => count(level('hitung', 0)) },
  { id: 'hitung10', icon: '🐶', title: 'Hitung hewan', desc: 'Sampai 10', make: () => count(level('hitung', 1)) },
  { id: 'angka5', icon: '🔢', title: 'Cari angka', desc: 'Angka 1–5', make: () => numeral({ type: 'listen', min: 1, max: 5 }) },
  { id: 'angka10', icon: '🔟', title: 'Cari angka', desc: 'Angka 0–10', make: () => numeral(level('angka', 1)) },
  { id: 'vokal', icon: '🅰️', title: 'Cari huruf', desc: 'a, i, u, e, o', make: () => letter({ type: 'listen', pool: 'vowel' }) },
  { id: 'abjad', icon: '🔤', title: 'Cari huruf', desc: 'Huruf a–z', make: () => letter(level('huruf', 1)) },
  { id: 'awal', icon: '🐟', title: 'Huruf awal', desc: '🐱 → k', make: () => letter(level('huruf', 3)) },
  { id: 'tambah', icon: '🍎', title: 'Tambah benda', desc: 'Sampai 5', make: () => objop(level('benda', 0)) },
  { id: 'kurang', icon: '🍌', title: 'Kurang benda', desc: 'Dari 5', make: () => objop(level('benda', 1)) },
];
