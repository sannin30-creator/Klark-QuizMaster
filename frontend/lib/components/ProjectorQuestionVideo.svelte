<script lang="ts">
  // v1.4: the question video of the projector window.
  //
  // One element, one controller. The video is shown fullscreen while the video phase of the question is on (the timer has
  // not started yet). Pause stops it, "continue" lets it go on from the very same frame, any number of times: the element
  // is never recreated, reloaded or rewound while the question is on, and nothing else in the window touches it.
  // The picture is muted: the sound of the video is played by the operator window (like the music of a question), and
  // this player only reports where its picture is (onplaying) and when it has finished (onended).
  interface Props {
    /** Address of the video of the current question, or null. */
    src: string | null;
    /** The video phase of the question is on. */
    show: boolean;
    /** The game is paused. */
    paused: boolean;
    /** Playback started or went on after a pause; `time` is where the picture is. */
    onplaying?: (time: number) => void;
    /** The video has played to the end. */
    onended?: () => void;
    /** The video cannot be played (damaged file, refused by the browser). */
    onfailed?: () => void;
    /** The question (and the answers, if any) shown over the video in a translucent, blurred window at the bottom. */
    question?: string;
    answers?: string[];
    showLetters?: boolean;
    questionSize?: string;
    answerSizes?: string[];
  }

  let { src, show, paused, onplaying, onended, onfailed, question = "", answers = [], showLetters = true, questionSize = "clamp(1.6rem, 3.2vw, 3rem)", answerSizes = [] }: Props = $props();

  let video = $state<HTMLVideoElement | null>(null);
  const wantPlay = $derived(show && !paused && !!src);

  $effect(() => {
    const element = video;
    void src; // a new file loads: decide again
    if (!element) return;
    element.muted = true;
    if (wantPlay) {
      // An ended video is never started again by a stray update (play() on an ended video would rewind it).
      if (element.paused && !element.ended) void element.play().catch(() => onfailed?.());
    } else if (!element.paused) {
      element.pause();
    }
  });

  function startWhenPlayable() {
    const element = video;
    if (element && wantPlay && element.paused && !element.ended) void element.play().catch(() => onfailed?.());
  }
</script>

{#if show && !paused && question}
  <!-- The question over the video. It is part of this component, in the same layer as the video (always above it), and has
       its own styles; the theme only changes its colours through --quiz-video-overlay-* (with defaults below). -->
  <div class="pqv-overlay">
    <div class="pqv-frame">
      <h1 style={`font-size:${questionSize}`}>{question}</h1>
      {#if answers.length}
        <div class="pqv-answers">
          {#each answers as answer, i}
            <div class="pqv-answer" style={`font-size:${answerSizes[i] ?? "1.4rem"}`}>
              {#if showLetters}<span class="pqv-letter">{String.fromCharCode(65 + i)}</span>{/if}
              <span>{answer}</span>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
{/if}

{#if src}
  <video
    bind:this={video}
    class="projector-question-video"
    class:projector-question-video-visible={show && !paused}
    {src}
    muted
    playsinline
    preload="auto"
    oncanplay={startWhenPlayable}
    onplaying={() => onplaying?.(video?.currentTime ?? 0)}
    onended={() => onended?.()}
    onerror={() => onfailed?.()}
  ><track kind="captions" /></video>
{/if}

<style>
  .projector-question-video {
    position: fixed;
    inset: 0;
    width: 100vw;
    height: 100vh;
    object-fit: contain;
    background: #000;
    z-index: 60;
    visibility: hidden;
  }
  .projector-question-video-visible {
    visibility: visible;
  }
  .pqv-overlay {
    position: fixed;
    inset: 0;
    z-index: 61;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    padding: 0 4vw 4vh;
    box-sizing: border-box;
    pointer-events: none;
  }
  .pqv-frame {
    width: max-content;
    max-width: min(92vw, 1400px);
    max-height: 46vh;
    overflow: hidden;
    box-sizing: border-box;
    padding: clamp(0.7rem, 1.4vw, 1.5rem);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: clamp(0.35rem, 1vh, 0.8rem);
    text-align: center;
    color: var(--quiz-video-overlay-text, #fff);
    border: var(--quiz-video-overlay-border-width, 1px) solid rgba(255, 255, 255, 0.28);
    border: var(--quiz-video-overlay-border-width, 1px) solid color-mix(in srgb, var(--quiz-video-overlay-border, #fff) var(--quiz-video-overlay-border-opacity, 28%), transparent);
    border-radius: var(--quiz-video-overlay-radius, 18px);
    background: rgba(0, 0, 0, 0.4);
    background: color-mix(in srgb, var(--quiz-video-overlay-bg, #000) var(--quiz-video-overlay-opacity, 38%), transparent);
    -webkit-backdrop-filter: blur(var(--quiz-video-overlay-blur, 14px));
    backdrop-filter: blur(var(--quiz-video-overlay-blur, 14px));
    box-shadow: 0 18px var(--quiz-video-overlay-shadow-blur, 40px) rgba(0, 0, 0, 0.3);
  }
  .pqv-frame h1 {
    margin: 0;
    max-width: 100%;
    line-height: 1.08;
    color: var(--quiz-video-overlay-text, #fff);
    text-shadow: none;
  }
  .pqv-answers {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.4rem 1.4rem;
    max-width: 1100px;
  }
  .pqv-answer {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--quiz-video-overlay-text, #fff);
  }
  .pqv-letter {
    font-weight: 800;
    border: 1px solid currentColor;
    border-radius: 0.4rem;
    padding: 0 0.45rem;
    opacity: 0.9;
  }
</style>
