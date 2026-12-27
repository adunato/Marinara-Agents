// Traits and Ties 0.2.0. Built from packages/traits-and-ties/src by scripts/build-traits-and-ties-package.mjs; edit src/ and rebuild.
// The rules of Traits and Ties, shared by the check tool (server) and the screens (client), so both always show the
// same numbers. Nothing here knows a world: attributes and relationships come from the game's own record, which
// the AI wrote for that world and the player accepted.

const PACKAGE_ID = "traits-and-ties";
const STATE_KEY = "traitsAndTies";
const TOOL_NAME = "traits_and_ties_check";

const ATTRIBUTE_MIN = 1;
const ATTRIBUTE_MAX = 10;
const ATTRIBUTE_AVERAGE = 5;
const FEELING_MIN = 0;
const FEELING_MAX = 10;
const BASE_DIFFICULTY = 12;

const LIMITS = { attributes: [4, 6], relationships: [3, 3] };
const MAX_NAME = 14;
const MAX_TEXT = 160;
// A session starts from the one before it; a longer chain than this is a loop in the data.
const MAX_SESSIONS_BACK = 50;

const isRecord = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, max) : "");
const nameKey = (value) => text(value, 200).normalize("NFKC").toLowerCase();
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const whole = (value, min, max, fallback) =>
  typeof value === "number" && Number.isFinite(value) ? clamp(Math.round(value), min, max) : fallback;
const findByName = (list, name) => {
  const key = nameKey(name);
  return key ? list.find((item) => nameKey(item.name) === key) : undefined;
};

