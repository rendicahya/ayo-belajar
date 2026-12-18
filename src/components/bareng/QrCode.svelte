<script>
  import { encode } from 'uqr';

  let { text, label = 'Kode QR' } = $props();

  const qr = $derived(encode(text, { border: 2 }));
  // satu path untuk semua kotak hitam: ringan dan tajam di ukuran berapa pun
  const path = $derived(
    qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join(''),
  );
</script>

<svg class="qr" viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label={label} shape-rendering="crispEdges">
  <rect width={qr.size} height={qr.size} fill="#fff" />
  <path d={path} fill="#2d2a4a" />
</svg>

<style>
  .qr {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 16px;
  }
</style>
