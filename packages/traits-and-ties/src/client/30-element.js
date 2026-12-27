// The element Marinara mounts: before Start Game it prepares the values, during play it shows them.
// Marinara mounts it again when the game opens, so everything lasting is in the game's record or in TT.games.

/** What this page knows about each chat, kept across mounts. */
TT.games = new Map();
const gameFor = (chatId) => {
  if (!TT.games.has(chatId))
    TT.games.set(chatId, { saved: null, messages: [], messagesKey: null, draft: null, creating: null });
  return TT.games.get(chatId);
};

const draftKey = (chatId) => `traits-and-ties:draft:${chatId}`;
const readDraft = (chatId) => {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey(chatId)) ?? "null");
    return draft?.world?.attributes && Array.isArray(draft.people) ? draft : null;
  } catch {
    return null;
  }
};
const writeDraft = (chatId, draft) => {
  try {
    if (draft) sessionStorage.setItem(draftKey(chatId), JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey(chatId));
  } catch {
    // Without storage a reload before Accept makes the values again.
  }
};
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

class TraitsAndTies extends HTMLElement {
  #props = null;
  #chatId = null;
  #review = { status: "loading", message: "Reading the world and its characters…" };
  #run = null;
  #panel = null;
  #cardOpen = false;
  #message = "";
  #obstacle = null;
  #busy = false;
  #drawn = null;
  #onKey = (event) => {
    if (event.key !== "Escape" || !this.#panel) return;
    event.stopPropagation();
    this.#closePanel();
  };

