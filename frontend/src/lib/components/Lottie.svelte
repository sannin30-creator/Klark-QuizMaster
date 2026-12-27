<script lang="ts">
  // Plays one of the Lottie animations of lib/assets/anim
  import lottie from "lottie-web/build/player/lottie_light";

  const files = import.meta.glob("../assets/anim/*.json", { import: "default" });
  let { name, playing = true }: { name: string; playing?: boolean } = $props();
  let box: HTMLDivElement;
  let animation = $state.raw<ReturnType<typeof lottie.loadAnimation> | null>(null);

  $effect(() => {
    let gone = false;
    let created: ReturnType<typeof lottie.loadAnimation> | null = null;
    void files[`../assets/anim/${name}.json`]?.().then((data) => {
      if (gone) return;
      created = lottie.loadAnimation({ container: box, renderer: "svg", loop: true, autoplay: false, animationData: structuredClone(data) });
      animation = created;
    });
    return () => { gone = true; created?.destroy(); animation = null; };
  });
  $effect(() => { if (playing) animation?.play(); else animation?.pause(); });
</script>

<div class="lottie lottie--{name}" bind:this={box} aria-hidden="true"></div>

<style>
  .lottie { width: 36vh; height: 36vh; margin-inline: auto; }
  .lottie--waves { width: min(80vw, 60rem); height: 12vh; }
  .lottie--confetti { width: 22vh; height: 22vh; }
</style>
