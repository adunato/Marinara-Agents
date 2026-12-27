// Traits and Ties, browser side. The build joins rules.mjs and these files into one client.js, so the rules' names
// (replay, readWorld, ...) are in scope here.
const TT = {};

// Providers Marinara gives no tools to (supportsNativeToolCalls in the Engine).
TT.PROVIDERS_WITHOUT_TOOLS = ["claude_subscription", "grok_subscription"];
// Connections that make pictures, video or sound, never text.
TT.NOT_FOR_TEXT = ["image_generation", "video_generation", "audio_generation", "audio", "decision"];

/** Builds an element. Text is always set as text, never as HTML: names and descriptions come from the AI. */
TT.el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child !== undefined && child !== null && child !== false) node.append(child);
  }
  return node;
};

TT.request = async (path, options = {}) => {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json", "x-marinara-csrf": "1" } : {}),
    },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(
      typeof body?.error === "string" ? body.error : `Marinara answered with an error (${response.status}).`,
    );
    error.status = response.status;
    throw error;
  }
  return body;
};
TT.getChat = (id) => TT.request(`/chats/${encodeURIComponent(id)}`);
/** Null only when the chat is gone. Any other failure must stay one: it says nothing about the chat. */
TT.findChat = (id) =>
  TT.getChat(id).catch((error) => {
    if (error?.status === 404) return null;
    throw error;
  });
TT.getMessages = (id) => TT.request(`/chats/${encodeURIComponent(id)}/messages`);
TT.patchMetadata = async (id, patch) => {
  await TT.request(`/chats/${encodeURIComponent(id)}/metadata`, { method: "PATCH", body: JSON.stringify(patch) });
  void globalThis.__MARINARA_HOST__?.queryClient?.invalidateQueries({ queryKey: ["chats", "detail", id] });
};

