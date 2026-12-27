// What is drawn: tables of values, a check's working, the review screen and the panel.

const PART_LABELS = {
  base: () => "Starting difficulty",
  relationship: (part, check) => `${check.target}'s ${part.name} ${part.value}`,
};

/** "Charm and Trust with Mira": what a check used. A check from 0.1.0 names its skill. */
TT.checkName = (check) => {
  const used = [check.attribute ?? check.skill, check.relationship].filter(Boolean).join(" and ");
  return check.target ? `${used} with ${check.target}` : used;
};

/** One check: a line, and its whole calculation when opened. */
TT.checkCard = (check, changes = [], { open = false, ontoggle } = {}) => {
  const { el, signed } = TT;
  const outcome = check.success ? "success" : "failure";
  const who = check.byPlayer === false ? `${check.actor}: ` : "";
  const row = (label, value, className) => [
    el("dt", { class: className }, label),
    el("dd", { class: className }, value),
  ];
  const card = el(
    "details",
    { class: "tt-check", open },
    el(
      "summary",
      {},
      el(
        "span",
        {},
        `${who}${TT.checkName(check)}: ${check.total} vs ${check.difficulty}, `,
        el("strong", { class: check.success ? "tt-good" : "tt-bad" }, outcome),
      ),
    ),
    el(
      "div",
      { class: "tt-sum" },
      el(
        "dl",
        {},
        check.parts.map((part) =>
          row(
            PART_LABELS[part.kind]?.(part, check) ?? part.kind,
            part.kind === "base" ? part.amount : signed(part.amount),
          ),
        ),
        row("Difficulty", check.difficulty, "tt-total"),
        row("Die roll (1 to 20)", check.roll),
        row(`${check.actor}: ${check.bonus.attribute} ${check.bonus.value}`, signed(check.bonus.amount)),
        row("Result", check.total, "tt-total"),
      ),
      changes.map((change) => el("p", {}, TT.changeText(change))),
      check.effect &&
        changes.length === 0 &&
        el("p", { class: "tt-muted" }, "The relationship did not change: the number was already at its limit."),
    ),
  );
  if (ontoggle) card.addEventListener("toggle", () => ontoggle(card.open));
  return card;
};

TT.changeText = (change) => `${change.person}'s ${change.relationship} ${change.before} → ${change.after}`;

const valueInput = (label, value, min, max, disabled, onvalue) => {
  let shown = value;
  const input = TT.el("input", {
    class: "tt-value",
    type: "number",
    inputmode: "numeric",
    min,
    max,
    step: 1,
    "aria-label": label,
    disabled,
    onchange: () => {
      const next = input.value.trim() === "" ? NaN : Number(input.value);
      if (!Number.isFinite(next)) {
        input.value = String(shown);
        return;
      }
      const kept = Math.min(max, Math.max(min, Math.round(next)));
      input.value = String(kept);
      if (kept === shown) return;
      shown = kept;
      onvalue(kept);
    },
  });
  input.value = String(value);
  return input;
};

const table = (headings, rows) =>
  TT.el(
    "div",
    { class: "tt-scroll" },
    TT.el(
      "table",
      { class: "tt-table" },
      TT.el(
        "thead",
        {},
        TT.el(
          "tr",
          {},
          headings.map((heading, index) => TT.el("th", { scope: "col", class: index ? "tt-num" : null }, heading)),
        ),
      ),
      TT.el("tbody", {}, rows),
    ),
  );

/** `edit({ person, feeling, name, value })` is called for every value the player changes. */
TT.attributesTable = (state, { edit, disabled }) =>
  table(
    ["", ...state.world.attributes.map((attribute) => TT.el("span", { title: attribute.description }, attribute.name))],
    state.people.map((person) =>
      TT.el(
        "tr",
        {},
        TT.el("th", { scope: "row" }, person.name, person.player && TT.el("span", { class: "tt-muted" }, " (you)")),
        state.world.attributes.map(({ name }) =>
          TT.el(
            "td",
            { class: "tt-num" },
            valueInput(
              `${person.name}: ${name}`,
              person.attributes[name] ?? ATTRIBUTE_AVERAGE,
              ATTRIBUTE_MIN,
              ATTRIBUTE_MAX,
              disabled,
              (value) => edit({ person: person.name, name, value }),
            ),
          ),
        ),
      ),
    ),
  );

TT.feelingsTable = (state, { edit, disabled, latest = [] }) => {
  const others = state.people.filter((person) => !person.player);
  if (others.length === 0)
    return TT.el("p", { class: "tt-muted" }, "Nobody yet. People appear here when you meet them.");
  const bad = state.world.relationships.filter((item) => item.bad).map((item) => item.name);
  return [
    table(
      ["", ...state.world.relationships.map((item) => TT.el("span", { title: item.description }, item.name))],
      others.map((person) =>
        TT.el(
          "tr",
          {},
          TT.el("th", { scope: "row" }, person.name),
          state.world.relationships.map(({ name, neutral }) => {
            const moved = latest.find((change) => change.person === person.name && change.relationship === name);
            return TT.el(
              "td",
              { class: "tt-num" },
              valueInput(
                `${person.name} feels: ${name}`,
                person.feelings[name] ?? neutral,
                FEELING_MIN,
                FEELING_MAX,
                disabled,
                (value) => edit({ person: person.name, feeling: true, name, value }),
              ),
              moved && TT.el("div", { class: "tt-changed" }, `was ${moved.before}`),
            );
          }),
        ),
      ),
    ),
    bad.length > 0 && TT.el("p", { class: "tt-muted" }, `A high ${bad.join(" or ")} makes things harder for you.`),
  ];
};

