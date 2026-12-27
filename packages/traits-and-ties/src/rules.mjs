// The rules of Traits and Ties, shared by the check tool (server) and the screens (client), so both always show the
// same numbers. Nothing here knows a world: attributes, skills, relationships and events come from the game's own
// record, which the AI wrote for that world and the player accepted.

export const PACKAGE_ID = "traits-and-ties";
export const STATE_KEY = "traitsAndTies";
export const EVENT_VERB = "bond_event";
export const TOOL_NAME = "traits_and_ties_check";

export const ATTRIBUTE_MIN = 1;
export const ATTRIBUTE_MAX = 10;
export const ATTRIBUTE_AVERAGE = 5;
export const FEELING_MIN = 0;
export const FEELING_MAX = 10;
export const BASE_DIFFICULTY = 10;
export const DIFFICULTY_MIN = 5;
export const DIFFICULTY_MAX = 20;
export const UNOPPOSED = Object.freeze({ easy: 8, normal: 12, hard: 16 });

const LIMITS = { attributes: [3, 8], skills: [4, 16], relationships: [2, 6], events: [2, 14] };
const MAX_NAME = 40;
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

/** Feelings a character has: everyone's towards the player, and party members' towards each other. */
export function feelingTargets(person, people) {
  return people.filter((other) => other !== person && !person.player);
}

/**
 * Checks the world the AI wrote. `people` are the real characters, the player first. Problems in the rules
 * themselves are returned, so the request can be made again; a value left out for one character is filled in.
 */
export function readWorld(raw, people) {
  const problems = [];
  const source = isRecord(raw) ? raw : {};
  const readList = (key, read) => {
    const seen = new Set();
    const list = [];
    for (const item of Array.isArray(source[key]) ? source[key] : []) {
      const name = text(item?.name, MAX_NAME);
      if (!name || seen.has(nameKey(name))) continue;
      const value = read(item, name);
      if (!value) continue;
      seen.add(nameKey(name));
      list.push(value);
    }
    const [min, max] = LIMITS[key];
    if (list.length < min) problems.push(`"${key}" needs at least ${min} valid entries; it has ${list.length}.`);
    return list.slice(0, max);
  };

  const attributes = readList("attributes", (item, name) => ({ name, description: text(item.description, MAX_TEXT) }));
  const relationships = readList("relationships", (item, name) => ({
    name,
    description: text(item.description, MAX_TEXT),
    neutral: whole(item.neutral, FEELING_MIN, FEELING_MAX, 0),
  }));

  const relationshipName = (value, where) => {
    if (value === null || value === undefined || value === "") return null;
    const found = findByName(relationships, value);
    if (!found) problems.push(`${where} names the relationship "${text(value, MAX_NAME)}", which is not in the list.`);
    return found?.name ?? null;
  };
  const effect = (value, where) => {
    if (!isRecord(value)) return null;
    const relationship = relationshipName(value.relationship, where);
    const change = whole(value.change, -2, 2, 0);
    return relationship && change ? { relationship, change } : null;
  };

  const skills = readList("skills", (item, name) => {
    const attribute = findByName(attributes, item.attribute);
    if (!attribute) {
      problems.push(`The skill "${name}" uses the attribute "${text(item.attribute, MAX_NAME)}", which is not listed.`);
      return null;
    }
    const opposed = item.opposedBy ? findByName(attributes, item.opposedBy) : null;
    if (opposed === undefined) problems.push(`The skill "${name}" is opposed by an attribute that is not listed.`);
    return {
      name,
      description: text(item.description, MAX_TEXT),
      attribute: attribute.name,
      opposedBy: opposed?.name ?? null,
      helps: relationshipName(item.helps, `The skill "${name}"`),
      hinders: relationshipName(item.hinders, `The skill "${name}"`),
      success: effect(item.success, `The skill "${name}"`),
      failure: effect(item.failure, `The skill "${name}"`),
    };
  });
  const events = readList("events", (item, name) => {
    const changed = effect(item, `The event "${name}"`);
    return changed ? { name, description: text(item.description, MAX_TEXT), ...changed } : null;
  });

  const given = Array.isArray(source.people) ? source.people : [];
  const world = { attributes, skills, relationships, events };
  const cast = people.map(({ name, player }) => {
    const wrote = given.find((item) => nameKey(item?.name) === nameKey(name));
    if (!wrote) problems.push(`"people" has no entry for "${name}".`);
    return { ...newPerson(world, name), player: player === true, wrote };
  });
  for (const person of cast) {
    const values = record(person.wrote?.attributes);
    for (const { name } of attributes) {
      const key = Object.keys(values).find((entry) => nameKey(entry) === nameKey(name));
      person.attributes[name] = whole(values[key], ATTRIBUTE_MIN, ATTRIBUTE_MAX, ATTRIBUTE_AVERAGE);
    }
    const feelings = Array.isArray(person.wrote?.feelings) ? person.wrote.feelings : [];
    for (const other of feelingTargets(person, cast)) {
      const towards = record(feelings.find((item) => nameKey(item?.towards) === nameKey(other.name))?.values);
      person.feelings[other.name] = Object.fromEntries(
        relationships.map(({ name, neutral }) => {
          const key = Object.keys(towards).find((entry) => nameKey(entry) === nameKey(name));
          return [name, whole(towards[key], FEELING_MIN, FEELING_MAX, neutral)];
        }),
      );
    }
  }
  return {
    problems: [...new Set(problems)],
    world,
    people: cast.map(({ wrote: _wrote, ...person }) => person),
  };
}