  set capabilityProps(value) {
    this.#props = value;
    if (this.isConnected) this.#sync();
  }
  get capabilityProps() {
    return this.#props;
  }
  connectedCallback() {
    TT.addStyle();
    this.addEventListener("keydown", this.#onKey);
    if (this.#props) this.#sync();
  }
  disconnectedCallback() {
    this.removeEventListener("keydown", this.#onKey);
  }

  /** The newest record of this chat: the page's own copy until Marinara's has caught up with it. */
  #saved() {
    const own = gameFor(this.#chatId).saved;
    const given = readSaved(this.#props.chatMeta);
    return own && (own.revision ?? 0) >= (given?.revision ?? 0) ? own : given;
  }

  #sync() {
    const props = this.#props;
    // The layer behind the story has nothing to show.
    if (props.layer === "underlay" || typeof props.chatId !== "string") {
      this.style.display = "none";
      return;
    }
    if (props.chatId !== this.#chatId) {
      this.#chatId = props.chatId;
      this.#review = { status: "loading", message: "Reading the world and its characters…" };
      this.#panel = null;
      this.#cardOpen = false;
      this.#message = "";
      this.#obstacle = null;
      this.#run = null;
      this.#drawn = null;
      void this.#lookForObstacle();
    }
    if (props.startup === true) void this.#prepare();
    else void this.#follow();
    this.#draw();
  }

  async #lookForObstacle() {
    const chatId = this.#chatId;
    try {
      const obstacle = await TT.findObstacle(await TT.getChat(chatId), this.#props.chatMeta ?? {});
      if (chatId === this.#chatId) this.#obstacle = obstacle;
    } catch {
      // The review screen looks again and says what went wrong.
    }
    this.#draw();
  }

  // ── Before the game starts ──

  #setReview(review) {
    this.#review = { ...this.#review, message: "", saving: false, connections: [], ...review };
    this.#draw();
  }

  /** `restart` tries again after a problem; `fresh` also sets aside the values already made. */
  async #prepare({ restart = false, fresh = false } = {}) {
    const props = this.#props;
    if (this.#run) return;
    if (!restart && this.#saved()) {
      // A new session of a game that has its values: they carry on from the last one.
      if (!(await this.#carryOver())) return;
      props.setStartupReady?.("");
      return;
    }
    if (!restart && this.#review.status !== "loading") return;
    const run = (this.#run = {});
    const chatId = this.#chatId;
    const game = gameFor(chatId);
    const kept = game.draft ?? readDraft(chatId);
    // Another chat, or this one opened again, has its own run. What this one made is kept for it in `game`.
    const current = () => run === this.#run;
    props.setStartupReady?.(null);
    this.#setReview({ status: "loading", message: "Reading the world and its characters…" });
    try {
      const chat = await TT.getChat(chatId);
      const meta = record(chat.metadata);
      const obstacle = await TT.findObstacle(chat, meta);
      if (!current()) return;
      this.#obstacle = obstacle;
      if (obstacle) {
        const connections = meta.gameRuleset ? [] : await TT.usableConnections();
        if (current()) this.#setReview({ status: "blocked", message: obstacle, connections });
        return;
      }
      let draft = fresh ? null : (game.draft ?? readDraft(chatId));
      if (!draft || game.creating) {
        this.#setReview({
          status: "loading",
          message: "The AI is choosing what matters in this world. This can take a minute.",
        });
        // One request at a time for a game, however often its screen is opened meanwhile.
        game.creating ??= (async () => {
          const made = await TT.createWorld(chatId, meta, await TT.loadCast(chat, meta));
          game.draft = made;
          writeDraft(chatId, made);
          return made;
        })().finally(() => (game.creating = null));
        draft = await game.creating;
      }
      if (current()) this.#setReview({ status: "review", draft });
    } catch (error) {
      if (!current()) return;
      if (kept) {
        // The values already on screen are still good when a new set could not be made.
        this.#setReview({ status: "review", draft: kept, message: `No new values were made. ${messageOf(error)}` });
      } else this.#setReview({ status: "error", message: messageOf(error) });
    } finally {
      if (current()) this.#run = null;
    }
  }

  async #useConnection(connectionId) {
    const chatId = this.#chatId;
    try {
      await TT.setConnection(chatId, connectionId);
      if (chatId === this.#chatId) await this.#prepare({ restart: true });
    } catch (error) {
      if (chatId === this.#chatId)
        this.#setReview({ status: "blocked", message: messageOf(error), connections: this.#review.connections });
    }
  }

  #editDraft({ person, towards, name, value }) {
    const { draft } = this.#review;
    const found = draft.people.find((item) => item.name === person);
    if (towards) found.feelings[towards] = { ...feelingsTowards(draft.world, found, towards), [name]: value };
    else found.attributes[name] = value;
    writeDraft(this.#chatId, draft);
  }

  async #accept() {
    const chatId = this.#chatId;
    const { draft } = this.#review;
    this.#setReview({ status: "review", saving: true });
    try {
      const meta = record((await TT.getChat(chatId)).metadata);
      const saved = {
        version: 1,
        revision: Date.now(),
        chatId,
        session: sessionNumber(meta),
        world: draft.world,
        people: draft.people,
        edits: [],
      };
      const cards = TT.withoutTextAbilities(meta.gameCharacterCards);
      await TT.patchMetadata(chatId, { [STATE_KEY]: saved, ...(cards ? { gameCharacterCards: cards } : {}) });
      gameFor(chatId).saved = saved;
      gameFor(chatId).draft = null;
      writeDraft(chatId, null);
      if (chatId === this.#chatId) this.#props.setStartupReady?.("");
    } catch (error) {
      if (chatId === this.#chatId) this.#setReview({ status: "review", message: `Not saved. ${messageOf(error)}` });
    }
  }

  // ── During play ──

  /** Moves a record copied from another chat to this one. A new session starts from the last one's final values. */
  async #carryOver() {
    const saved = this.#saved();
    const chatId = this.#chatId;
    const session = sessionNumber(this.#props.chatMeta);
    if (saved.chatId === chatId && saved.session === session) return true;
    if (this.#busy) return false;
    this.#busy = true;
    try {
      const chat = { id: chatId, metadata: { ...this.#props.chatMeta, [STATE_KEY]: saved } };
      const loaded = await loadSession(chat, TT.findChat, TT.getMessages);
      const next = { ...loaded, chatId, session, revision: Date.now() };
      await TT.patchMetadata(chatId, { [STATE_KEY]: next });
      gameFor(chatId).saved = next;
      this.#message = "";
      this.#review = { status: "loading", message: "" };
      return true;
    } catch (error) {
      this.#message = `The values of the last session could not be read. ${messageOf(error)}`;
      if (chatId === this.#chatId) this.#setReview({ status: "error", message: this.#message });
      return false;
    } finally {
      this.#busy = false;
    }
  }

  /** Keeps up with the chat: which replies are on screen, and text abilities that came back. */
  async #follow() {
    const { messages, isStreaming, chatMeta } = this.#props;
    if (isStreaming || !this.#saved()) return;
    if (!(await this.#carryOver())) return;
    const chatId = this.#chatId;
    const game = gameFor(chatId);
    const shown = Array.isArray(messages) ? messages : [];
    const last = shown.at(-1);
    const key = JSON.stringify([
      shown.length,
      shown.map((message) => [message.id, message.activeSwipeIndex]),
      record(last?.extra).experienceChecks?.length,
      Object.keys(record(last?.extra)).length,
    ]);
    if (key !== game.messagesKey) {
      game.messagesKey = key;
      try {
        // Marinara gives this element only the messages it has loaded, so a long game's are read whole.
        const read = await TT.getMessages(chatId);
        // A slower answer to an earlier question must not replace a newer one.
        if (game.messagesKey === key) game.messages = read;
      } catch (error) {
        game.messagesKey = null;
        this.#message = `The chat could not be read. ${messageOf(error)}`;
      }
      if (chatId === this.#chatId) void this.#lookForObstacle();
    }
    // Marinara writes these lists again at the end of a session, and for someone who joins.
    const text = JSON.stringify(TT.withoutTextAbilities(chatMeta?.gameCharacterCards));
    if (text !== "null" && text !== game.cleared) {
      game.cleared = text;
      try {
        const cards = TT.withoutTextAbilities(record((await TT.getChat(chatId)).metadata).gameCharacterCards);
        if (cards) await TT.patchMetadata(chatId, { gameCharacterCards: cards });
      } catch {
        game.cleared = null;
      }
    }
  }

  async #edit(change) {
    const chatId = this.#chatId;
    const game = gameFor(chatId);
    const before = this.#saved();
    const next = { ...before, revision: Date.now(), edits: [...before.edits, placeEdit(game.messages, change)] };
    game.saved = next;
    // The field shows the new value already. Drawing the panel again here would take away the button or field the
    // player is on their way to, and with it their click.
    this.#drawn = this.#signature(this.#state());
    try {
      await TT.patchMetadata(chatId, { [STATE_KEY]: next });
      if (this.#message) {
        this.#message = "";
        this.#draw();
      }
    } catch (error) {
      if (game.saved === next) game.saved = before;
      this.#message = `Not saved. ${messageOf(error)}`;
      this.#draw();
    }
  }

  #state() {
    const state = replay(this.#saved(), gameFor(this.#chatId).messages);
    const cards = this.#props.chatMeta?.gameCharacterCards;
    // Someone who joined the party has a card before anything is known about them.
    for (const card of Array.isArray(cards) ? cards : []) {
      if (typeof card?.name === "string" && card.name.trim() && !resolvePerson(state.people, card.name))
        state.people.push(newPerson(state.world, card.name));
    }
    const player = state.people.find((person) => person.player)?.name;
    for (const { checks } of state.history) for (const check of checks) check.byPlayer = check.actor === player;
    return state;
  }

  /** Everything the play screen shows, to tell whether it has to be drawn again. */
  #signature(state) {
    return JSON.stringify([
      this.#panel,
      this.#message,
      this.#obstacle,
      this.#props.isStreaming === true,
      this.#props.latestAssistant?.id,
      state.people,
      state.history,
    ]);
  }

  #openPanel() {
    this.#panel = "people";
    void this.#lookForObstacle();
    this.#draw();
    this.querySelector("[data-tt-close]")?.focus();
  }
  #closePanel() {
    this.#panel = null;
    this.#message = "";
    this.#draw();
    this.querySelector("[data-tt-open]")?.focus();
  }

  #draw() {
    const props = this.#props;
    if (!props || !this.isConnected) return;
    if (props.startup === true) {
      this.style.display = "block";
      if (this.#saved() && this.#review.status !== "error") {
        this.replaceChildren();
        this.#drawn = null;
        return;
      }
      // Redrawing would take the focus out of the table, so only when something changed.
      if (this.#drawn === this.#review) return;
      this.#drawn = this.#review;
      const top = this.querySelector(".tt-screen")?.scrollTop ?? 0;
      this.replaceChildren(
        TT.el(
          "div",
          { class: "tt-root" },
          TT.reviewScreen({
            ...this.#review,
            onretry: () => void this.#prepare({ restart: !this.#saved() }),
            onconnection: (id) => void this.#useConnection(id),
            onregenerate: () => void this.#prepare({ restart: true, fresh: true }),
            onaccept: () => void this.#accept(),
            onedit: (change) => this.#editDraft(change),
          }),
        ),
      );
      const screen = this.querySelector(".tt-screen");
      if (screen) screen.scrollTop = top;
      return;
    }

    const hidden = !this.#saved() || props.replayActive || props.combatActive;
    this.style.display = hidden ? "none" : "block";
    if (hidden) {
      this.#drawn = null;
      return;
    }
    const state = this.#state();
    const latestId = props.latestAssistant?.id;
    const latest = state.history.find((entry) => entry.messageId === latestId);
    // Marinara passes new props for every streamed word; draw only when something shown here changed, so an open
    // table keeps its focus.
    const signature = this.#signature(state);
    if (signature === this.#drawn) return;
    this.#drawn = signature;

    const focused = this.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
    const top = this.querySelector(".tt-body")?.scrollTop ?? 0;
    const checks = props.isStreaming ? [] : (latest?.checks ?? []);
    this.replaceChildren(
      TT.el(
        "div",
        { class: "tt-root" },
        TT.el(
          "div",
          { class: "tt-bar" },
          TT.el(
            "button",
            { class: "tt-pill", type: "button", "data-tt-open": true, onclick: () => this.#openPanel() },
            this.#obstacle ? "Characters (checks are off)" : "Characters",
          ),
          checks.map((check) =>
            TT.checkCard(
              check,
              latest.changes.filter((change) => change.check === check.id),
              { open: this.#cardOpen, ontoggle: (open) => (this.#cardOpen = open) },
            ),
          ),
        ),
        this.#panel &&
          TT.panel({
            state,
            tab: this.#panel,
            message: this.#message || this.#obstacle,
            disabled: props.isStreaming === true,
            onclose: () => this.#closePanel(),
            ontab: (tab) => {
              this.#panel = tab;
              this.#draw();
              this.querySelector(`[data-tt-tab="${tab}"]`)?.focus();
            },
            onedit: (change) => void this.#edit(change),
          }),
      ),
    );
    const body = this.querySelector(".tt-body");
    if (body) body.scrollTop = top;
    if (focused)
      [...this.querySelectorAll("[aria-label]")].find((node) => node.getAttribute("aria-label") === focused)?.focus();
  }
}

const TT_TAG = "marinara-capability-traits-and-ties";
if (!customElements.get(TT_TAG)) customElements.define(TT_TAG, TraitsAndTies);
