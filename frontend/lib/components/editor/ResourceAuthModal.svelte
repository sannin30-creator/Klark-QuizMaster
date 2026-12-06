<script lang="ts">
  export let visible = false;
  export let mode: "create" | "use" | "developer" = "create";
  /** "use" mode: "edit" = confirm the rights to edit, "add" = enter the password to add the resource to "My themes". */
  export let action: "edit" | "add" = "edit";
  /** What the password protects, in the accusative case: "ресурс", "визуальную тему", "пак игры". */
  export let kindLabel = "ресурс";
  export let title = "Авторский ресурс";
  export let resourceName = "";
  export let authorNick = "";
  export let version = "";
  export let error = "";
  export let onSubmit: (value: { nick?: string; secondName: string }) => void;
  export let onCancel: () => void;

  let nick = "";
  let secondName = "";
  let secret = "";

  $: if (visible && mode === "use") nick = authorNick;
  $: if (!visible) { error = ""; }

  function submit() {
    if (mode === "create" && !nick.trim()) return;
    const value = mode === "developer" ? secret : secondName;
    // v1.5: when an author saves a resource the password is optional; asking for a password always needs one.
    if (!value.trim() && mode !== "create") return;
    onSubmit(mode === "create" ? { nick: nick.trim(), secondName: value.trim() } : { secondName: value.trim() });
  }
</script>

{#if visible}
  <div class="auth-backdrop" role="presentation" onclick={(e) => { if (e.currentTarget === e.target) onCancel(); }}>
    <section class="auth-modal" role="dialog" aria-modal="true" aria-label={title}>
      <h2>{mode === "developer" ? "" : title}</h2>
      {#if mode === "use"}
        <div class="public-info"><b>{action === "add" ? "Тема защищена паролем" : "Авторский пак"}</b><br><br>Название: {resourceName}<br>Автор: {authorNick}<br>Версия: {version}</div>
        {#if action === "add"}
          <p>Чтобы добавить {kindLabel} в «Мои темы», введите пароль (второе имя), который задал автор:</p>
          <label>Пароль:<input class="input" type="password" autocomplete="off" bind:value={secondName} onkeydown={(e) => e.key === "Enter" && submit()} /></label>
          <div class="actions"><button class="btn" onclick={onCancel}>Отмена</button><button class="btn primary" onclick={submit}>Добавить</button></div>
        {:else}
          <p>Чтобы редактировать этот авторский ресурс, подтвердите данные автора:</p>
          <label>Второе имя:<input class="input" type="password" autocomplete="off" bind:value={secondName} onkeydown={(e) => e.key === "Enter" && submit()} /></label>
          <div class="actions"><button class="btn" onclick={onCancel}>Отмена</button><button class="btn primary" onclick={submit}>Подтвердить права</button></div>
        {/if}
      {:else if mode === "create"}
        <p>Для сохранения авторского ресурса укажите ник автора. Пароль (второе имя) необязателен: если вы его зададите, добавить {kindLabel} в «Мои темы» или открыть для редактирования смогут только те, кто знает пароль. Без пароля ресурс открыт для всех. Сам пароль в файле не хранится, только его хэш.</p>
        <label>Ник:<input class="input" bind:value={nick} /></label>
        <label>Пароль (второе имя), необязательно:<input class="input" type="password" autocomplete="off" placeholder="Оставьте пустым, если пароль не нужен" bind:value={secondName} onkeydown={(e) => e.key === "Enter" && submit()} /></label>
        <div class="actions"><button class="btn" onclick={onCancel}>Отмена</button><button class="btn primary" onclick={submit}>Сохранить</button></div>
      {:else}
        <label><input class="input" type="password" autocomplete="off" bind:value={secret} onkeydown={(e) => e.key === "Enter" && submit()} /></label>
        <div class="actions"><button class="btn" onclick={onCancel}>Отмена</button><button class="btn primary" onclick={submit}>OK</button></div>
      {/if}
      {#if error}<div class="error">{error}</div>{/if}
    </section>
  </div>
{/if}

<style>
  .auth-backdrop{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:rgba(0,0,0,.58);padding:1rem}.auth-modal{width:min(460px,calc(100vw - 2rem));padding:1.25rem;border-radius:1rem;background:var(--surface,#202020);color:var(--text-primary,#fff);box-shadow:0 25px 80px rgba(0,0,0,.45);display:flex;flex-direction:column;gap:.8rem}.auth-modal h2{margin:0}.auth-modal label{display:flex;flex-direction:column;gap:.35rem;font-weight:700}.public-info{padding:.8rem;border-radius:.65rem;background:rgba(255,255,255,.06);line-height:1.45}.actions{display:flex;justify-content:flex-end;gap:.5rem}.primary{background:var(--primary);color:#fff}.error{color:#ff8d8d;font-size:.9rem}
</style>