/** Someone the game had no values for: average attributes, neutral feelings. */
export function newPerson(world, name) {
  return {
    name: text(name, 80),
    player: false,
    attributes: Object.fromEntries(world.attributes.map((attribute) => [attribute.name, ATTRIBUTE_AVERAGE])),
    feelings: {},
  };
}

export function feelingsTowards(world, person, towards) {
  const key = Object.keys(person.feelings).find((name) => nameKey(name) === nameKey(towards));
  const values = key ? person.feelings[key] : {};
  return Object.fromEntries(world.relationships.map(({ name, neutral }) => [name, values[name] ?? neutral]));
}

// ── The game's record ──────────────────────────────────────────────────────

/** The record saved in the chat's metadata, or null while the game has no accepted values. */
export function readSaved(metadata) {
  const saved = record(metadata)[STATE_KEY];
  if (!isRecord(saved) || saved.version !== 1 || !isRecord(saved.world) || !Array.isArray(saved.people)) return null;
  const lists = ["attributes", "skills", "relationships", "events"];
  if (!lists.every((key) => Array.isArray(saved.world[key]))) return null;
  return { ...saved, edits: Array.isArray(saved.edits) ? saved.edits : [] };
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
    feelings: Object.fromEntries(Object.entries(person.feelings ?? {}).map(([name, values]) => [name, { ...values }])),
  }));
}

/** Changes one feeling in place and says what it was and became, or null when nothing moved. */
function changeFeeling(state, { person, towards, relationship, change }) {
  const rule = findByName(state.world.relationships, relationship);
  if (!rule || nameKey(person) === nameKey(towards)) return null;
  let holder = findByName(state.people, person);
  if (holder?.player) return null;
  if (!holder) state.people.push((holder = newPerson(state.world, person)));
  const key = Object.keys(holder.feelings).find((name) => nameKey(name) === nameKey(towards)) ?? text(towards, 80);
  const values = feelingsTowards(state.world, holder, key);
  const before = values[rule.name];
  const after = clamp(before + change, FEELING_MIN, FEELING_MAX);
  holder.feelings[key] = { ...values, [rule.name]: after };
  return { person: holder.name, towards: key, relationship: rule.name, before, after };
}

