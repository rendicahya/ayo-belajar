// Koneksi Main Bareng: laptop (host) dan HP (pemain) tersambung langsung lewat WebRTC (PeerJS).
// Server PeerJS publik hanya dipakai untuk "berkenalan"; setelah tersambung, data mengalir
// langsung antar perangkat (di Wi-Fi yang sama, latensinya hanya beberapa milidetik).
import { Peer } from 'peerjs';

const PREFIX = 'ayo-belajar-bareng-';
// tanpa huruf/angka yang mirip (0/O, 1/I/L) supaya mudah diketik
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const newCode = (n = 4) => Array.from({ length: n }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
export const cleanCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
export const hostId = (code) => PREFIX + code;
/** Batas waktu jalur WebRTC terbentuk setelah room ditemukan. */
export const CONNECT_TIMEOUT = 12000;
const randomId =() => PREFIX + 'p-' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

/** Waktu monoton lokal (ms). */
export const now = () => performance.now();

/** Alamat yang dibuka HP saat memindai QR. */
export function joinUrl(code) {
  const base = location.href.split('#')[0];
  return `${base}#/ikut/${code}`;
}

/** Peer dengan id sendiri (tidak perlu meminta id ke server), tersambung ulang otomatis bila putus dari server. */
function makePeer(id) {
  const peer = new Peer(id, { debug: 0 });
  peer.on('disconnected', () => {
    if (!peer.destroyed) setTimeout(() => !peer.destroyed && peer.disconnected && peer.reconnect(), 1500);
  });
  return peer;
}

/**
 * Host: buka room dengan kode acak (dicoba lagi kalau kodenya kebetulan sudah dipakai).
 * onConn(conn) dipanggil untuk setiap HP yang menyambung.
 */
export function openRoom({ onReady, onConn, onError }) {
  let peer;
  let tries = 0;
  const start = () => {
    const code = newCode();
    peer = makePeer(hostId(code));
    peer.on('open', () => onReady(code));
    peer.on('connection', (conn) => onConn(conn));
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id' && tries++ < 5) {
        peer.destroy();
        start();
      } else onError(err);
    });
  };
  start();
  return { close: () => peer?.destroy() };
}

/**
 * Pemain: sambung ke room. Mengembalikan { send, close }.
 * Menyambung ulang otomatis kalau koneksi putus (mis. layar HP sempat mati).
 */
export function joinRoom(code, { onOpen, onData, onClose, onError }) {
  const peer = makePeer(randomId());
  let conn = null;
  let closed = false;
  let retry = null;
  let stuck = null;

  const connect = () => {
    if (closed) return;
    const c = (conn = peer.connect(hostId(code), { reliable: true, serialization: 'json' }));
    let opened = false;
    // Room ketemu tapi jalur langsung HP↔laptop tidak terbentuk: biasanya Wi-Fi
    // kantor/kampus/publik memblokir koneksi antar perangkat. Laporkan, lalu coba lagi.
    clearTimeout(stuck);
    stuck = setTimeout(() => {
      if (closed || opened || conn !== c) return;
      onError('blocked');
      c.close();
      clearTimeout(retry);
      retry = setTimeout(connect, 1000);
    }, CONNECT_TIMEOUT);
    c.on('open', () => {
      opened = true;
      clearTimeout(stuck);
      onOpen();
    });
    c.on('data', (d) => onData(d));
    c.on('close', () => {
      if (closed || conn !== c) return;
      clearTimeout(stuck);
      if (opened) onClose();
      clearTimeout(retry);
      retry = setTimeout(connect, 2000);
    });
  };

  peer.on('open', connect);
  peer.on('error', (err) => {
    if (err.type === 'peer-unavailable') {
      onError('notfound');
      clearTimeout(retry);
      retry = setTimeout(connect, 3000); // laptop mungkin sedang memuat ulang
    } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) onError('network');
    else if (err.type === 'browser-incompatible') onError('browser');
  });

  return {
    send: (msg) => conn?.open && conn.send(msg),
    close: () => {
      closed = true;
      clearTimeout(retry);
      clearTimeout(stuck);
      peer.destroy();
    },
  };
}

/**
 * Sinkronisasi jam pemain dengan jam host, seperti NTP sederhana: dari beberapa ping,
 * ambil yang waktu tempuhnya paling singkat. Waktu host ≈ waktu lokal + offset.
 */
export class ClockSync {
  offset = 0;
  rtt = Infinity;

  ping(send) {
    send({ t: 'ping', c: now() });
  }

  pong({ c, h }) {
    const t = now();
    const rtt = t - c;
    // sampel lama perlahan "kedaluwarsa" supaya perubahan jaringan tetap terbaca
    this.rtt += 2;
    if (rtt <= this.rtt) {
      this.rtt = rtt;
      this.offset = h - (c + t) / 2;
    }
  }

  hostNow() {
    return now() + this.offset;
  }
}

/** Jaga layar tetap menyala selama bermain (kalau browser mendukung). */
export function keepAwake() {
  let lock = null;
  let stopped = false;
  const request = async () => {
    try {
      if (!stopped && document.visibilityState === 'visible' && 'wakeLock' in navigator) lock = await navigator.wakeLock.request('screen');
    } catch {
      /* tidak didukung atau ditolak: tidak apa-apa */
    }
  };
  const onVis = () => request();
  document.addEventListener('visibilitychange', onVis);
  request();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVis);
    lock?.release().catch(() => {});
  };
}

export const AVATARS = ['🐱', '🐶', '🐰', '🐸', '🐼', '🦁', '🐯', '🐵', '🐧', '🦄', '🐻', '🐨'];