TT.setConnection = async (id, connectionId) => {
  await TT.request(`/chats/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ connectionId }) });
  void globalThis.__MARINARA_HOST__?.queryClient?.invalidateQueries({ queryKey: ["chats"] });
};

TT.signed = (value) => (value < 0 ? `−${-value}` : `+${value}`);

TT.css = `
.tt-root{position:absolute;inset:0;pointer-events:none;font-size:.8125rem;line-height:1.45;color:var(--card-foreground)}
.tt-root *{box-sizing:border-box}
.tt-root button,.tt-root input{font:inherit;color:inherit}
.tt-btn{display:inline-flex;align-items:center;justify-content:center;gap:.375rem;min-height:2.25rem;padding:.25rem .75rem;border:1px solid var(--border);border-radius:.5rem;background:var(--secondary);cursor:pointer}
.tt-btn:hover:not(:disabled){background:var(--accent)}
.tt-btn:disabled{opacity:.5;cursor:default}
.tt-btn.tt-main{border-color:transparent;background:var(--primary);color:var(--primary-foreground);font-weight:600}
.tt-root :focus-visible{outline:2px solid var(--primary);outline-offset:1px}
.tt-screen{position:absolute;inset:0;overflow-y:auto;pointer-events:auto;background:var(--background);color:var(--foreground);padding:1.25rem 1rem 0}
.tt-page{max-width:60rem;margin:0 auto;display:flex;flex-direction:column;gap:1.25rem;min-height:100%}
.tt-page h2,.tt-panel h2{margin:0;font-size:1.125rem;font-weight:650}
.tt-page h3,.tt-panel h3{margin:0 0 .5rem;font-size:.875rem;font-weight:650}
.tt-page p,.tt-panel p{margin:.25rem 0 0}
.tt-muted{color:var(--muted-foreground)}
.tt-actions{position:sticky;bottom:0;display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end;margin-top:auto;padding:.75rem 0;border-top:1px solid var(--border);background:var(--background)}
.tt-actions .tt-grow{flex:1;min-width:12rem;align-self:center}
.tt-error{border:1px solid var(--destructive);border-radius:.5rem;padding:.75rem}
.tt-wait{margin:auto;text-align:center;max-width:26rem;padding:2rem 0}
.tt-scroll{overflow-x:auto}
.tt-table{width:100%;border-collapse:collapse}
.tt-table th,.tt-table td{padding:.375rem .5rem;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
.tt-table th{font-weight:600;font-size:.75rem;color:var(--muted-foreground)}
.tt-table th[scope=row]{color:inherit;font-size:inherit}
.tt-table .tt-num{text-align:center}
.tt-value{width:3.5rem;min-height:2rem;text-align:center;border:1px solid var(--border);border-radius:.375rem;background:var(--input,var(--secondary))}
.tt-value:disabled{opacity:.6}
.tt-value{appearance:textfield}.tt-value::-webkit-inner-spin-button{appearance:none;margin:0}
.tt-changed{color:var(--primary);font-size:.75rem;white-space:nowrap}
.tt-bar{position:absolute;left:50%;top:6rem;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:.375rem;max-width:min(26rem,calc(100% - 1.5rem));pointer-events:none}
.tt-bar>*{pointer-events:auto}
.tt-pill{display:inline-flex;align-items:center;gap:.375rem;min-height:2rem;max-width:100%;padding:.25rem .75rem;border:1px solid var(--border);border-radius:999px;background:var(--card);color:var(--card-foreground);box-shadow:0 2px 8px rgb(0 0 0/.3);cursor:pointer;text-align:left}
.tt-pill:hover{background:var(--accent)}
.tt-check{width:100%;border:1px solid var(--border);border-radius:.75rem;background:var(--card);color:var(--card-foreground);box-shadow:0 2px 8px rgb(0 0 0/.3)}
.tt-check>summary{display:flex;align-items:center;gap:.5rem;min-height:2.25rem;padding:.375rem .75rem;cursor:pointer;list-style:none}
.tt-check>summary::-webkit-details-marker{display:none}
.tt-check>summary::after{content:"▾";margin-left:auto;color:var(--muted-foreground)}
.tt-check[open]>summary::after{content:"▴"}
.tt-check strong{font-weight:650}
.tt-good{color:#22a06b}.tt-bad{color:var(--destructive)}
.tt-sum{padding:0 .75rem .625rem}
.tt-sum dl{display:grid;grid-template-columns:1fr auto;gap:.125rem .75rem;margin:0}
.tt-sum dt{color:var(--muted-foreground)}.tt-sum dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}
.tt-sum .tt-total{color:inherit;font-weight:650;border-top:1px solid var(--border);padding-top:.125rem;margin-top:.125rem}
.tt-panel{position:absolute;inset:0;z-index:5;display:flex;justify-content:center;align-items:center;padding:.75rem;background:rgb(0 0 0/.5);pointer-events:auto}
.tt-sheet{display:flex;flex-direction:column;width:min(56rem,100%);max-height:100%;border:1px solid var(--border);border-radius:.75rem;background:linear-gradient(var(--card),var(--card)),var(--background);color:var(--card-foreground)}
.tt-head{display:flex;align-items:center;gap:.5rem;padding:.75rem;border-bottom:1px solid var(--border)}
.tt-head h2{flex:1}
.tt-tabs{display:flex;gap:.25rem;padding:.5rem .75rem 0}
.tt-tabs button{min-height:2.25rem;padding:.25rem .75rem;border:0;border-bottom:2px solid transparent;background:none;cursor:pointer}
.tt-tabs button[aria-selected=true]{border-color:var(--primary);font-weight:600}
.tt-body{overflow-y:auto;padding:.75rem;display:flex;flex-direction:column;gap:1rem}
.tt-body .tt-check{box-shadow:none}
`;
TT.addStyle = () => {
  if (document.getElementById("traits-and-ties-style")) return;
  const style = TT.el("style", { id: "traits-and-ties-style" });
  style.textContent = TT.css;
  document.head.append(style);
};
