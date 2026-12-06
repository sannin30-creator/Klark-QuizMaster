<script lang="ts">
  import { slide } from "svelte/transition";
</script>

<main class="main" transition:slide|global>
  <div class="card">
    <div class="check">✓</div>
    <h1 class="title">Ваш ответ принят</h1>
    <p class="text">Ваш ответ принят.</p>
    <p class="hint">Ждём, пока ответят другие игроки.</p>
  </div>
</main>

<style>
  .main{width:100%;height:100%;display:flex;justify-content:center;align-items:center;background:linear-gradient(to bottom right,var(--primary),var(--secondary))}.card{width:min(36rem,90%);padding:2rem;text-align:center;background:var(--surface);border-radius:1rem}.check{font-size:4rem;color:var(--primary);font-weight:800}.title{font-size:clamp(2rem,5vw,4rem);margin:.3rem 0}.text{font-size:1.4rem}.hint{opacity:.75;line-height:1.5}
</style>
