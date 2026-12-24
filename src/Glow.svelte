<script>
  // The picture's own colors in the black beside it, as cells. The film is drawn 24 x 14 px, eight times a second and only
  // while it plays, each time a third of the way to what it shows now, so a cut fades; the browser's own scaling blurs it.
  let { film: shown, playing } = $props();
  let el;
  $effect(() => {
    const film = shown; // kept for the cleanup, when there is none any more
    if (!film) return;
    const g = el.getContext('2d', { alpha: false });
    const draw = (a) => { if (film.readyState < 2 || document.hidden) return; g.globalAlpha = a; g.drawImage(film, 0, 0, 24, 14); };
    const now = () => draw(1);
    draw(1);
    film.addEventListener('seeked', now);
    film.addEventListener('loadeddata', now);
    const id = playing ? setInterval(() => draw(0.34), 125) : 0;
    return () => { clearInterval(id); film.removeEventListener('seeked', now); film.removeEventListener('loadeddata', now); };
  });
</script>

<div class="glow" aria-hidden="true" data-testid="glow"><canvas bind:this={el} width="24" height="14"></canvas></div>

<style>
  .glow { position: absolute; inset: 0; opacity: .6; pointer-events: none; mask: var(--some) 0 0 / var(--cells); }
  canvas { display: block; width: 100%; height: 100%; }
</style>
