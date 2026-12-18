<script>
  import { onDestroy } from 'svelte';
  import { SvelteSet, SvelteMap } from 'svelte/reactivity';
  import { openRoom, joinUrl, keepAwake, now, CONNECT_TIMEOUT } from '../../lib/bareng/net.js';
  import { TOPICS } from '../../lib/bareng/topics.js';
  import { TILT_TOPICS } from '../../lib/bareng/tilt.js';
  import { pick } from '../../lib/generate.js';
  import { newSession } from '../../lib/session.js';
  import { play } from '../../lib/sound.js';
  import { say, speak } from '../../lib/speech.js';
  import { confetti } from '../../lib/confetti.js';
  import QrCode from './QrCode.svelte';
  import Herd from '../Herd.svelte';

  // ---------- room & pemain ----------
  let code = $state(null);
  let error = $state('');
  let blocked = $state(false);
  /** @type {{pid:string,name:string,avatar:string,stars:number,online:boolean,delay:number}[]} */
  let players = $state([]);
  const conns = new Map(); // pid → koneksi PeerJS

  const room = openRoom({
    onReady: (c) => (code = c),
    onConn,
    onError: (err) => {
      error =
        err.type === 'browser-incompatible'
          ? 'Browser ini belum mendukung Main Bareng. Coba Chrome, Edge, atau Safari terbaru.'
          : 'Tidak bisa membuka room. Pastikan laptop tersambung ke internet, lalu muat ulang halaman.';
    },
  });
  const releaseWake = keepAwake();

  const url = $derived(code ? joinUrl(code) : '');
  const online = $derived(players.filter((p) => p.online));

  function onConn(conn) {
    let pid = null;
    // HP menemukan room, tapi jalur langsung tidak terbentuk → jaringan memblokir antar perangkat
    const stuck = setTimeout(() => !conn.open && (blocked = true), CONNECT_TIMEOUT);
    conn.on('open', () => {
      clearTimeout(stuck);
      blocked = false;
    });
    conn.on('data', (d) => {
      if (!d || typeof d !== 'object') return;
      if (d.t === 'ping') return conn.open && conn.send({ t: 'pong', c: d.c, h: now() });
      if (d.t === 'hello') {
        pid = hello(conn, d);
        return;
      }
      const p = players.find((x) => x.pid === pid);
      if (!p) return;
      if (d.t === 'buzz') onBuzz(p, Number(d.at));
      else if (d.t === 'answer') onAnswer(p, String(d.value), d.round);
      else if (d.t === 'lean') onLean(p, d.side);
      else if (d.t === 'pick') onPick(p, d.side, d.round);
    });
    conn.on('close', () => {
      if (!pid || conns.get(pid) !== conn) return;
      conns.delete(pid);
      const p = players.find((x) => x.pid === pid);
      if (!p) return;
      p.online = false;
      // yang sedang menjawab tiba-tiba putus: beri kesempatan ke pemain lain
      leans.delete(pid);
      if (game === 'miring') {
        if (phase === 'open' && everyonePicked()) later(revealTilt, 600);
      } else if (phase === 'answering' && answering === pid) wrongAnswer(p, false);
      else if (phase === 'open' && everyoneLocked()) reveal(null);
    });
  }

  function hello(conn, d) {
    const pid = String(d.pid).slice(0, 40);
    const name = String(d.name ?? '').trim().slice(0, 14) || 'Pemain';
    const avatar = String(d.avatar ?? '🙂').slice(0, 8);
    conns.get(pid)?.close();
    conns.set(pid, conn);
    let p = players.find((x) => x.pid === pid);
    if (p) Object.assign(p, { name, avatar, online: true });
    else {
      players.push({ pid, name, avatar, stars: 0, online: true, delay: 0 });
      p = players[players.length - 1];
      if (phase === 'lobby') play('pop');
    }
    send(p, viewFor(p));
    return pid;
  }

  const send = (p, msg) => {
    const c = conns.get(p.pid);
    if (c?.open) c.send(msg);
  };

  function removePlayer(p) {
    conns.get(p.pid)?.close();
    conns.delete(p.pid);
    players = players.filter((x) => x !== p);
  }

  // jeda untuk orang dewasa: tombolnya menyala belakangan supaya anak punya kesempatan
  const DELAYS = [0, 0.5, 1, 2];
  function cycleDelay(p) {
    p.delay = DELAYS[(DELAYS.indexOf(p.delay) + 1) % DELAYS.length];
    play('tap');
    send(p, viewFor(p));
  }

  // ---------- pengaturan ----------
  const GAMES = [
    { id: 'cepat', icon: '🔔', title: 'Siapa Cepat?', desc: 'Tekan bel paling cepat, lalu jawab' },
    { id: 'miring', icon: '📱', title: 'Miring Pilih', desc: 'Semua menjawab: miringkan HP ke kiri atau kanan' },
  ];
  let game = $state('cepat');
  const chosen = $state({ cepat: ['hitung5'], miring: ['besar'] });
  const topicList = $derived(game === 'miring' ? TILT_TOPICS : TOPICS);
  const selected = $derived(chosen[game]);
  let total = $state(10);
  function toggleTopic(id) {
    play('tap');
    chosen[game] = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
  }
  function chooseGame(id) {
    if (game === id) return;
    play('tap');
    game = id;
    sync();
  }

  // ---------- jalannya permainan ----------
  // lobby → ready (Soal ke-n) → open (tombol menyala) → answering → reveal → ready … → end
  let phase = $state('lobby');
  let round = $state(0);
  let q = $state(null);
  let openAt = 0; // waktu host saat tombol mulai boleh ditekan
  let buzzReady = $state(false); // untuk tampilan laptop
  let answering = $state(null); // pid yang sedang menjawab
  let result = $state(null); // { ok, by, text }
  let note = $state(''); // pesan singkat di laptop, mis. "Belum tepat!"
  const locked = new SvelteSet();
  // Miring Pilih: arah miring HP saat ini (-1 kiri, 0 tegak, 1 kanan) dan pilihan yang sudah dikunci
  const leans = new SvelteMap();
  const picks = new SvelteMap();
  const TILT_MS = 15000; // batas waktu menjawab setelah soal selesai dibacakan
  let tiltUntil = 0;
  let tiltSpan = $state(TILT_MS);
  let candidates = [];
  let timers = [];

  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  const clearTimers = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  const answerer = $derived(players.find((p) => p.pid === answering));
  const everyoneLocked = () => online.length > 0 && online.every((p) => locked.has(p.pid));
  const brief = (p) => (p ? { name: p.name, avatar: p.avatar } : null);

  const everyonePicked = () => online.length > 0 && online.every((p) => picks.has(p.pid));

  function viewFor(p) {
    const base = { t: 'view', stars: p.stars, round, total, game };
    switch (phase) {
      case 'lobby':
        return { ...base, screen: 'lobby', delay: p.delay };
      case 'ready':
        return { ...base, screen: 'ready' };
      case 'open':
        if (game === 'miring') return { ...base, screen: 'tilt', openAt: openAt + p.delay * 1000, until: tiltUntil, picked: picks.get(p.pid)?.side ?? null };
        if (locked.has(p.pid)) return { ...base, screen: 'locked' };
        return { ...base, screen: 'buzz', openAt: openAt + p.delay * 1000 };
      case 'answering':
        if (p.pid === answering) return { ...base, screen: 'answer', choices: q.choices };
        return { ...base, screen: 'other', by: brief(answerer) };
      case 'reveal':
        if (game === 'miring') {
          const side = picks.get(p.pid)?.side ?? null;
          return { ...base, screen: 'treveal', picked: side, mine: side === q.answer, answer: q.answer };
        }
        return { ...base, screen: 'reveal', ok: result.ok, mine: result.by?.pid === p.pid, by: brief(result.by), answer: q.answer };
      case 'end': {
        const rank = ranking.findIndex((r) => r.pid === p.pid) + 1;
        return { ...base, screen: 'end', rank, count: ranking.length };
      }
    }
  }
  const sync = () => players.forEach((p) => send(p, viewFor(p)));

  function start() {
    if (!selected.length || !online.length) return;
    newSession();
    players.forEach((p) => (p.stars = 0));
    round = 0;
    nextQuestion();
  }

  function nextQuestion() {
    clearTimers();
    if (round >= total) return finish();
    round++;
    const id = pick(selected);
    const topic = topicList.find((t) => t.id === id);
    q = topic.make();
    locked.clear();
    leans.clear();
    picks.clear();
    candidates = [];
    answering = null;
    result = null;
    note = '';
    buzzReady = false;
    phase = 'ready';
    sync();
    later(() => {
      phase = 'open';
      say(q.spoken);
      // beri waktu soal dibacakan dulu sebelum tombol menyala
      const readMs = Math.min(4500, Math.max(1200, q.spoken.length * 55));
      openAt = now() + readMs;
      // pemain dengan jeda tetap mendapat waktu menjawab yang sama panjang
      const tiltMs = TILT_MS + Math.max(0, ...online.map((p) => p.delay * 1000));
      tiltUntil = openAt + tiltMs;
      tiltSpan = tiltMs;
      later(() => {
        buzzReady = true;
        play('tap');
      }, readMs);
      if (game === 'miring') later(revealTilt, readMs + tiltMs);
      sync();
    }, 1300);
  }

  // ---------- Miring Pilih ----------
  function onLean(p, side) {
    if (game !== 'miring' || phase !== 'open' || picks.has(p.pid)) return;
    leans.set(p.pid, side === -1 || side === 1 ? side : 0);
  }

  function onPick(p, side, r) {
    if (game !== 'miring' || phase !== 'open' || r !== round || picks.has(p.pid)) return;
    if (side !== 0 && side !== 1) return;
    picks.set(p.pid, { side });
    leans.set(p.pid, side ? 1 : -1);
    play('pop');
    send(p, viewFor(p));
    if (everyonePicked()) later(revealTilt, 700);
  }

  function revealTilt() {
    if (phase !== 'open') return;
    clearTimers();
    const winners = players.filter((p) => picks.get(p.pid)?.side === q.answer);
    winners.forEach((p) => p.stars++);
    result = { ok: winners.length > 0, winners };
    phase = 'reveal';
    if (winners.length) {
      play('correct');
      confetti();
      speak(q.okSpoken ?? q.okText);
    } else speak(`Jawabannya yang ${q.answer ? 'kanan' : 'kiri'}.`);
    sync();
  }

  /** Posisi avatar pemain di bawah kedua pilihan: kiri, tengah (belum memilih), atau kanan. */
  const lanes = $derived.by(() => {
    const out = { [-1]: [], 0: [], 1: [] };
    for (const p of players) {
      if (!p.online && !picks.has(p.pid)) continue;
      const pk = picks.get(p.pid);
      const lean = pk ? (pk.side ? 1 : -1) : phase === 'reveal' ? 0 : (leans.get(p.pid) ?? 0);
      out[lean].push({ p, done: picks.has(p.pid), good: phase === 'reveal' && picks.get(p.pid)?.side === q?.answer });
    }
    return out;
  });

  function onBuzz(p, at) {
    if (phase !== 'open' || locked.has(p.pid) || !Number.isFinite(at)) return;
    const earliest = openAt + p.delay * 1000;
    if (at < earliest - 150) return; // ditekan sebelum menyala
    if (candidates.some((c) => c.pid === p.pid)) return;
    // pemain dengan sinyal lambat tetap dinilai menurut kapan tombolnya ditekan (jam sudah disinkronkan)
    candidates.push({ pid: p.pid, at: Math.min(Math.max(at, earliest), now()) });
    if (candidates.length === 1) later(decide, 250);
  }

  function decide() {
    if (phase !== 'open') return;
    const live = candidates.filter((c) => !locked.has(c.pid) && conns.has(c.pid));
    candidates = [];
    if (!live.length) return;
    live.sort((a, b) => a.at - b.at);
    answering = live[0].pid;
    phase = 'answering';
    note = '';
    play('pop');
    speak(`${answerer.name}!`);
    sync();
  }

  function onAnswer(p, value, r) {
    if (phase !== 'answering' || answering !== p.pid || r !== round) return;
    if (value === q.answer) {
      p.stars++;
      reveal(p);
    } else wrongAnswer(p, true);
  }

  function wrongAnswer(p, spoken) {
    locked.add(p.pid);
    answering = null;
    play('wrong');
    if (everyoneLocked()) return reveal(null);
    phase = 'open';
    note = `${p.avatar} ${p.name} belum tepat. Siapa lagi?`;
    if (spoken) speak('Belum tepat. Siapa lagi?');
    sync();
  }

  function reveal(by) {
    clearTimers();
    answering = null;
    result = { ok: !!by, by };
    phase = 'reveal';
    if (by) {
      play('correct');
      confetti();
      speak(q.okSpoken ?? q.okText);
    } else speak(`Jawabannya ${q.answerSpoken ?? q.answer}.`);
    sync();
  }

  const skip = () => (game === 'miring' ? revealTilt() : reveal(null));

  let ranking = $state([]);
  function finish() {
    clearTimers();
    ranking = [...players].sort((a, b) => b.stars - a.stars);
    phase = 'end';
    play('win');
    confetti();
    const top = ranking[0];
    if (top) say(ranking.length > 1 && ranking[1].stars === top.stars ? 'Seri! Hebat semuanya!' : `Juaranya ${top.name}! Hebat!`);
    sync();
  }

  function backToLobby() {
    clearTimers();
    phase = 'lobby';
    q = null;
    round = 0;
    sync();
  }

  function onkeydown(e) {
    if (phase === 'reveal' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      nextQuestion();
    }
  }

  onDestroy(() => {
    clearTimers();
    releaseWake();
    room.close();
  });