/** The screen before Start Game. */
TT.reviewScreen = ({
  status,
  message,
  draft,
  saving,
  connections = [],
  onretry,
  onconnection,
  onregenerate,
  onaccept,
  onedit,
}) => {
  const { el } = TT;
  if (status !== "review") {
    const failed = status === "error" || status === "blocked";
    return el(
      "div",
      { class: "tt-screen" },
      el(
        "div",
        { class: "tt-page" },
        el(
          "div",
          { class: "tt-wait", role: failed ? "alert" : "status" },
          el(
            "h2",
            {},
            status === "blocked"
              ? "Traits and Ties cannot run here"
              : failed
                ? "The values could not be created"
                : "Creating attributes and relationships",
          ),
          el("p", { class: failed ? "tt-error" : "tt-muted" }, message),
          connections.length > 0 &&
            el(
              "p",
              {},
              el(
                "select",
                {
                  class: "tt-btn",
                  "aria-label": "Connection for this game",
                  onchange: (event) => event.target.value && onconnection(event.target.value),
                },
                el("option", { value: "" }, "Choose a connection that can use tools"),
                connections.map(({ id, name }) => el("option", { value: id }, name)),
              ),
            ),
          failed &&
            el(
              "p",
              {},
              el(
                "button",
                { class: "tt-btn tt-main", type: "button", onclick: onretry },
                status === "blocked" ? "Check again" : "Try again",
              ),
            ),
        ),
      ),
    );
  }
  const tables = { edit: onedit, disabled: saving };
  return el(
    "div",
    { class: "tt-screen" },
    el(
      "div",
      { class: "tt-page" },
      el(
        "header",
        {},
        el("h2", {}, "Attributes and relationships for this world"),
        el(
          "p",
          { class: "tt-muted" },
          "The AI made these for your world. Change any number, then accept to start the game.",
        ),
      ),
      el("section", {}, el("h3", {}, "Attributes, from 1 to 10"), TT.attributesTable(draft, tables)),
      draft.people.length > 1 &&
        el("section", {}, el("h3", {}, "How they feel about you, from 0 to 10"), TT.feelingsTable(draft, tables)),
      el(
        "div",
        { class: "tt-actions" },
        message && el("span", { class: "tt-grow tt-bad", role: "alert" }, message),
        el("button", { class: "tt-btn", type: "button", disabled: saving, onclick: onregenerate }, "Regenerate"),
        el(
          "button",
          { class: "tt-btn tt-main", type: "button", disabled: saving, onclick: onaccept },
          saving ? "Saving…" : "Accept",
        ),
      ),
    ),
  );
};

const TABS = [
  ["people", "People"],
  ["checks", "Checks"],
];

/** The panel during play. */
TT.panel = ({ state, tab, message, disabled, onclose, ontab, onedit }) => {
  const { el } = TT;
  const body = {
    people: () => {
      const latest = state.history.at(-1)?.changes ?? [];
      const tables = { edit: onedit, disabled, latest };
      return [
        el("section", {}, el("h3", {}, "Attributes, from 1 to 10"), TT.attributesTable(state, tables)),
        el("section", {}, el("h3", {}, "How they feel about you, from 0 to 10"), TT.feelingsTable(state, tables)),
        el("p", { class: "tt-muted" }, "Changes you make here count from the next check."),
      ];
    },
    checks: () =>
      state.history.length
        ? state.history.toReversed().flatMap(({ checks, changes }) => [
            ...checks.toReversed().map((check) =>
              TT.checkCard(
                check,
                changes.filter((change) => change.check === check.id),
              ),
            ),
          ])
        : el("p", { class: "tt-muted" }, "No checks yet."),
  }[tab]();
  return el(
    "div",
    { class: "tt-panel", onclick: (event) => event.target === event.currentTarget && onclose() },
    el(
      "div",
      { class: "tt-sheet", role: "dialog", "aria-modal": true, "aria-label": "Characters and relationships" },
      el(
        "div",
        { class: "tt-head" },
        el("h2", {}, "Characters and relationships"),
        el("button", { class: "tt-btn", type: "button", "data-tt-close": true, onclick: onclose }, "Close"),
      ),
      el(
        "div",
        { class: "tt-tabs", role: "tablist" },
        TABS.map(([id, label]) =>
          el(
            "button",
            {
              type: "button",
              role: "tab",
              "data-tt-tab": id,
              "aria-selected": String(id === tab),
              onclick: () => ontab(id),
            },
            label,
          ),
        ),
      ),
      message && el("p", { class: "tt-error", role: "alert", style: "margin:.75rem .75rem 0" }, message),
      el("div", { class: "tt-body", role: "tabpanel" }, body),
    ),
  );
};
