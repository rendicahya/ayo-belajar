<script>
  import { MODES } from './lib/modes.js';
  import { settings, toggleMute, toggleTheme, applyTheme, isDark } from './lib/settings.svelte.js';
  import Home from './components/Home.svelte';
  import LevelSelect from './components/LevelSelect.svelte';
  import Game from './components/Game.svelte';
  import StickerAlbum from './components/StickerAlbum.svelte';
  import CanvasPage from './components/CanvasPage.svelte';

  let hash = $state(location.hash);
  applyTheme();
  const dark = $derived(isDark());

  // layar penuh: tidak tersedia di semua browser (mis. Safari iPhone), jadi tombolnya disembunyikan
  const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled;
  let fullscreen = $state(false);
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }

  // #/ → beranda, #/tambah → pilih level, #/tambah/2 → main level 2
  const route = $derived.by(() => {
    const [modeId, levelNo] = hash.replace(/^#\/?/, '').split('/');
    if (modeId === 'stiker') return { page: 'stickers', back: '#/', title: 'Album Stiker', icon: '📒' };
    if (modeId === 'kanvas') return { page: 'canvas', back: '#/', title: 'Kanvas Bebas', icon: '🖌️' };
    if (modeId === 'bareng') return { page: 'host', back: '#/', title: 'Main Bareng', icon: '🔔' };
    if (modeId === 'ikut') return { page: 'player', back: '#/', title: 'Main Bareng', icon: '🔔', code: levelNo ?? '' };
    const mode = MODES[modeId];
    if (!mode) return { page: 'home' };
    const levelIndex = Number(levelNo) - 1;
    if (Number.isInteger(levelIndex) && mode.levels[levelIndex]) {
      return { page: 'game', mode, levelIndex, back: `#/${mode.id}` };
    }
    return { page: 'levels', mode, back: '#/' };
  });
</script>

<svelte:window onhashchange={() => (hash = location.hash)} />
<svelte:document onfullscreenchange={() => (fullscreen = !!document.fullscreenElement)} />

<header>
  {#if route.back}
    <a class="round" href={route.back} aria-label="Kembali">←</a>
  {:else}
    <span class="round logo" aria-hidden="true">🎒</span>
  {/if}
  <div class="title">
    {#if route.mode}
      <span class="badge" style="--c:{route.mode.color}">{route.mode.icon}</span>
      <span class="name">{route.mode.title}</span>
    {:else if route.title}
      <span class="badge" style="--c:var(--sun)">{route.icon}</span>
      <span class="name">{route.title}</span>
    {/if}
  </div>
  {#if canFullscreen}
    <button
      class="round"
      onclick={toggleFullscreen}
      aria-label={fullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
      title={fullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {#if fullscreen}
          <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
        {:else}
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        {/if}
      </svg>
    </button>
  {/if}
  <button
    class="round"
    onclick={toggleTheme}
    aria-label={dark ? 'Mode terang' : 'Mode gelap'}
    title={dark ? 'Mode terang' : 'Mode gelap'}
  >
    {dark ? '☀️' : '🌙'}
  </button>
  <button
    class="round"
    onclick={toggleMute}
    aria-label={settings.muted ? 'Nyalakan suara' : 'Matikan suara'}
    title={settings.muted ? 'Nyalakan suara' : 'Matikan suara'}
  >
    {settings.muted ? '🔇' : '🔊'}
  </button>
</header>

<main>
  {#key hash}
    <div class="page">
      {#if route.page === 'home'}
        <Home />
      {:else if route.page === 'stickers'}
        <StickerAlbum />
      {:else if route.page === 'canvas'}
        <CanvasPage />
      {:else if route.page === 'host'}
        <!-- dimuat terpisah: PeerJS & QR tidak ikut membebani halaman lain -->
        {#await import('./components/bareng/Host.svelte') then m}<m.default />{/await}
      {:else if route.page === 'player'}
        {#await import('./components/bareng/Player.svelte') then m}<m.default code={route.code} />{/await}
      {:else if route.page === 'levels'}
        <LevelSelect mode={route.mode} />
      {:else}
        <Game mode={route.mode} levelIndex={route.levelIndex} />
      {/if}
    </div>
  {/key}
</main>

<style>
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: 960px;
    margin: 0 auto;
    padding: 14px 16px 0;
  }

  .round {
    display: grid;
    place-items: center;
    width: 52px;
    height: 52px;
    flex: none;
    border-radius: 50%;
    background: var(--card);
    box-shadow: 0 4px 0 var(--line);
    font-size: 1.6rem;
    font-weight: 700;
  }

  .round:active {
    transform: translateY(3px);
    box-shadow: 0 1px 0 var(--line);
  }

  .round svg {
    width: 26px;
    height: 26px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .logo {
    box-shadow: none;
    background: none;
    font-size: 2rem;
  }

  .title {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    font-size: 1.5rem;
    font-weight: 600;
    min-width: 0;
  }

  .badge {
    display: inline-grid;
    place-items: center;
    min-width: 40px;
    height: 40px;
    padding: 0 8px;
    border-radius: 14px;
    background: var(--c);
    color: #fff;
    font-size: 1.2rem;
    font-weight: 700;
  }

  main {
    max-width: 960px;
    margin: 0 auto;
    padding: 16px 16px 40px;
  }

  /* hanya opacity — transform di sini akan merusak posisi kartu yang sedang digeser */
  .page {
    animation: fade 0.25s ease-out;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  header {
    padding-top: max(14px, env(safe-area-inset-top));
  }

  main {
    padding-bottom: max(40px, env(safe-area-inset-bottom));
  }

  @media (max-width: 480px) {
    header {
      gap: 8px;
      padding-inline: 12px;
    }

    main {
      padding-inline: 12px;
      padding-top: 12px;
    }

    .round {
      width: 44px;
      height: 44px;
      font-size: 1.35rem;
    }

    .title {
      font-size: 1.15rem;
      gap: 8px;
    }

    .badge {
      min-width: 34px;
      height: 34px;
      font-size: 1rem;
      border-radius: 12px;
    }
  }
</style>