</script>

<svelte:window {onkeydown} />

{#if phase === 'lobby'}
  <section class="lobby">
    <div class="card join">
      <h2>📱 Scan untuk ikut</h2>
      {#if error}
        <p class="error">{error}</p>
      {:else if code}
        <div class="qr-box"><QrCode text={url} label="Kode QR untuk ikut bermain" /></div>
        <p class="code">Kode: <b>{code}</b></p>
        <p class="url">{url}</p>
      {:else}
        <p class="wait">Menyiapkan room…</p>
      {/if}
      {#if blocked}
        <p class="blocked">
          🚧 Ada HP yang menemukan room ini tapi tidak bisa tersambung. Jaringan ini kemungkinan memblokir koneksi antar perangkat
          (sering terjadi di Wi-Fi kantor, kampus, atau publik). Nyalakan <b>hotspot</b> dari salah satu HP, lalu sambungkan laptop dan
          semua HP ke hotspot itu.
        </p>
      {/if}
      <p class="tip">Laptop & HP perlu internet untuk tersambung. Paling cepat kalau semuanya memakai Wi-Fi yang sama.</p>
    </div>

    <div class="side">
      <div class="card">
        <h2>🎮 Pilih game</h2>
        <div class="games">
          {#each GAMES as g}
            <button class="game" class:on={game === g.id} onclick={() => chooseGame(g.id)} aria-pressed={game === g.id}>
              <span class="gicon">{g.icon}</span>
              <span><b>{g.title}</b><small>{g.desc}</small></span>
            </button>
          {/each}
        </div>
      </div>

      <div class="card">
        <h2>👫 Pemain <small>{online.length}</small></h2>
        {#if players.length}
          <ul class="players">
            {#each players as p (p.pid)}
              <li class:off={!p.online}>
                <span class="av">{p.avatar}</span>
                <span class="pname">{p.name}</span>
                <button class="delay" class:on={p.delay > 0} onclick={() => cycleDelay(p)} title="Jeda tombol untuk orang dewasa">
                  {p.delay ? `🐢 +${p.delay} dtk` : '⚡ tanpa jeda'}
                </button>
                <button class="x" onclick={() => removePlayer(p)} aria-label="Keluarkan {p.name}">✕</button>
              </li>
            {/each}
          </ul>
          <p class="tip">
            {game === 'miring'
              ? 'Ketuk ⚡ untuk memberi jeda pada pemain dewasa, supaya anak sempat berpikir tanpa melihat pilihan orang dewasa.'
              : 'Ketuk ⚡ untuk memberi jeda pada pemain dewasa, supaya anak punya kesempatan menekan duluan.'}
          </p>
        {:else}
          <p class="wait">Belum ada yang masuk. Scan kode QR dengan kamera HP.</p>
        {/if}
      </div>

      <div class="card">
        <h2>📚 Materi</h2>
        <div class="topics">
          {#each topicList as t (t.id)}
            <button class="topic" class:on={selected.includes(t.id)} onclick={() => toggleTopic(t.id)} aria-pressed={selected.includes(t.id)}>
              <span class="ticon">{t.icon}</span>
              <span><b>{t.title}</b><small>{t.desc}</small></span>
            </button>
          {/each}
        </div>
        <div class="count">
          <span>Jumlah soal</span>
          {#each [5, 10, 15] as n}
            <button class="pill" class:on={total === n} onclick={() => (total = n)}>{n}</button>
          {/each}
        </div>
      </div>

      <button class="btn start" style="--c:var(--ok)" disabled={!online.length || !selected.length} onclick={start}>
        ▶ Mulai!
      </button>
      {#if !online.length}<p class="tip center">Tombol Mulai menyala setelah ada pemain yang masuk.</p>{/if}
    </div>
  </section>
{:else}
  <div class="scores">
    {#each players as p (p.pid)}
      <span class="score" class:off={!p.online} class:active={answering === p.pid} class:out={locked.has(p.pid) && phase === 'open'}>
        <span class="av">{p.avatar}</span>
        <span class="pname">{p.name}</span>
        <b>⭐ {p.stars}</b>
      </span>
    {/each}
  </div>

  {#if phase === 'end'}
    <section class="card stage end">
      <div class="trophy">🏆</div>
      <h2>Selesai!</h2>
      <ol class="podium">
        {#each ranking as p, i (p.pid)}
          <li style="--d:{i * 0.15}s">
            <span class="medal">{['🥇', '🥈', '🥉'][i] ?? '🎖️'}</span>
            <span class="av">{p.avatar}</span>
            <span class="pname">{p.name}</span>
            <b>⭐ {p.stars}</b>
          </li>
        {/each}
      </ol>
      <div class="actions">
        <button class="btn" style="--c:var(--coral)" onclick={start}>🔁 Main lagi</button>
        <button class="btn light" onclick={backToLobby}>⚙️ Ganti materi</button>
      </div>
    </section>
  {:else}
    <p class="progress">Soal {round} dari {total}</p>
    <section class="card stage">
      {#if phase === 'ready'}
        <div class="splash">Soal ke-{round} <span>Siap-siap… 👀</span></div>
      {:else if q && game === 'miring'}
        <h2 class="ask">
          {q.text}
          {#if q.listen}<button class="listen small" onclick={() => speak(q.spoken)} aria-label="Dengar lagi">👂</button>{/if}
        </h2>
        {#if q.center}<div class="center-item">{q.center}</div>{/if}
        <div class="arena">
          {#each q.sides as s, i}
            <div
              class="pick-side"
              class:left={i === 0}
              class:right={i === 1}
              class:good={phase === 'reveal' && q.answer === i}
              class:bad={phase === 'reveal' && q.answer !== i}
            >
              <span class="arrow">{i === 0 ? '⬅️' : '➡️'}</span>
              <div class="pick-visual">
                {#if s.kind === 'emoji'}
                  <span class="pick-emoji" style="--s:{s.scale}">{s.emoji}</span>
                {:else if s.kind === 'herd'}
                  <Herd field={s.field} />
                {:else if s.kind === 'bar'}
                  <span class="pencil" style="--len:{s.len}%; --c:{s.color}"></span>
                {:else if s.kind === 'basket'}
                  <span class="pick-emoji" style="--s:0.8">{s.emoji}</span>
                {:else}
                  <span class="glyph">{s.text}</span>
                {/if}
              </div>
              {#if s.label && (q.showLabels || phase === 'reveal')}<span class="pick-label">{s.label}</span>{/if}
            </div>
          {/each}
        </div>
        <div class="lanes">
          {#each [-1, 0, 1] as lane}
            <div class="lane">
              {#each lanes[lane] as { p, done, good } (p.pid)}
                <span class="chip" class:done class:good class:wait={lane === 0 && phase !== 'reveal'}>
                  <span class="av">{p.avatar}</span>{p.name}{#if good} ⭐{/if}
                </span>
              {/each}
            </div>
          {/each}
        </div>
        {#if phase === 'reveal'}
          <p class="status go">
            {result.ok ? `${result.winners.map((p) => `${p.avatar} ${p.name}`).join(', ')} benar! ⭐` : `Jawabannya yang ${q.answer ? 'kanan ➡️' : '⬅️ kiri'}`}
          </p>
        {:else}
          <p class="status" class:go={buzzReady}>
            {#if buzzReady}
              📱 Miringkan HP-mu! <span class="timer" style="--ms:{tiltSpan}ms"></span>
            {:else}
              🤫 Dengarkan dulu…
            {/if}
          </p>
        {/if}
      {:else if q}
        <h2 class="ask">{q.text}</h2>
        <div class="visual">
          {#if q.show.kind === 'herd'}
            <Herd field={q.show.field} />
          {:else if q.show.kind === 'objop'}
            <div class="objop">
              <Herd field={q.show.first} />
              {#if q.show.add}
                <span class="op">➕</span>
                <Herd field={q.show.second} />
              {:else}
                <span class="gone"><Herd field={q.show.second} /><span class="bye">👋 pergi</span></span>
              {/if}
            </div>
          {:else if q.show.kind === 'word'}
            <div class="emoji">{q.show.emoji}</div>
          {:else}
            <button class="listen" onclick={() => speak(q.spoken)} aria-label="Dengar lagi">👂</button>
          {/if}
        </div>

        {#if phase === 'reveal'}
          <div class="result" class:ok={result.ok}>
            <span class="answer">{q.answer}</span>
            {#if result.ok}
              <p>{result.by.avatar} <b>{result.by.name}</b> benar! ⭐</p>
            {:else}
              <p>Jawabannya <b>{q.answer}</b></p>
            {/if}
          </div>
        {:else if phase === 'answering' && answerer}
          <div class="turn">
            <span class="big-av">{answerer.avatar}</span>
            <p><b>{answerer.name}</b> menjawab…</p>
          </div>
        {:else}
          <p class="status" class:go={buzzReady}>{note || (buzzReady ? '🔔 Tekan tombol di HP-mu!' : '🤫 Dengarkan dulu…')}</p>
        {/if}
      {/if}
    </section>

    <div class="controls">
      {#if q && phase !== 'ready'}
        <button class="btn light small" onclick={() => speak(q.spoken)}>🔊 Ulangi soal</button>
      {/if}
      {#if phase === 'reveal'}
        <button class="btn" style="--c:var(--ok)" onclick={nextQuestion}>{round < total ? 'Soal berikutnya ➜' : 'Lihat hasil 🏁'}</button>
      {:else if phase === 'open' || phase === 'answering'}
        <button class="btn light small" onclick={skip}>⏭ Lewati</button>
      {/if}
      <button class="btn light small" onclick={finish}>⏹ Selesai</button>
    </div>
  {/if}
{/if}

<style>
  .card {
    background: var(--card);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 18px 20px;
  }

  h2 {
    font-size: 1.35rem;
    font-weight: 600;
    margin-bottom: 12px;
  }

  h2 small {
    display: inline-grid;
    place-items: center;
    min-width: 30px;
    height: 30px;
    margin-left: 6px;
    border-radius: 999px;
    background: var(--sun);
    color: var(--on-sun);
    font-size: 1rem;
  }

  .lobby {
    display: grid;
    grid-template-columns: minmax(0, 340px) minmax(0, 1fr);
    gap: 16px;
    align-items: start;
  }

  .join {
    text-align: center;
    position: sticky;
    top: 12px;
  }

  .qr-box {
    max-width: 280px;
    margin: 0 auto;
    padding: 10px;
    border-radius: 20px;
    background: #fff;
    border: 4px solid var(--sun);
  }

  .code {
    margin-top: 12px;
    font-size: 1.3rem;
  }

  .code b {
    letter-spacing: 0.15em;
    color: var(--grape);
    font-size: 1.7rem;
  }

  .url {
    color: var(--muted);
    font-size: 0.85rem;
    word-break: break-all;
  }

  .tip {
    margin-top: 10px;
    color: var(--muted);
    font-size: 0.9rem;
    line-height: 1.35;
  }

  .center {
    text-align: center;
  }

  .wait {
    color: var(--muted);
    padding: 10px 0;
  }

  .error {
    color: var(--bad);
    font-weight: 500;
  }

  .blocked {
    background: #fff4e0;
    border-radius: 12px;
    padding: 10px 12px;
    font-size: 0.92rem;
    text-align: left;
    margin: 8px 0 0;
  }

  .side {
    display: grid;
    gap: 16px;
  }

  .players {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 8px;
  }

  .players li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 10px;
    border-radius: 16px;
    background: var(--bg);
    animation: pop 0.3s ease-out;
  }

  .players li.off,
  .score.off {
    opacity: 0.45;
  }

  .av {
    font-size: 1.8rem;
    line-height: 1;
  }

  .pname {
    flex: 1;
    font-weight: 600;
    font-size: 1.15rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .delay {
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--card);
    color: var(--muted);
    font-size: 0.9rem;
    box-shadow: 0 2px 0 var(--line);
  }

  .delay.on {
    background: var(--soft-sun);
    color: var(--ink);
  }

  .x {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    color: var(--muted);
  }

  .topics {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: 8px;
  }

  .topic {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 16px;
    border: 3px solid var(--line);
    text-align: left;
    line-height: 1.2;
  }

  .topic small {
    display: block;
    color: var(--muted);
  }

  .topic.on {
    border-color: var(--ok);
    background: var(--ok-soft);
  }

  .ticon {
    font-size: 1.7rem;
  }

  .games {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 10px;
  }

  .game {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-radius: 18px;
    border: 3px solid var(--line);
    text-align: left;
    line-height: 1.25;
  }

  .game small {
    display: block;
    color: var(--muted);
  }

  .game b {
    font-size: 1.15rem;
  }

  .game.on {
    border-color: var(--coral);
    background: var(--soft-sun);
  }

  .gicon {
    font-size: 2.2rem;
  }

  .count {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 14px;
    font-weight: 500;
  }

  .count span {
    margin-right: 4px;
  }

  .pill {
    min-width: 48px;
    padding: 6px 12px;
    border-radius: 999px;
    border: 3px solid var(--line);
    font-weight: 600;
  }

  .pill.on {
    border-color: var(--grape);
    background: var(--grape);
    color: #fff;
  }

  .start {
    font-size: 1.6rem;
    padding: 0.6em 1em;
  }

  /* ---------- saat bermain ---------- */
  .scores {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-bottom: 12px;
  }

  .score {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 14px 6px 8px;
    border-radius: 999px;
    background: var(--card);
    box-shadow: var(--shadow);
    border: 3px solid transparent;
    font-size: 1.1rem;
    transition: transform 0.2s;
  }

  .score .pname {
    flex: none;
  }

  .score.active {
    border-color: var(--sun);
    transform: scale(1.12);
  }

  .score.out {
    opacity: 0.5;
  }

  .progress {
    text-align: center;
    color: var(--muted);
    font-weight: 500;
    margin-bottom: 8px;
  }

  .stage {
    min-height: 420px;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 18px;
    text-align: center;
    padding: 28px 20px;
  }

  .splash {
    font-size: clamp(2.5rem, 7vw, 4rem);
    font-weight: 700;
    color: var(--grape);
    animation: pop 0.4s ease-out;
  }

  .splash span {
    display: block;
    font-size: 0.45em;
    color: var(--muted);
    font-weight: 500;
  }

  .ask {
    font-size: clamp(1.6rem, 3.6vw, 2.4rem);
    margin: 0;
    max-width: 30ch;
  }

  .visual {
    display: grid;
    place-items: center;
    max-width: 760px;
  }

  .visual :global(.herd) {
    gap: 8px;
  }

  .visual :global(.herd .animal) {
    font-size: clamp(3rem, 7vw, 4.6rem);
  }

  .objop {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 16px;
  }

  .op {
    font-size: 3rem;
  }

  .gone {
    display: grid;
    justify-items: center;
    opacity: 0.4;
    filter: grayscale(0.6);
  }

  .bye {
    font-weight: 600;
  }

  .emoji {
    font-size: clamp(6rem, 16vw, 9rem);
    line-height: 1;
    animation: pop 0.4s ease-out;
  }

  .listen {
    font-size: 6rem;
    line-height: 1;
    animation: bob 1.6s ease-in-out infinite;
  }

  .status {
    font-size: 1.6rem;
    font-weight: 600;
    color: var(--muted);
  }

  .status.go {
    color: var(--coral);
    animation: pop 0.35s ease-out;
  }

  .turn {
    display: flex;
    align-items: center;
    gap: 14px;
    font-size: 1.8rem;
    animation: pop 0.35s ease-out;
  }

  .big-av {
    font-size: 4rem;
    line-height: 1;
    animation: bob 1s ease-in-out infinite;
  }

  .result {
    display: grid;
    justify-items: center;
    gap: 6px;
    font-size: 1.6rem;
    animation: pop 0.4s ease-out;
  }

  .answer {
    display: grid;
    place-items: center;
    min-width: 110px;
    height: 110px;
    padding: 0 20px;
    border-radius: 28px;
    background: var(--sky);
    color: #fff;
    font-size: 4rem;
    font-weight: 700;
  }

  .result.ok .answer {
    background: var(--ok);
  }

  /* ---------- Miring Pilih ---------- */
  .listen.small {
    font-size: 2.2rem;
    vertical-align: middle;
    margin-left: 6px;
  }

  .center-item {
    font-size: clamp(5rem, 12vw, 7rem);
    line-height: 1;
    animation: pop 0.4s ease-out;
  }

  .arena {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 18px;
    width: min(100%, 860px);
  }

  .pick-side {
    --c: var(--sky);
    position: relative;
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 8px;
    min-height: 230px;
    padding: 18px 14px;
    border-radius: 28px;
    border: 6px solid var(--c);
    background: color-mix(in srgb, var(--c) 12%, var(--card));
    transition:
      transform 0.3s,
      opacity 0.3s,
      box-shadow 0.3s;
    animation: pop 0.35s ease-out backwards;
  }

  .pick-side.right {
    --c: var(--orange);
    animation-delay: 0.08s;
  }

  .pick-side.good {
    transform: scale(1.05);
    box-shadow: 0 0 0 8px var(--ok);
  }

  .pick-side.bad {
    opacity: 0.35;
    filter: grayscale(0.5);
  }

  .arrow {
    position: absolute;
    top: 10px;
    font-size: 1.8rem;
  }

  .left .arrow {
    left: 14px;
  }

  .right .arrow {
    right: 14px;
  }

  .pick-visual {
    display: grid;
    place-items: center;
    min-height: 150px;
    width: 100%;
  }

  .pick-visual :global(.herd .animal) {
    font-size: clamp(2.2rem, 4.5vw, 3.2rem);
  }

  .pick-emoji {
    font-size: calc(clamp(6rem, 13vw, 9rem) * var(--s));
    line-height: 1;
  }

  .pencil {
    position: relative;
    display: block;
    justify-self: start;
    width: var(--len);
    height: 34px;
    margin-right: 30px;
    border-radius: 8px 0 0 8px;
    background: var(--c);
    box-shadow: inset 0 -8px 0 rgba(0, 0, 0, 0.15);
  }

  .pencil::after {
    content: '';
    position: absolute;
    left: 100%;
    top: 0;
    border-left: 30px solid #f2c48d;
    border-top: 17px solid transparent;
    border-bottom: 17px solid transparent;
  }

  .glyph {
    font-size: clamp(5rem, 12vw, 8rem);
    font-weight: 700;
    line-height: 1;
    color: var(--c);
  }

  .pick-label {
    font-size: 1.4rem;
    font-weight: 600;
    text-transform: capitalize;
  }

  .lanes {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 12px;
    width: min(100%, 860px);
    min-height: 52px;
  }

  .lane {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-content: start;
    gap: 8px;
    min-width: 120px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px 4px 6px;
    border-radius: 999px;
    background: var(--card);
    box-shadow: var(--shadow);
    border: 3px solid transparent;
    font-weight: 600;
    animation: pop 0.25s ease-out;
  }

  .chip .av {
    font-size: 1.6rem;
  }

  .chip.wait {
    opacity: 0.6;
  }

  .chip.done {
    border-color: var(--grape);
  }

  .chip.good {
    border-color: var(--ok);
    background: var(--ok-soft);
  }

  .timer {
    display: block;
    width: min(60vw, 360px);
    height: 10px;
    margin: 10px auto 0;
    border-radius: 999px;
    background: var(--coral);
    transform-origin: left;
    animation: shrink var(--ms) linear forwards;
  }

  @keyframes shrink {
    to {
      transform: scaleX(0);
    }
  }

  .controls {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 16px;
  }

  .end h2 {
    font-size: 2.4rem;
    color: var(--grape);
    margin: 0;
  }

  .trophy {
    font-size: 5rem;
    line-height: 1;
    animation: bob 1.6s ease-in-out infinite;
  }

  .podium {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 8px;
    min-width: min(100%, 380px);
  }

  .podium li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 16px;
    border-radius: 18px;
    background: var(--bg);
    font-size: 1.3rem;
    animation: pop 0.4s ease-out backwards;
    animation-delay: var(--d);
  }

  .podium li:first-child {
    background: var(--soft-sun);
    font-size: 1.5rem;
  }

  .medal {
    font-size: 1.8rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 12px;
  }

  @media (max-width: 760px) {
    .lobby {
      grid-template-columns: 1fr;
    }

    .join {
      position: static;
    }
  }
</style>