function applyEdit(state, edit) {
  let person = findByName(state.people, edit.person);
  if (!person) state.people.push((person = newPerson(state.world, edit.person)));
  if (edit.towards) {
    const rule = findByName(state.world.relationships, edit.name);
    if (!rule || person.player) return;
    const key = Object.keys(person.feelings).find((name) => nameKey(name) === nameKey(edit.towards)) ?? edit.towards;
    person.feelings[key] = {
      ...feelingsTowards(state.world, person, key),
      [rule.name]: whole(edit.value, FEELING_MIN, FEELING_MAX, rule.neutral),
    };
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

export function readEvent(message) {
  const args = record(record(message.extra)[`gmVerb:${EVENT_VERB}`]).args;
  return isRecord(args) ? { person: args.who, towards: args.towards, event: args.event } : null;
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

function applyEvent(state, event) {
  const rule = event && findByName(state.world.events, event.event);
  if (!rule) return [];
  const player = state.people.find((person) => person.player)?.name ?? "";
  const person = resolvePerson(state.people, event.person)?.name ?? text(event.person, 80);
  const towards = event.towards
    ? (resolvePerson(state.people, event.towards)?.name ?? text(event.towards, 80))
    : player;
  if (!person || !towards) return [];
  const moved = changeFeeling(state, { person, towards, relationship: rule.relationship, change: rule.change });
  return moved ? [{ ...moved, event: rule.name }] : [];
}

/** Where an edit made now belongs: which reply it was made on, and what that reply had changed by then. */
export function placeEdit(messages, change, now = new Date().toISOString()) {
  const last = messages.at(-1);
  if (!last) return { ...change, made: now };
  return {
    ...change,
    made: now,
    at: last.createdAt,
    swipe: Number(last.activeSwipeIndex) || 0,
    after: readChecks(last).at(-1)?.id ?? null,
    event: readEvent(last) !== null,
  };
}

/** One reply's checks and event in order, with the player's edits on it where they were made. */
function applyReply(state, message, edits) {
  const checks = readChecks(message);
  const swipe = Number(message.activeSwipeIndex) || 0;
  // An edit belongs to the version of the reply that was on screen. The last check seen then names that version even
  // when an earlier one was deleted and the versions are numbered anew. On another version the edit came first.
  const position = (edit) =>
    edit.after ? checks.findIndex((check) => check.id === edit.after) + 1 : edit.swipe === swipe ? 0 : -1;
  const sawEvent = (edit) => edit.event === true && (edit.after ? position(edit) > 0 : position(edit) === 0);
  const changes = [];
  const event = readEvent(message);
  let eventDone = false;
  const doEvent = () => {
    if (!eventDone) changes.push(...applyEvent(state, event));
    eventDone = true;
  };
  const editsAt = (index) => {
    for (const edit of edits) {
      if (Math.max(0, position(edit)) !== index) continue;
      if (sawEvent(edit)) doEvent();
      applyEdit(state, edit);
    }
  };
  editsAt(0);
  checks.forEach((check, index) => {
    changes.push(...applyChecks(state, [check]));
    editsAt(index + 1);
  });
  doEvent();
  return { checks, changes };
}

/**
 * The values as the story on screen left them: where the session started, then every reply's checks and event in
 * order, with the player's edits where they were made. Nothing current is stored, so a reply that is written again,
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
export function measure(state, { actor, skill, target, difficulty }) {
  const attribute = actor.attributes[skill.attribute] ?? ATTRIBUTE_AVERAGE;
  const bonus = { attribute: skill.attribute, value: attribute, amount: attribute - ATTRIBUTE_AVERAGE };
  if (!target) {
    const level = Object.hasOwn(UNOPPOSED, difficulty) ? difficulty : "normal";
    return { bonus, level, parts: [{ kind: "level", level, amount: UNOPPOSED[level] }], difficulty: UNOPPOSED[level] };
  }
  const parts = [{ kind: "base", amount: BASE_DIFFICULTY }];
  if (skill.opposedBy) {
    const value = target.attributes[skill.opposedBy] ?? ATTRIBUTE_AVERAGE;
    parts.push({ kind: "attribute", name: skill.opposedBy, value, amount: value - ATTRIBUTE_AVERAGE });
  }
  // The player's own feelings are the player's to decide, so they are not tracked and move nothing.
  if (!target.player) {
    const feelings = feelingsTowards(state.world, target, actor.name);
    for (const [kind, name, sign] of [
      ["helps", skill.helps, -1],
      ["hinders", skill.hinders, 1],
    ]) {
      if (name) parts.push({ kind, name, value: feelings[name], amount: sign * Math.floor(feelings[name] / 2) || 0 });
    }
  }
  const total = parts.reduce((sum, part) => sum + part.amount, 0);
  return { bonus, level: null, parts, difficulty: clamp(total, DIFFICULTY_MIN, DIFFICULTY_MAX) };
}

/** Decides one check. `roll` is the die's face, thrown by the caller. */
export function decide(state, { id, actor, skill, target, difficulty, roll }) {
  const measured = measure(state, { actor, skill, target, difficulty });
  const total = roll + measured.bonus.amount;
  const success = total >= measured.difficulty;
  const rule = success ? skill.success : skill.failure;
  const effect =
    rule && target && !target.player
      ? { person: target.name, towards: actor.name, relationship: rule.relationship, change: rule.change }
      : null;
  return {
    id,
    skill: skill.name,
    actor: actor.name,
    target: target?.name ?? null,
    ...measured,
    roll,
    total,
    success,
    effect,
  };
}

/** Applies a decided check to the values, for a later check in the same reply. */
export function applyCheck(state, check) {
  return applyChecks(state, [check]);
}
