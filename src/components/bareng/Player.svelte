<script>
  import { onDestroy, onMount, untrack } from 'svelte';
  import { joinRoom, ClockSync, keepAwake, cleanCode, AVATARS } from '../../lib/bareng/net.js';
  import { play } from '../../lib/sound.js';

  let props = $props();
  const KEY = 'jb-bareng-me';

  let code = $state(cleanCode(untrack(() => props.code)));
  let codeInput = $state('');
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) ?? {};
    } catch {
      return {};
    }
  })();
  const pid = saved.pid ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  let name = $state(saved.name ?? '');
  let avatar = $state(saved.avatar ?? AVATARS[Math.floor(Math.random() * AVATARS.length)]);

  // form → connecting → playing (+ lost / notfound / blocked / network)
  let status = $state('form');
  let view = $state({ screen: 'lobby', stars: 0 });
  let link = null;
  let pinger = null;
  let releaseWake = null;
  const clock = new ClockSync();

  function join(e) {
    e?.preventDefault();
    if (!name.trim() || !code) return;
    localStorage.setItem(KEY, JSON.stringify({ pid, name: name.trim(), avatar }));
    status = 'connecting';
    releaseWake ??= keepAwake();
    link = joinRoom(code, {
      onOpen: () => {
        status = 'playing';
        link.send({ t: 'hello', pid, name: name.trim(), avatar });
        // beberapa ping cepat di awal, lalu sesekali, untuk menyamakan jam dengan laptop
        clearInterval(pinger);
        let n = 0;
        pinger = setInterval(() => {
          clock.ping(link.send);
          if (++n === 8) {
            clearInterval(pinger);
            pinger = setInterval(() => clock.ping(link.send), 4000);
          }
        }, 150);
      },
      onData: (d) => {
        if (d?.t === 'pong') clock.pong(d);
        else if (d?.t === 'view') show(d);
      },
      onClose: () => (status = 'lost'),
      onError: (kind) => {
        if (status !== 'playing') status = kind;
      },
    });
  }

  function useCode(e) {
    e.preventDefault();
    const c = cleanCode(codeInput);
    if (c.length < 4) return;
    code = c;
    history.replaceState(null, '', `#/ikut/${c}`);
  }

  function leave() {
    link?.close();
    link = null;
    clearInterval(pinger);
    status = 'form';
  }

  // ---------- layar dari laptop ----------
  let pressed = $state(false);
  let ready = $state(false);
  let picked = $state(null);
  let readyTimer = null;

  function show(d) {
    const prev = view;
    const changed = d.screen !== prev.screen || d.round !== prev.round;
    view = d;
    if (!changed) {
      if (d.screen === 'buzz' || (d.screen === 'tilt' && d.picked === null)) armBuzzer(d.openAt);
      return;
    }
    pressed = false;
    picked = null;
    clearTimeout(readyTimer);
    ready = false;
    resetHold();
    sentLean = 0;
    if (d.screen === 'buzz' || d.screen === 'tilt') armBuzzer(d.openAt);
    if (d.screen === 'treveal') {
      if (d.mine) {
        play('correct');
        buzz([60, 60, 60]);
      } else play('wrong');
    }
    else if (d.screen === 'answer') buzz(120);
    else if (d.screen === 'reveal' && d.mine) {
      play('correct');
      buzz([60, 60, 60]);
    } else if (d.screen === 'locked') play('wrong');
  }

  /** Tombol menyala tepat pada waktu laptop (jam sudah disinkronkan). */
  function armBuzzer(openAt) {
    clearTimeout(readyTimer);
    const wait = openAt - clock.hostNow();
    if (wait <= 0) ready = true;
    else {
      ready = false;
      readyTimer = setTimeout(() => {
        ready = true;
        buzz(30);
      }, wait);
    }
  }

  const buzz = (pattern) => navigator.vibrate?.(pattern);

  function press(e) {
    e.preventDefault();
    if (view.screen !== 'buzz' || pressed) return;
    if (!ready) {
      play('tap');
      return;
    }
    pressed = true;
    link?.send({ t: 'buzz', at: clock.hostNow() });
    play('pop');
    buzz(50);
  }

  function answer(value) {
    if (picked !== null) return;
    picked = value;
    play('tap');
    link?.send({ t: 'answer', value, round: view.round });
  }

  // ---------- Miring Pilih: sensor miring ----------
  // needs: iPhone perlu izin dulu · on: sensor mengirim data · off: belum ada data (pakai ketukan)
  let motion = $state(typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function' ? 'needs' : 'off');
  let roll = $state(0); // derajat; positif = sisi kanan HP turun
  let lean = $state(0); // -1 kiri · 0 tegak · 1 kanan
  let hold = $state(0); // 0..1, lamanya HP ditahan miring sebelum pilihan dikunci
  let sentLean = 0;
  let holdStart = 0;
  let holdFrame = 0;
  const ENTER = 20;
  const EXIT = 10;
  const HOLD_MS = 650;

  /**
   * Sudut miring kiri/kanan terhadap layar, dari arah gravitasi. Rumus ini tetap benar
   * baik HP dipegang tegak, agak rebah, maupun diletakkan mendatar.
   */
  function screenRoll(e) {
    if (e.beta == null || e.gamma == null) return null;
    const r = Math.PI / 180;
    const gx = Math.sin(e.gamma * r) * Math.cos(e.beta * r); // gravitasi ke arah kanan HP
    const gy = -Math.sin(e.beta * r); // gravitasi ke arah atas HP
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    const g = angle === 90 ? gy : angle === 270 || angle === -90 ? -gy : angle === 180 ? -gx : gx;
    return Math.asin(Math.max(-1, Math.min(1, g))) / r;
  }

  function onOrient(e) {
    const t = screenRoll(e);
    if (t == null) return;
    motion = 'on';
    roll = t;
    let next = lean;
    if (lean === 0) next = t <= -ENTER ? -1 : t >= ENTER ? 1 : 0;
    else if (Math.abs(t) < EXIT || Math.sign(t) !== lean) next = 0;
    if (next !== lean) setLean(next);
  }

  const canPick = () => view.screen === 'tilt' && ready && picked === null && view.picked === null;

  function setLean(next) {
    lean = next;
    resetHold();
    if (!canPick()) return;
    if (next !== sentLean) {
      sentLean = next;
      link?.send({ t: 'lean', side: next });
    }
    if (next) {
      play('tap');
      buzz(15);
      holdStart = performance.now();
      const step = () => {
        hold = Math.min(1, (performance.now() - holdStart) / HOLD_MS);
        if (hold >= 1) choose(next === 1 ? 1 : 0);
        else holdFrame = requestAnimationFrame(step);
      };
      holdFrame = requestAnimationFrame(step);
    }
  }

  function resetHold() {
    cancelAnimationFrame(holdFrame);
    hold = 0;
  }

  /** Kunci pilihan: dari menahan HP miring, atau dari mengetuk salah satu sisi. */
  function choose(side) {
    resetHold();
    if (!canPick()) {
      if (view.screen === 'tilt' && !ready) play('tap');
      return;
    }
    picked = side;
    link?.send({ t: 'pick', side, round: view.round });
    play('pop');
    buzz([40, 40, 80]);
  }

  async function askMotion() {
    try {
      const res = await DeviceOrientationEvent.requestPermission();
      motion = res === 'granted' ? 'off' : 'denied';
    } catch {
      motion = 'denied';
    }
  }

  // sisi yang sedang dimiringkan ikut terkirim begitu jawaban boleh dipilih
  $effect(() => {
    if (ready && view.screen === 'tilt') untrack(() => setLean(lean));
  });

  onMount(() => {
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  });

  onDestroy(() => {
    resetHold();
    link?.close();
    clearInterval(pinger);
    clearTimeout(readyTimer);
    releaseWake?.();
  });
</script>

{#if !code}
  <form class="card form" onsubmit={useCode}>
    <h2>🔑 Masukkan kode</h2>
    <p class="muted">Kodenya ada di layar laptop, di bawah kode QR.</p>
    <input class="code-in" bind:value={codeInput} maxlength="6" autocomplete="off" autocapitalize="characters" placeholder="ABCD" />
    <button class="btn" style="--c:var(--ok)" disabled={cleanCode(codeInput).length < 4}>Lanjut ➜</button>
  </form>
{:else if status === 'form'}
  <form class="card form" onsubmit={join}>
    <h2>👋 Siapa namamu?</h2>
    <input class="name-in" bind:value={name} maxlength="14" placeholder="Nama" autocomplete="nickname" />
    <p class="muted">Pilih hewanmu:</p>
    <div class="avatars">
      {#each AVATARS as a}
        <button type="button" class="avatar" class:on={a === avatar} onclick={() => (avatar = a)} aria-label="Pilih {a}">{a}</button>
      {/each}
    </div>
    <button class="btn big" style="--c:var(--ok)" disabled={!name.trim()}>Ikut main! 🎉</button>
    <p class="muted small">Room <b>{code}</b></p>
  </form>
{:else if status !== 'playing'}
  <div class="card msg-card">
    {#if status === 'connecting'}
      <div class="spin">🔄</div>
      <p>Menyambung ke laptop…</p>
    {:else if status === 'lost'}
      <div class="spin">📶</div>
      <p>Sambungan terputus. Menyambung ulang…</p>
    {:else if status === 'notfound'}
      <div class="big-emoji">🔍</div>
      <p>Room <b>{code}</b> belum ditemukan. Pastikan halaman Main Bareng di laptop masih terbuka. Mencoba lagi…</p>
    {:else if status === 'blocked'}
      <div class="big-emoji">🚧</div>
      <p>Room ketemu, tapi HP tidak bisa tersambung langsung ke laptop. Jaringan ini kemungkinan memblokir koneksi antar perangkat (sering terjadi di Wi-Fi kantor, kampus, atau publik).</p>
      <p class="muted small">Coba nyalakan <b>hotspot</b> dari salah satu HP, lalu sambungkan laptop dan semua HP ke hotspot itu. Masih terus mencoba…</p>
    {:else if status === 'browser'}
      <div class="big-emoji">😕</div>
      <p>Browser ini belum mendukung Main Bareng. Coba buka dengan Chrome atau Safari terbaru.</p>
    {:else}
      <div class="big-emoji">📡</div>
      <p>Tidak bisa tersambung. Pastikan HP tersambung ke internet.</p>
    {/if}
    <button class="btn light small" onclick={leave}>← Kembali</button>
  </div>
{:else}
  <div class="me">
    <span class="av">{avatar}</span>
    <span class="pname">{name}</span>
    <b>⭐ {view.stars ?? 0}</b>
  </div>

  {#if view.screen === 'lobby'}
    <div class="card msg-card">
      <div class="big-emoji bob">{avatar}</div>
      <p><b>Kamu sudah masuk!</b></p>
      <p class="muted">Tunggu permainan dimulai dari laptop, ya.</p>
      {#if view.game === 'miring'}
        <div class="practice">
          <p><b>📱 Miring Pilih</b></p>
          <p class="muted small">Pegang HP, lalu miringkan ke kiri atau kanan untuk memilih.</p>
          {#if motion === 'needs'}
            <button class="btn small" style="--c:var(--grape)" onclick={askMotion}>Nyalakan sensor miring</button>
          {:else if motion === 'on'}
            <div class="tilt-demo">
              <span class:on={lean === -1}>⬅️</span>
              <span class="phone" style="transform: rotate({Math.max(-45, Math.min(45, roll))}deg)">📱</span>
              <span class:on={lean === 1}>➡️</span>
            </div>
            <p class="muted small">Coba miringkan sekarang!</p>
          {:else}
            <p class="muted small">Sensor miring tidak tersedia, jadi cukup ketuk sisi kiri atau kanan.</p>
          {/if}
        </div>
      {/if}
      {#if view.delay}<p class="muted small">🐢 Pilihanmu menyala {view.delay} detik lebih lambat.</p>{/if}
      <button class="btn light small" onclick={leave}>Ganti nama</button>
    </div>
  {:else if view.screen === 'ready'}
    <div class="card msg-card">
      <div class="big-emoji">👀</div>
      <p><b>Soal ke-{view.round}</b></p>
      <p class="muted">Lihat ke layar laptop!</p>
    </div>
  {:else if view.screen === 'buzz'}
    <div class="buzz-wrap">
      <button class="buzzer" class:ready class:pressed onpointerdown={press} oncontextmenu={(e) => e.preventDefault()}>
        {#if pressed}⏳{:else if ready}🔔{:else}🤫{/if}
      </button>
      <p class="hint-text">{pressed ? 'Tunggu…' : ready ? 'Tekan!' : 'Dengarkan soalnya dulu…'}</p>
    </div>
  {:else if view.screen === 'tilt'}
    {@const mine = picked ?? view.picked}
    <div class="tilt" class:live={ready && mine === null}>
      <p class="hint-text">
        {mine !== null ? 'Sip! Tunggu yang lain…' : ready ? 'Miringkan HP ke pilihanmu!' : 'Dengarkan soalnya dulu…'}
      </p>
      <div class="halves">
        {#each [0, 1] as side}
          {@const leaning = mine === null && lean === (side ? 1 : -1)}
          <button
            class="half"
            class:right={side === 1}
            class:leaning
            class:chosen={mine === side}
            class:dim={mine !== null && mine !== side}
            style="--p:{leaning ? hold : mine === side ? 1 : 0}"
            onclick={() => choose(side)}
          >
            <span class="half-arrow">{side ? '➡️' : '⬅️'}</span>
            <span class="half-label">{side ? 'Kanan' : 'Kiri'}</span>
            {#if mine === side}<span class="check">✔</span>{/if}
          </button>
        {/each}
      </div>
      {#if motion === 'needs'}
        <button class="btn small" style="--c:var(--grape)" onclick={askMotion}>Nyalakan sensor miring</button>
      {:else if motion !== 'on'}
        <p class="muted small center">Ketuk sisi kiri atau kanan.</p>
      {:else if mine === null}
        <p class="muted small center">Tahan miringnya sebentar sampai penuh.</p>
      {/if}
    </div>
  {:else if view.screen === 'treveal'}
    <div class="card msg-card" class:win={view.mine}>
      {#if view.mine}
        <div class="big-emoji pop">🌟</div>
        <p class="yay">Benar! Kamu dapat bintang!</p>
      {:else}
        <div class="big-emoji">{view.picked === null ? '⏰' : '💡'}</div>
        {#if view.picked === null}<p><b>Waktunya habis.</b></p>{/if}
        <p>Jawabannya yang <b class="ans" style:color={view.answer ? 'var(--orange)' : 'var(--sky)'}>{view.answer ? 'kanan ➡️' : '⬅️ kiri'}</b></p>
      {/if}
    </div>
  {:else if view.screen === 'answer'}
    <p class="turn-text">Giliranmu menjawab! 🎯</p>
    <div class="choices" class:wide={view.choices.some((c) => c.length > 2)}>
      {#each view.choices as c}
        <button class="choice" class:picked={picked === c} disabled={picked !== null} onclick={() => answer(c)}>{c}</button>
      {/each}
    </div>
  {:else if view.screen === 'other'}
    <div class="card msg-card">
      <div class="big-emoji bob">{view.by?.avatar}</div>
      <p><b>{view.by?.name}</b> sedang menjawab…</p>
    </div>
  {:else if view.screen === 'locked'}
    <div class="card msg-card">
      <div class="big-emoji">😅</div>
      <p><b>Belum tepat.</b></p>
      <p class="muted">Tunggu soal berikutnya, ya!</p>
    </div>
  {:else if view.screen === 'reveal'}
    <div class="card msg-card" class:win={view.mine}>
      {#if view.mine}
        <div class="big-emoji pop">🌟</div>
        <p class="yay">Benar! Kamu dapat bintang!</p>
      {:else if view.ok}
        <div class="big-emoji">{view.by?.avatar}</div>
        <p><b>{view.by?.name}</b> benar!</p>
        <p class="muted">Jawabannya <b>{view.answer}</b></p>
      {:else}
        <div class="big-emoji">💡</div>
        <p>Jawabannya <b class="ans">{view.answer}</b></p>
      {/if}
    </div>
  {:else if view.screen === 'end'}
    <div class="card msg-card">
      <div class="big-emoji pop">{['🥇', '🥈', '🥉'][view.rank - 1] ?? '🎖️'}</div>
      <p class="yay">Selesai!</p>
      <p>Kamu dapat <b>⭐ {view.stars}</b>{view.count > 1 ? `, juara ${view.rank}` : ''}.</p>
      <p class="muted">Tunggu permainan berikutnya dari laptop.</p>
    </div>
  {/if}
{/if}

<style>
  .card {
    background: var(--card);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 22px 20px;
    max-width: 480px;
    margin: 0 auto;
  }

  .form {
    display: grid;
    gap: 14px;
    justify-items: center;
    text-align: center;
  }

  h2 {
    font-size: 1.6rem;
    font-weight: 600;
  }

  .muted {
    color: var(--muted);
  }

  .small {
    font-size: 0.9rem;
  }

  input {
    width: 100%;
    max-width: 320px;
    padding: 12px 16px;
    border-radius: 18px;
    border: 3px solid var(--line);
    background: var(--bg);
    color: var(--ink);
    font: inherit;
    font-size: 1.5rem;
    text-align: center;
  }

  input:focus {
    outline: none;
    border-color: var(--sun);
  }

  .code-in {
    letter-spacing: 0.3em;
    text-transform: uppercase;
    font-weight: 700;
  }

  .avatars {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 6px;
    width: 100%;
    max-width: 360px;
  }

  .avatar {
    aspect-ratio: 1;
    border-radius: 16px;
    border: 3px solid transparent;
    font-size: 1.9rem;
    line-height: 1;
  }

  .avatar.on {
    border-color: var(--sun);
    background: var(--active-bg);
    transform: scale(1.08);
  }

  .btn.big {
    font-size: 1.5rem;
  }

  .msg-card {
    display: grid;
    gap: 8px;
    justify-items: center;
    text-align: center;
    font-size: 1.25rem;
  }

  .msg-card.win {
    background: var(--ok-soft);
  }

  .big-emoji,
  .spin {
    font-size: 5rem;
    line-height: 1.1;
  }

  .spin {
    animation: spin 1.4s linear infinite;
  }

  .bob {
    animation: bob 1.4s ease-in-out infinite;
  }

  .pop {
    animation: pop 0.45s ease-out;
  }

  .yay {
    font-size: 1.7rem;
    font-weight: 700;
    color: var(--ok);
  }

  .ans {
    font-size: 2rem;
    color: var(--sky);
  }

  .me {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    margin-bottom: 14px;
    font-size: 1.2rem;
  }

  .me .av {
    font-size: 2rem;
    line-height: 1;
  }

  .me .pname {
    font-weight: 600;
  }

  /* ---------- tombol buzzer raksasa ---------- */
  .buzz-wrap {
    display: grid;
    justify-items: center;
    gap: 14px;
    padding-top: 8px;
  }

  .buzzer {
    width: min(78vw, 46vh, 340px);
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--line);
    color: #fff;
    font-size: min(28vw, 7rem);
    line-height: 1;
    box-shadow: 0 14px 0 rgba(0, 0, 0, 0.18);
    transition:
      background 0.15s,
      transform 0.08s,
      box-shadow 0.08s;
    touch-action: none;
    -webkit-touch-callout: none;
  }

  .buzzer.ready {
    background: radial-gradient(circle at 35% 30%, #ff8a6b, var(--coral) 55%, #c9431f);
    animation: pulse 1s ease-in-out infinite;
  }

  .buzzer.ready:active,
  .buzzer.pressed {
    transform: translateY(10px);
    box-shadow: 0 4px 0 rgba(0, 0, 0, 0.18);
  }

  .buzzer.pressed {
    background: var(--sun);
    animation: none;
  }

  .hint-text {
    font-size: 1.5rem;
    font-weight: 600;
    color: var(--muted);
  }

  .turn-text {
    text-align: center;
    font-size: 1.5rem;
    font-weight: 700;
    color: var(--coral);
    margin-bottom: 14px;
    animation: pop 0.35s ease-out;
  }

  .choices {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 12px;
    max-width: 480px;
    margin: 0 auto;
  }

  .choice {
    min-height: min(30vw, 150px);
    border-radius: var(--radius);
    background: var(--sky);
    color: #fff;
    font-size: clamp(2.6rem, 14vw, 4rem);
    font-weight: 700;
    line-height: 1;
    box-shadow: 0 7px 0 rgba(0, 0, 0, 0.2);
    animation: pop 0.3s ease-out backwards;
  }

  .choice:nth-child(2) {
    background: var(--grape);
    animation-delay: 0.05s;
  }

  .choice:nth-child(3) {
    background: var(--pink);
    animation-delay: 0.1s;
  }

  .choice:nth-child(4) {
    background: var(--orange);
    animation-delay: 0.15s;
  }

  .choice:active:not(:disabled) {
    transform: translateY(6px);
    box-shadow: 0 1px 0 rgba(0, 0, 0, 0.2);
  }

  .choice:disabled:not(.picked) {
    opacity: 0.35;
  }

  .choice.picked {
    outline: 6px solid var(--sun);
  }

  /* ---------- Miring Pilih ---------- */
  .center {
    text-align: center;
  }

  .practice {
    display: grid;
    gap: 6px;
    justify-items: center;
    margin-top: 6px;
    padding: 12px;
    border-radius: 18px;
    background: var(--bg);
    width: 100%;
  }

  .tilt-demo {
    display: flex;
    align-items: center;
    gap: 18px;
    font-size: 2.2rem;
  }

  .tilt-demo span {
    opacity: 0.3;
    transition: opacity 0.15s, transform 0.15s;
  }

  .tilt-demo span.on {
    opacity: 1;
    transform: scale(1.3);
  }

  .tilt-demo .phone {
    opacity: 1;
    font-size: 3.4rem;
    transition: none;
  }

  .tilt {
    display: grid;
    gap: 14px;
    justify-items: center;
    max-width: 520px;
    margin: 0 auto;
  }

  .halves {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    width: 100%;
  }

  .half {
    --c: var(--sky);
    position: relative;
    display: grid;
    place-items: center;
    align-content: center;
    gap: 6px;
    min-height: min(56vh, 420px);
    border-radius: var(--radius);
    border: 6px solid var(--c);
    color: var(--ink);
    /* isi warna naik dari bawah selama HP ditahan miring */
    background: linear-gradient(to top, var(--c) calc(var(--p) * 100%), color-mix(in srgb, var(--c) 14%, var(--card)) calc(var(--p) * 100%));
    opacity: 0.55;
    transition:
      opacity 0.2s,
      transform 0.2s;
    touch-action: manipulation;
  }

  .half.right {
    --c: var(--orange);
  }

  .tilt.live .half {
    opacity: 1;
  }

  .half.leaning {
    transform: scale(1.04);
  }

  .half.chosen {
    opacity: 1;
    color: #fff;
  }

  .half.dim {
    opacity: 0.25;
  }

  .half-arrow {
    font-size: clamp(3.4rem, 18vw, 5rem);
    line-height: 1;
  }

  .half-label {
    font-size: 1.6rem;
    font-weight: 700;
  }

  .check {
    position: absolute;
    top: 10px;
    right: 14px;
    font-size: 2rem;
    animation: pop 0.3s ease-out;
  }

  @keyframes pulse {
    50% {
      transform: scale(1.04);
    }
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
