<script lang="ts">
  import { byStandings } from "$lib/utils/standings";
  import Crown from "$assets/icons/crown.svg?component";
  import Medal from "$assets/icons/medal.svg?component";

  type Participant = { id: string; name: string; score?: number };

  interface Props {
    participants: Participant[];
    title?: string;
    rounds?: { scores: number[] }[];
  }

  let { participants, title = "ПОБЕДИТЕЛИ ВИКТОРИНЫ!", rounds = [] }: Props = $props();

  const winners = $derived(byStandings(participants, rounds)
    .filter((participant) => participant?.name?.trim())
    .slice(0, 3));
</script>

<section class="prize-winners" aria-label="Призёры игры">
  <div class="winner-frame" aria-hidden="true"></div>
  <div class="winner-header">
    <span class="winner-kicker">KLARK.QUIZMASTER</span>
    <h1>{title}</h1>
  </div>

  {#if winners.length > 0}
    <div class="podium" class:single={winners.length === 1} class:double={winners.length === 2}>
      {#each winners as winner, index (winner.id)}
        <article class="winner-card place-{index + 1}">
          <div class="award" aria-hidden="true">
            {#if index === 0}<Crown />{:else}<Medal />{/if}
          </div>
          <div class="place-label">{index + 1} место</div>
          <div class="winner-name">{winner.name}</div>
        </article>
      {/each}
    </div>
  {:else}
    <div class="winner-empty">Игра завершена</div>
  {/if}
</section>

<style>
  .prize-winners{
    position:relative;
    isolation:isolate;
    width:min(1320px,94vw);
    min-height:min(760px,86vh);
    margin:auto;
    display:flex;
    flex-direction:column;
    justify-content:center;
    align-items:center;
    box-sizing:border-box;
    padding:clamp(2rem,5vh,4rem) clamp(1rem,5vw,4rem);
    overflow:hidden;
    text-align:center;
  }

  .winner-frame{
    position:absolute;
    inset:7% 2%;
    border:clamp(2px,.35vw,5px) solid color-mix(in srgb,var(--quiz-theme-accent,var(--primary)) 88%,#fff 12%);
    border-radius:clamp(1.5rem,4vw,4rem);
    box-shadow:0 0 0 2px color-mix(in srgb,var(--quiz-theme-accent,var(--primary)) 35%,transparent),0 0 28px color-mix(in srgb,var(--quiz-theme-accent,var(--primary)) 45%,transparent),inset 0 0 24px color-mix(in srgb,var(--quiz-theme-accent,var(--primary)) 18%,transparent);
    pointer-events:none;
    opacity:.9;
  }

  .winner-frame::before,.winner-frame::after{
    content:"";
    position:absolute;
    height:clamp(3px,.35vw,6px);
    width:44%;
    background:var(--quiz-theme-accent,var(--primary));
    box-shadow:0 0 12px color-mix(in srgb,var(--quiz-theme-accent,var(--primary)) 80%,transparent);
  }
  .winner-frame::before{left:3%;top:-3px}
  .winner-frame::after{right:3%;bottom:-3px}

  .winner-header{position:relative;z-index:2;max-width:90%;margin-bottom:clamp(1rem,3vh,2rem)}
  .winner-kicker{display:block;font-size:clamp(.7rem,1vw,1rem);letter-spacing:.35em;opacity:.72;margin-bottom:.5rem}
  .winner-header h1{
    margin:0;
    font-size:clamp(2rem,5.3vw,5.6rem);
    line-height:.98;
    letter-spacing:.06em;
    text-transform:uppercase;
    font-weight:900;
    text-shadow:0 4px 20px rgba(0,0,0,.35),0 0 16px color-mix(in srgb,var(--quiz-theme-accent,var(--primary)) 35%,transparent);
  }

  .podium{
    position:relative;
    z-index:2;
    width:min(1080px,90vw);
    display:grid;
    grid-template-columns:repeat(3,minmax(0,1fr));
    align-items:end;
    gap:clamp(.8rem,3vw,2.5rem);
    min-height:clamp(260px,42vh,390px);
  }

  .winner-card{
    position:relative;
    display:flex;
    flex-direction:column;
    align-items:center;
    justify-content:flex-end;
    min-width:0;
    padding:clamp(1rem,2vw,2rem) clamp(.7rem,1.5vw,1.5rem) clamp(1.2rem,2.5vh,2rem);
    border-radius:1.5rem 1.5rem .8rem .8rem;
    background:linear-gradient(180deg,color-mix(in srgb,var(--quiz-theme-surface,#fff) 22%,transparent),color-mix(in srgb,var(--quiz-theme-surface,#fff) 8%,transparent));
    border:1px solid color-mix(in srgb,var(--quiz-theme-text,#fff) 22%,transparent);
    box-shadow:0 18px 36px rgba(0,0,0,.2),inset 0 1px 0 rgba(255,255,255,.15);
    animation:winner-rise .75s cubic-bezier(.2,.8,.2,1) both;
    animation-delay:calc((3 - var(--place,1)) * .12s);
  }

  .winner-card::after{
    content:"";
    position:absolute;
    left:10%;right:10%;bottom:0;
    height:4px;
    border-radius:99px;
    background:var(--winner-color,var(--quiz-theme-accent,var(--primary)));
    box-shadow:0 0 18px var(--winner-color,var(--quiz-theme-accent,var(--primary)));
  }

  .place-1{--place:1;--winner-color:#f6c344;min-height:clamp(220px,34vh,320px);order:2}
  .place-2{--place:2;--winner-color:#c7cbd3;min-height:clamp(165px,27vh,255px);order:1}
  .place-3{--place:3;--winner-color:#b8784a;min-height:clamp(140px,23vh,220px);order:3}

  .award{width:clamp(3rem,6vw,5.8rem);height:clamp(3rem,6vw,5.8rem);display:grid;place-items:center;margin-bottom:.25rem;filter:drop-shadow(0 5px 10px rgba(0,0,0,.3))}
  .award svg{width:100%;height:100%;fill:var(--winner-color)}
  .place-label{font-size:clamp(.7rem,1vw,1rem);text-transform:uppercase;letter-spacing:.16em;opacity:.7;margin-bottom:.35rem}
  .winner-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:clamp(1.15rem,2.5vw,2.7rem);font-weight:900;line-height:1.05;text-shadow:0 3px 12px rgba(0,0,0,.28)}
  .place-1 .winner-name{font-size:clamp(1.35rem,3vw,3.2rem)}
  .winner-empty{position:relative;z-index:2;font-size:clamp(1.5rem,3vw,3rem);opacity:.8}

  @keyframes winner-rise{from{opacity:0;transform:translateY(34px) scale(.96)}to{opacity:1;transform:translateY(0) scale(1)}}

  .podium.single .place-1{grid-column:2}
  .podium.double .place-1{grid-column:2}
  .podium.double .place-2{grid-column:1}

  @media (max-width:760px){
    .prize-winners{min-height:82vh;padding:2rem .5rem}
    .winner-frame{inset:6% 0}
    .winner-header h1{font-size:clamp(1.55rem,8vw,3rem)}
    .podium{width:92vw;gap:.45rem;min-height:250px}
    .winner-card{padding:.8rem .35rem 1rem;border-radius:1rem 1rem .5rem .5rem}
    .award{width:clamp(2.2rem,11vw,3.6rem);height:clamp(2.2rem,11vw,3.6rem)}
    .winner-name,.place-1 .winner-name{font-size:clamp(.9rem,4vw,1.45rem)}
    .place-label{font-size:.6rem;letter-spacing:.08em}
  }
</style>