function record(value) {
  if (isRecord(value)) return value;
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// ── What the AI wrote for a world ──────────────────────────────────────────

/**
 * Checks the world the AI wrote. `people` are the real characters, the player first. Problems are returned, so the
 * request can be made again; a value left out for one character is filled in.
 */
function readWorld(raw, people) {
  const problems = [];
  const source = isRecord(raw) ? raw : {};
  const seen = new Set();
  const readList = (key, read) => {
    const list = [];
    for (const item of Array.isArray(source[key]) ? source[key] : []) {
      const name = text(item?.name, MAX_TEXT);
      if (!name || seen.has(nameKey(name))) continue;
      if (!/^\p{L}+$/u.test(name) || name.length > MAX_NAME) {
        problems.push(`"${name}" in "${key}" is not one ordinary word.`);
        continue;
      }
      seen.add(nameKey(name));
      list.push(read(item, name));
    }
    const [min, max] = LIMITS[key];
    if (list.length < min) problems.push(`"${key}" needs at least ${min} valid entries; it has ${list.length}.`);
    return list.slice(0, max);
  };

  const attributes = readList("attributes", (item, name) => ({ name, description: text(item.description, MAX_TEXT) }));
  const relationships = readList("relationships", (item, name) => ({
    name,
    description: text(item.description, MAX_TEXT),
    bad: item.bad === true,
    neutral: whole(item.neutral, FEELING_MIN, FEELING_MAX, 0),
  }));

  const given = Array.isArray(source.people) ? source.people : [];
  const world = { attributes, relationships };
  const read = (values, name, min, max, fallback) => {
    const key = Object.keys(record(values)).find((entry) => nameKey(entry) === nameKey(name));
    return whole(record(values)[key], min, max, fallback);
  };
  const cast = people.map(({ name, player }) => {
    const wrote = given.find((item) => nameKey(item?.name) === nameKey(name));
    if (!wrote) problems.push(`"people" has no entry for "${name}".`);
    return {
      name: text(name, 80),
      player: player === true,
      attributes: Object.fromEntries(
        attributes.map((item) => [
          item.name,
          read(wrote?.attributes, item.name, ATTRIBUTE_MIN, ATTRIBUTE_MAX, ATTRIBUTE_AVERAGE),
        ]),
      ),
      feelings: player
        ? {}
        : Object.fromEntries(
            relationships.map((item) => [
              item.name,
              read(wrote?.feelings, item.name, FEELING_MIN, FEELING_MAX, item.neutral),
            ]),
          ),
    };
  });
  return { problems: [...new Set(problems)], world, people: cast };
}

/** Someone the game had no values for: average attributes, and what people feel for a stranger. */
function newPerson(world, name) {
  return {
    name: text(name, 80),
    player: false,
    attributes: Object.fromEntries(world.attributes.map((attribute) => [attribute.name, ATTRIBUTE_AVERAGE])),
    feelings: Object.fromEntries(world.relationships.map(({ name: feeling, neutral }) => [feeling, neutral])),
  };
}

// ── The game's record ──────────────────────────────────────────────────────

/** A record from 0.1.0, which also had skills, events and feelings between characters: only what is still used. */
function upgrade(saved) {
  const player = saved.people.find((person) => person.player)?.name ?? "";
  const { attributes, relationships } = saved.world;
  const mine = (feelings) =>
    record(Object.entries(record(feelings)).find(([towards]) => nameKey(towards) === nameKey(player))?.[1]);
  return {
    ...saved,
    version: 2,
    world: { attributes, relationships: relationships.map((item) => ({ ...item, bad: false })) },
    people: saved.people.map((person) => ({
      ...person,
      feelings: person.player
        ? {}
        : Object.fromEntries(relationships.map(({ name, neutral }) => [name, mine(person.feelings)[name] ?? neutral])),
    })),
    edits: (saved.edits ?? [])
      .filter((edit) => !edit.towards || nameKey(edit.towards) === nameKey(player))
      .map(({ towards, ...edit }) => ({ ...edit, feeling: Boolean(towards) })),
  };
}

/** The record saved in the chat's metadata, or null while the game has no accepted values. */
function readSaved(metadata) {
  const saved = record(metadata)[STATE_KEY];
  if (!isRecord(saved) || ![1, 2].includes(saved.version) || !isRecord(saved.world)) return null;
  if (![saved.people, saved.world.attributes, saved.world.relationships].every(Array.isArray)) return null;
  return saved.version === 1 ? upgrade(saved) : { ...saved, edits: Array.isArray(saved.edits) ? saved.edits : [] };
}

const sessionNumber = (metadata) => {
  const value = Number(record(metadata).gameSessionNumber);
  return Number.isFinite(value) && value > 0 ? value : 1;
};

// ── Current values ─────────────────────────────────────────────────────────

function copyPeople(people) {
  return people.map((person) => ({
    ...person,
    attributes: { ...person.attributes },
    feelings: { ...person.feelings },
  }));
}

/** Changes how someone feels about the player and says what it was and became, or null when nothing moved. */
function changeFeeling(state, { person, towards, relationship, change }) {
  const rule = findByName(state.world.relationships, relationship);
  // A check saved by 0.1.0 may be about two other characters.
  if (!rule || (towards && !resolvePerson(state.people, towards)?.player)) return null;
  let holder = findByName(state.people, person);
  if (holder?.player) return null;
  if (!holder) state.people.push((holder = newPerson(state.world, person)));
  const before = holder.feelings[rule.name] ?? rule.neutral;
  const after = clamp(before + change, FEELING_MIN, FEELING_MAX);
  holder.feelings[rule.name] = after;
  return { person: holder.name, relationship: rule.name, before, after };
}

function applyEdit(state, edit) {
  let person = findByName(state.people, edit.person);
  if (!person) state.people.push((person = newPerson(state.world, edit.person)));
  if (edit.feeling) {
    const rule = findByName(state.world.relationships, edit.name);
    if (rule && !person.player) person.feelings[rule.name] = whole(edit.value, FEELING_MIN, FEELING_MAX, rule.neutral);
  } else {
    const rule = findByName(state.world.attributes, edit.name);
    if (rule) person.attributes[rule.name] = whole(edit.value, ATTRIBUTE_MIN, ATTRIBUTE_MAX, ATTRIBUTE_AVERAGE);
  }
}

/** The checks saved on the version of a reply that is on screen. The same check asked twice is saved twice. */
function readChecks(message) {
  const saved = record(message.extra).experienceChecks;
  const seen = new Set();
  return (Array.isArray(saved) ? saved : []).flatMap((entry) => {
    const check = entry?.tool === TOOL_NAME ? entry.result?.details : null;
    if (!isRecord(check) || typeof check.id !== "string" || seen.has(check.id)) return [];
    seen.add(check.id);
    return [check];
  });
}

function applyChecks(state, checks) {
  const changes = [];
  for (const check of checks) {
    if (!isRecord(check.effect)) continue;
    const moved = changeFeeling(state, check.effect);
    if (moved) changes.push({ ...moved, check: check.id });
  }
  return changes;
}

/** Where an edit made now belongs: which reply it was made on, and what that reply had changed by then. */
function placeEdit(messages, change, now = new Date().toISOString()) {
  const last = messages.at(-1);
  if (!last) return { ...change, made: now };
  return {
    ...change,
    made: now,
    at: last.createdAt,
    after: readChecks(last).at(-1)?.id ?? null,
  };
}

/** One reply's checks in order, with the player's edits on it where they were made. */
function applyReply(state, message, edits) {
  const checks = readChecks(message);
  // An edit comes after the last check seen when it was made. When that check belongs to another version of the
  // reply, or there was none, the edit came first.
  const position = (edit) => (edit.after ? checks.findIndex((check) => check.id === edit.after) + 1 : 0);
  const editsAt = (index) => {
    for (const edit of edits) if (position(edit) === index) applyEdit(state, edit);
  };
  const changes = [];
  editsAt(0);
  checks.forEach((check, index) => {
    changes.push(...applyChecks(state, [check]));
    editsAt(index + 1);
  });
  return { checks, changes };
}

/**
 * The values as the story on screen left them: where the session started, then every reply's checks in order, with the player's edits where they were made. Nothing current is stored, so a reply that is written again,
 * switched or deleted takes its changes with it. The player's own edits stay when their reply is deleted. A restored
 * checkpoint goes back to the values at the time it was saved.
 *
 * `before` stops ahead of a reply that is being written again; `until` leaves out everything made later.
 */
function replay(saved, messages, { before = null, until = null } = {}) {
  const state = { world: saved.world, people: copyPeople(saved.people) };
  const history = [];
  const edits = saved.edits.filter((edit) => !until || !edit.made || edit.made <= until);
  const present = new Set(messages.map((message) => message.createdAt));
  let homeless = edits.filter((edit) => edit.at && !present.has(edit.at));
  const settle = (time) => {
    for (const edit of homeless) if (time === null || edit.at < time) applyEdit(state, edit);
    homeless = homeless.filter((edit) => time !== null && edit.at >= time);
  };
  for (const edit of edits) if (!edit.at) applyEdit(state, edit);
  for (const [index, message] of messages.entries()) {
    if (until && message.createdAt > until) continue;
    settle(message.createdAt);
    const own = edits.filter((edit) => edit.at === message.createdAt);
    if (before !== null && message.id === before) {
      for (const edit of own) applyEdit(state, edit);
      return { ...state, history };
    }
    const extra = record(message.extra);
    if (extra.gameStateAnchor === "checkpoint_restore" && typeof extra.checkpointCreatedAt === "string") {
      state.people = replay(saved, messages.slice(0, index), { until: extra.checkpointCreatedAt }).people;
    }
    const { checks, changes } = applyReply(state, message, own);
    if (checks.length || changes.length) history.push({ messageId: message.id, checks, changes });
  }
  settle(null);
  return { ...state, history };
}

/**
 * Loads a chat's record with its people as they were when this session started. A new session is a new chat with a
 * copy of the metadata and none of the messages, so its people start where the session before it ended.
 */
async function loadSession(chat, loadChat, loadMessages, depth = 0) {
  const metadata = record(chat.metadata);
  const saved = readSaved(metadata);
  if (!saved) return null;
  const session = sessionNumber(metadata);
  if (session <= (saved.session ?? 1) || !saved.chatId || saved.chatId === chat.id) return saved;
  const next = { ...saved, session, chatId: chat.id };
  const previous = depth < MAX_SESSIONS_BACK ? await loadChat(saved.chatId) : null;
  const start = previous && (await loadSession(previous, loadChat, loadMessages, depth + 1));
  if (!start) return next;
  return { ...next, people: replay(start, await loadMessages(previous.id)).people, edits: [] };
}

// ── Checks ─────────────────────────────────────────────────────────────────

/** Finds who the narrator means: the full name, a word for the player, or a part of it that fits one person only. */
function resolvePerson(people, name) {
  const exact = findByName(people, name);
  if (exact) return exact;
  if (/^(?:player|the player|user|you)$/u.test(nameKey(name))) return people.find((person) => person.player);
  const words = nameKey(name).split(" ").filter(Boolean);
  if (words.length === 0) return undefined;
  const near = people.filter((person) => {
    const own = nameKey(person.name).split(" ");
    return words.every((word) => own.includes(word)) || own.every((word) => words.includes(word));
  });
  return near.length === 1 ? near[0] : undefined;
}

/** The difficulty and bonus of one attempt, with every part named. No dice yet. */
function measure(state, { actor, attribute, target, relationship }) {
  const value = actor.attributes[attribute.name] ?? ATTRIBUTE_AVERAGE;
  const parts = [{ kind: "base", amount: BASE_DIFFICULTY }];
  if (relationship) {
    const feeling = target.feelings[relationship.name] ?? relationship.neutral;
    const half = Math.floor(feeling / 2);
    parts.push({
      kind: "relationship",
      name: relationship.name,
      value: feeling,
      amount: relationship.bad ? half : -half || 0,
    });
  }
  return {
    bonus: { attribute: attribute.name, value, amount: value - ATTRIBUTE_AVERAGE },
    parts,
    difficulty: parts.reduce((sum, part) => sum + part.amount, 0),
  };
}

/** Decides one check. `roll` is the die's face, thrown by the caller. */
function decide(state, { id, actor, attribute, target, relationship, roll }) {
  const measured = measure(state, { actor, attribute, target, relationship });
  const total = roll + measured.bonus.amount;
  const success = total >= measured.difficulty;
  return {
    id,
    attribute: attribute.name,
    relationship: relationship?.name ?? null,
    actor: actor.name,
    target: target?.name ?? null,
    ...measured,
    roll,
    total,
    success,
    // Success brings the two closer, failure pushes them apart; for a bad feeling that is the other way round.
    effect: relationship
      ? { person: target.name, relationship: relationship.name, change: success !== relationship.bad ? 1 : -1 }
      : null,
  };
}

/** Applies a decided check to the values, for a later check in the same reply. */
function applyCheck(state, check) {
  return applyChecks(state, [check]);
}

// The check tool and the narrator's instructions. The rules are in rules.mjs, which the build puts above this file.
import { randomInt, randomUUID } from "node:crypto";

const MAX_REPLIES_KEPT = 100;
const MAX_STATUS_PEOPLE = 24;

const parse = (value) => {
  if (typeof value !== "string") return value && typeof value === "object" ? value : {};
  try {
    return JSON.parse(value) ?? {};
  } catch {
    return {};
  }
};
const list = (names) => names.map((name) => `"${name}"`).join(", ");

/** How to ask for a check. It names only what stays the same all game, so providers can cache it. */
export function buildInstructions(world) {
  const lines = (items) => items.map((item) => `  - "${item.name}"${item.description ? `: ${item.description}` : ""}`);
  return [
    `CHECKS: Whenever anyone attempts something whose outcome is uncertain and matters, call the ${TOOL_NAME} tool BEFORE you write how it turns out. This covers social attempts (persuading, flirting, lying) as much as physical ones. Do not check what is certain, trivial or impossible, and never check the same attempt twice.`,
    `- Call the tool first, with no story text before it. It answers success or failure; then write one scene that shows exactly that result. The difficulty, the dice and any change in the relationship are handled for you: never invent, mention or hint at numbers, dice or difficulty in the story.`,
    `- attribute: the one of these that matters most for the attempt, spelled exactly:`,
    ...lines(world.attributes),
    `- target: the character the player tries it on. Leave it out when it is not about anyone.`,
    `- relationship: with a target, the one of these feelings towards the player that matters most, spelled exactly:`,
    ...lines(world.relationships),
    `- actor: who attempts it. Leave it out for the player.`,
  ].join("\n");
}

/** What everyone is like and how they feel about the player, in numbers the narrator can play. */
export function buildStatus(state) {
  const people = state.people.slice(0, MAX_STATUS_PEOPLE);
  const values = (all) =>
    Object.entries(all)
      .map(([name, value]) => `${name} ${value}`)
      .join(", ");
  const player = people.find((person) => person.player)?.name ?? "the player";
  const others = people.filter((person) => !person.player);
  return [
    `WHAT PEOPLE ARE LIKE, from 1 to 10, 5 being average. Play them accordingly; never state a number in the story.`,
    ...people.map((person) => `- ${person.name}: ${values(person.attributes)}`),
    ...(others.length
      ? [
          `HOW PEOPLE FEEL ABOUT ${player}, from 0 to 10. Let how they behave towards ${player} follow it.`,
          ...others.map((person) => `- ${person.name}: ${values(person.feelings)}`),
        ]
      : []),
  ].join("\n");
}

export function createChecks(persistence, { rollDie = () => randomInt(1, 21), newId = randomUUID } = {}) {
  // Checks already decided for a reply that is not saved yet, by the reply's key. A question asked twice gets the same
  // answer, and one asked again after a failed attempt the same die, so nothing can be rolled until it succeeds.
  const decided = new Map();

  const loadState = async (chatId, turn) => {
    const chat = await persistence.getChat(chatId);
    if (!chat || parse(chat.metadata).gameExperienceId !== PACKAGE_ID) return null;
    const saved = await loadSession(chat, persistence.getChat, persistence.listMessages);
    if (!saved) return null;
    const messages = await persistence.listMessages(chatId);
    return { chat, state: replay(saved, messages, { before: turn?.regenerateMessageId ?? null }) };
  };

  const check = async (args, { chatId, turn }) => {
    const loaded = await loadState(chatId, turn);
    if (!loaded) return { error: "Checks are not available in this chat. Go on without one." };
    const { state, chat } = loaded;
    const pick = (items, name) => items.find((item) => nameKey(item.name) === nameKey(name));
    const attribute = pick(state.world.attributes, args.attribute);
    if (!attribute) {
      return {
        error: `There is no attribute "${args.attribute}". Use one of: ${list(state.world.attributes.map((item) => item.name))}.`,
      };
    }
    const player = state.people.find((person) => person.player);
    // People the game's own list knows but nobody has checked against yet.
    const npcs = parse(chat.metadata).gameNpcs;
    const known = [
      ...state.people,
      ...(Array.isArray(npcs) ? npcs : [])
        .filter((npc) => typeof npc?.name === "string" && npc.name.trim() && !resolvePerson(state.people, npc.name))
        .map((npc) => newPerson(state.world, npc.name)),
    ];
    const unknown = (name) => ({
      error: `Nobody here is called "${name}". Known people: ${list(known.map((person) => person.name))}. If this is someone new to the story, call again with new_person true.`,
    });
    const find = (name) =>
      resolvePerson(known, name) ?? (args.new_person === true ? newPerson(state.world, name) : undefined);
    const actor = args.actor?.trim() ? find(args.actor) : player;
    if (!actor) return unknown(args.actor);
    const target = args.target?.trim() ? find(args.target) : null;
    if (target === undefined) return unknown(args.target);
    if (target && nameKey(target.name) === nameKey(actor.name)) {
      return { error: "The actor cannot be their own target. Leave target out when nobody resists." };
    }

    // Only feelings towards the player exist, so only the player's own attempts on someone use one.
    const uses = actor.player && target;
    const relationship = uses ? pick(state.world.relationships, args.relationship ?? "") : null;
    if (relationship === undefined) {
      return {
        error: `Say which relationship matters. Use one of: ${list(state.world.relationships.map((item) => item.name))}.`,
      };
    }

    const replyKey = turn?.replyKey ?? null;
    const earlier = (replyKey && decided.get(replyKey)) || [];
    const question = [attribute.name, actor.name, target?.name ?? ""].map(nameKey).join("|");
    const attempt = turn?.attemptId ?? null;
    const asked = earlier.find((item) => item.question === question);
    let entry = asked?.attempt === attempt ? asked : null;
    if (!entry) {
      // Only what this attempt asked for will be saved with the reply, so only that counts.
      for (const item of earlier) if (item.attempt === attempt) applyCheck(state, item.details);
      // Copies in `known` are not in the state, so read the person again after the earlier checks.
      const fresh = (person) =>
        person && (state.people.find((one) => nameKey(one.name) === nameKey(person.name)) ?? person);
      const details = decide(state, {
        id: asked?.details.id ?? newId(),
        actor: fresh(actor),
        attribute,
        target: fresh(target),
        relationship,
        roll: asked?.details.roll ?? rollDie(),
      });
      entry = { question, attempt, details };
      if (replyKey) {
        decided.delete(replyKey);
        decided.set(replyKey, [...earlier.filter((item) => item !== asked), entry]);
        if (decided.size > MAX_REPLIES_KEPT) decided.delete(decided.keys().next().value);
      }
    }
    const { details } = entry;
    return {
      result: details.success ? "success" : "failure",
      attribute: details.attribute,
      actor: details.actor,
      ...(details.target ? { target: details.target } : {}),
      write: details.success
        ? "Write the scene so that this attempt succeeds."
        : "Write the scene so that this attempt fails.",
      // Kept with the reply and shown to the player; the Engine leaves it out of what the model reads.
      details,
    };
  };

  const context = async ({ chatId, chatMeta, turn }) => {
    if (chatMeta?.gameExperienceId !== PACKAGE_ID || !readSaved(chatMeta)) return null;
    const loaded = await loadState(chatId, turn);
    if (!loaded) return null;
    return {
      text: "",
      provides: {
        checks: { instructions: buildInstructions(loaded.state.world), status: buildStatus(loaded.state) },
      },
    };
  };

  return { check, context };
}

export async function activate({ api }) {
  const checks = createChecks(api.runtime.persistence);
  const releases = [
    api.registerPromptContext(checks.context),
    api.registerTool({
      name: "check",
      description:
        "Only for games that use Traits and Ties: decide whether an uncertain attempt succeeds, before writing how it turns out. Returns success or failure. Works out the difficulty and rolls the dice itself.",
      parameters: {
        type: "object",
        properties: {
          attribute: {
            type: "string",
            maxLength: 80,
            description: "The attribute that matters most for the attempt, from the game's list, spelled exactly.",
          },
          relationship: {
            type: "string",
            maxLength: 80,
            description:
              "With a target: the feeling towards the player that matters most, from the game's list, spelled exactly.",
          },
          target: {
            type: "string",
            maxLength: 80,
            description: "The character the player tries it on. Leave out when it is not about anyone.",
          },
          actor: { type: "string", maxLength: 80, description: "Who attempts it. Leave out for the player." },
          new_person: {
            type: "boolean",
            description: "True when the target or actor has only just appeared in the story.",
          },
        },
        required: ["attribute"],
        additionalProperties: false,
      },
      handler: checks.check,
    }),
  ];
  return () => releases.forEach((release) => release?.());
}
