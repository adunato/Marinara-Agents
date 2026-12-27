// The rules of Traits and Ties, shared by the check tool (server) and the screens (client), so both always show the
// same numbers. Nothing here knows a world: attributes and relationships come from the game's own record, which
// the AI wrote for that world and the player accepted.

export const PACKAGE_ID = "traits-and-ties";
export const STATE_KEY = "traitsAndTies";
export const TOOL_NAME = "traits_and_ties_check";

export const ATTRIBUTE_MIN = 1;
export const ATTRIBUTE_MAX = 10;
export const ATTRIBUTE_AVERAGE = 5;
export const FEELING_MIN = 0;
export const FEELING_MAX = 10;
export const BASE_DIFFICULTY = 12;

const LIMITS = { attributes: [4, 6], relationships: [3, 3] };
const MAX_NAME = 14;
const MAX_TEXT = 160;
// A session starts from the one before it; a longer chain than this is a loop in the data.
const MAX_SESSIONS_BACK = 50;

const isRecord = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, max) : "");
export const nameKey = (value) => text(value, 200).normalize("NFKC").toLowerCase();
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const whole = (value, min, max, fallback) =>
  typeof value === "number" && Number.isFinite(value) ? clamp(Math.round(value), min, max) : fallback;
const findByName = (list, name) => {
  const key = nameKey(name);
  return key ? list.find((item) => nameKey(item.name) === key) : undefined;
};

export function record(value) {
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
export function readWorld(raw, people) {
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
export function newPerson(world, name) {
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
export function readSaved(metadata) {
  const saved = record(metadata)[STATE_KEY];
  if (!isRecord(saved) || ![1, 2].includes(saved.version) || !isRecord(saved.world)) return null;
  if (![saved.people, saved.world.attributes, saved.world.relationships].every(Array.isArray)) return null;
  return saved.version === 1 ? upgrade(saved) : { ...saved, edits: Array.isArray(saved.edits) ? saved.edits : [] };
}

export const sessionNumber = (metadata) => {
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
export function readChecks(message) {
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
export function placeEdit(messages, change, now = new Date().toISOString()) {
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
export function replay(saved, messages, { before = null, until = null } = {}) {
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
export async function loadSession(chat, loadChat, loadMessages, depth = 0) {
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
export function resolvePerson(people, name) {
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
export function measure(state, { actor, attribute, target, relationship }) {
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
export function decide(state, { id, actor, attribute, target, relationship, roll }) {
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
export function applyCheck(state, check) {
  return applyChecks(state, [check]);
}
