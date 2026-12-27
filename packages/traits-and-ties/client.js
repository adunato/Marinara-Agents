// Traits and Ties 0.1.0. Built from packages/traits-and-ties/src by scripts/build-traits-and-ties-package.mjs; edit src/ and rebuild.
(() => {
"use strict";
// The rules of Traits and Ties, shared by the check tool (server) and the screens (client), so both always show the
// same numbers. Nothing here knows a world: attributes, skills, relationships and events come from the game's own
// record, which the AI wrote for that world and the player accepted.

const PACKAGE_ID = "traits-and-ties";
const STATE_KEY = "traitsAndTies";
const EVENT_VERB = "bond_event";
const TOOL_NAME = "traits_and_ties_check";

const ATTRIBUTE_MIN = 1;
const ATTRIBUTE_MAX = 10;
const ATTRIBUTE_AVERAGE = 5;
const FEELING_MIN = 0;
const FEELING_MAX = 10;
const BASE_DIFFICULTY = 10;
const DIFFICULTY_MIN = 5;
const DIFFICULTY_MAX = 20;
const UNOPPOSED = Object.freeze({ easy: 8, normal: 12, hard: 16 });

const LIMITS = { attributes: [3, 8], skills: [4, 16], relationships: [2, 6], events: [2, 14] };
const MAX_NAME = 40;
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

/** Feelings a character has: everyone's towards the player, and party members' towards each other. */
function feelingTargets(person, people) {
  return people.filter((other) => other !== person && !person.player);
}

/**
 * Checks the world the AI wrote. `people` are the real characters, the player first. Problems in the rules
 * themselves are returned, so the request can be made again; a value left out for one character is filled in.
 */
function readWorld(raw, people) {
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
function newPerson(world, name) {
  return {
    name: text(name, 80),
    player: false,
    attributes: Object.fromEntries(world.attributes.map((attribute) => [attribute.name, ATTRIBUTE_AVERAGE])),
    feelings: {},
  };
}

function feelingsTowards(world, person, towards) {
  const key = Object.keys(person.feelings).find((name) => nameKey(name) === nameKey(towards));
  const values = key ? person.feelings[key] : {};
  return Object.fromEntries(world.relationships.map(({ name, neutral }) => [name, values[name] ?? neutral]));
}

// ── The game's record ──────────────────────────────────────────────────────

/** The record saved in the chat's metadata, or null while the game has no accepted values. */
function readSaved(metadata) {
  const saved = record(metadata)[STATE_KEY];
  if (!isRecord(saved) || saved.version !== 1 || !isRecord(saved.world) || !Array.isArray(saved.people)) return null;
  const lists = ["attributes", "skills", "relationships", "events"];
  if (!lists.every((key) => Array.isArray(saved.world[key]))) return null;
  return { ...saved, edits: Array.isArray(saved.edits) ? saved.edits : [] };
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

function readEvent(message) {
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
function placeEdit(messages, change, now = new Date().toISOString()) {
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
function measure(state, { actor, skill, target, difficulty }) {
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
function decide(state, { id, actor, skill, target, difficulty, roll }) {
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
function applyCheck(state, check) {
  return applyChecks(state, [check]);
}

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

// Creating a game's values: one AI request after the world exists, checked by the rules module.
const REQUEST_TEXT_MAX = 7_800;

TT.instructions = `You design the character values for a role-playing game. You get a finished world and its characters. Invent attributes, skills, relationship values and events that fit THIS world and these people, not a generic fantasy set: a school romance, a heist and a horror story need different ones.

Reply with one JSON object and nothing else:
{
  "attributes": [{ "name": "", "description": "" }],
  "relationships": [{ "name": "", "description": "", "neutral": 0 }],
  "skills": [{ "name": "", "description": "", "attribute": "", "opposedBy": "", "helps": "", "hinders": "", "success": { "relationship": "", "change": 1 }, "failure": { "relationship": "", "change": -1 } }],
  "events": [{ "name": "", "description": "", "relationship": "", "change": 1 }],
  "people": [{ "name": "", "attributes": { "<attribute>": 5 }, "feelings": [{ "towards": "", "values": { "<relationship>": 0 } }] }]
}

Rules:
- attributes: 4 to 6. Numbers from 1 to 10, where 5 is an average person in this world. Include what matters socially as well as physically or mentally.
- relationships: 3 to 5 kinds of feeling one person has for another, each from 0 to 10, such as a warm one, a tense one and one special to this story. neutral is the value for someone they have just met.
- skills: 8 to 14 things people in this story will attempt. attribute is the one the attempt uses. opposedBy is the attribute of the other person that resists it, or null when nobody resists. helps is the relationship that makes it easier when high, hinders the one that makes it harder when high; use null when none fits. success and failure say how the other person's feelings change after the attempt, by 1 or 2 up or down, or null for no change. Cover social, practical and risky attempts.
- events: 6 to 10 important things that can happen between people without a check, such as a promise broken or a life saved, each changing one relationship by 1 or 2 up or down.
- people: every character listed, with exactly the same names, and all attributes. Base the numbers on who they are: give clear strengths and weaknesses, not all 5s. feelings: for each character except the player, one entry towards the player and one towards each other character except the player, from what the story says about them now.
- Names are 1 to 3 words. Descriptions are one short sentence. In skills and events, use attribute and relationship names exactly as you listed them.
- Write names and descriptions in the language of the world description.`;

const cardData = (row) => {
  const data = typeof row?.data === "string" ? JSON.parse(row.data) : row?.data;
  return data && typeof data === "object" ? data : {};
};
const describe = (source) =>
  ["description", "personality", "backstory", "appearance", "scenario"]
    .map((key) => (typeof source?.[key] === "string" ? source[key].trim() : ""))
    .filter(Boolean)
    .join("\n");

/** Shares what room there is evenly: short texts keep theirs whole and leave the rest to the long ones. */
TT.shorten = (texts, room) => {
  let left = Math.max(0, room);
  const result = texts.slice();
  const order = texts.map((_, index) => index).sort((a, b) => texts[a].length - texts[b].length);
  order.forEach((index, done) => {
    const share = Math.floor(left / (order.length - done));
    if (result[index].length > share) result[index] = `${result[index].slice(0, Math.max(0, share - 1))}…`;
    left -= Math.min(left, result[index].length);
  });
  return result;
};

/** The game's own people, the player first, with what their cards say. */
TT.loadCast = async (chat, meta) => {
  const setup = meta.gameSetupConfig ?? {};
  const personaId = chat.personaId || setup.personaId;
  const persona = personaId ? await TT.request(`/characters/personas/${encodeURIComponent(personaId)}`) : null;
  const ids = Array.isArray(meta.gamePartyCharacterIds)
    ? meta.gamePartyCharacterIds
    : typeof chat.characterIds === "string"
      ? JSON.parse(chat.characterIds)
      : (chat.characterIds ?? []);
  const party = await Promise.all(
    ids
      .filter((id) => typeof id === "string" && !id.startsWith("npc:"))
      .map(async (id) => cardData(await TT.request(`/characters/${encodeURIComponent(id)}`))),
  );
  const cards = Array.isArray(meta.gameCharacterCards) ? meta.gameCharacterCards : [];
  const cast = [{ name: persona?.name || "Player", player: true, about: describe(persona) }];
  for (const card of party) {
    if (card.name && !cast.some((person) => nameKey(person.name) === nameKey(card.name)))
      cast.push({ name: card.name, player: false, about: describe(card) });
  }
  return cast.map((person) => {
    const card = cards.find((item) => nameKey(item?.name) === nameKey(person.name)) ?? {};
    const inGame = [
      card.shortDescription,
      card.class,
      ...["abilities", "strengths", "weaknesses"].map((key) =>
        Array.isArray(card[key]) && card[key].length ? `${key}: ${card[key].join(", ")}` : "",
      ),
    ];
    return {
      ...person,
      about: [...inGame.filter((part) => typeof part === "string" && part), person.about].join("\n"),
    };
  });
};

TT.buildRequest = (meta, cast) => {
  const setup = meta.gameSetupConfig ?? {};
  const facts = [
    ["Genre", setup.genre],
    ["Setting", setup.setting],
    ["Tone", setup.tone],
    ["What the player wants", setup.playerGoals],
    ["World", meta.gameWorldOverview],
  ].filter(([, value]) => typeof value === "string" && value.trim());
  const npcs = (Array.isArray(meta.gameNpcs) ? meta.gameNpcs : []).map((npc) => npc?.name).filter(Boolean);
  const heads = cast.map((person) => `## ${person.name}${person.player ? " (the player)" : ""}\n`);
  const fixed = [
    ...facts.map(([label]) => `${label}: \n`),
    "\nCHARACTERS\n",
    ...heads.map((head) => `${head}\n`),
    npcs.length ? `\nOther people in this world, for flavour only: ${npcs.slice(0, 20).join(", ").slice(0, 600)}` : "",
  ];
  const room = REQUEST_TEXT_MAX - fixed.join("").length;
  const texts = TT.shorten([...facts.map(([, value]) => value.trim()), ...cast.map((person) => person.about)], room);
  return [
    ...facts.map(([label], index) => `${label}: ${texts[index]}`),
    "\nCHARACTERS",
    ...heads.map((head, index) => `${head}${texts[facts.length + index]}`),
    fixed.at(-1),
  ].join("\n");
};

/** Asks for the values. A reply that breaks the rules is asked for once more, saying what was wrong. */
TT.createWorld = async (chatId, meta, cast) => {
  const userContent = TT.buildRequest(meta, cast);
  let problems = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const instructions = problems.length
      ? `${TT.instructions}\n\nYour last reply had these mistakes. Reply again with the whole corrected object:\n${problems
          .slice(0, 20)
          .map((problem) => `- ${problem}`)
          .join("\n")}`
      : TT.instructions;
    const reply = await TT.request(`/game/${encodeURIComponent(chatId)}/experience-generation`, {
      method: "POST",
      body: JSON.stringify({ instructions, userContent, schemaName: "traits_and_ties", maxTokens: 8192 }),
    });
    const made = readWorld(reply?.data, cast);
    if (made.problems.length === 0) return { world: made.world, people: made.people };
    problems = made.problems;
  }
  throw new Error(`The AI's reply could not be used. ${problems.slice(0, 3).join(" ")}`);
};

/** The text lists the numbers replace, or null when a card has none left. */
TT.withoutTextAbilities = (cards) => {
  if (!Array.isArray(cards)) return null;
  const lists = ["abilities", "strengths", "weaknesses"];
  const has = (card) => lists.some((key) => Array.isArray(card?.[key]) && card[key].length > 0);
  return cards.some(has)
    ? cards.map((card) => (has(card) ? { ...card, abilities: [], strengths: [], weaknesses: [] } : card))
    : null;
};

/** Why a game cannot use this add-on right now, in words for the player, or null. */
TT.canUseTools = (connection) => !TT.PROVIDERS_WITHOUT_TOOLS.includes(connection.provider);
TT.inRandomPool = (connection) => String(connection.useForRandom) === "true";
/** The connections a game that is blocked by its own could use instead. */
TT.usableConnections = async () =>
  (await TT.request("/connections"))
    .filter((item) => TT.canUseTools(item) && !TT.NOT_FOR_TEXT.includes(item.provider))
    .map(({ id, name }) => ({ id, name }));

TT.findObstacle = async (chat, meta) => {
  if (meta.gameRuleset) {
    return "This game uses a ruleset, which has its own checks and character sheets. Traits and Ties does not work with rulesets. Create the game again without one.";
  }
  // A separate connection for the Game Master's tools asks for the checks instead of the narrator's own.
  if (typeof meta.gameGmToolConnectionId === "string" && meta.gameGmToolConnectionId) return null;
  const connections = await TT.request("/connections");
  if (chat.connectionId === "random") {
    const without = connections.filter((item) => TT.inRandomPool(item) && !TT.canUseTools(item));
    return without.length
      ? `This game picks a connection at random, and ${without.map((item) => `"${item.name}"`).join(", ")} cannot use tools, so the Game Master could not always ask for checks. Choose one connection for this game.`
      : null;
  }
  const used = chat.connectionId && connections.find((connection) => connection.id === chat.connectionId);
  if (used && !TT.canUseTools(used)) {
    return `The connection "${used.name}" cannot use tools, so the Game Master could not ask for checks. Choose another connection for this game.`;
  }
  return null;
};

// What is drawn: tables of values, a check's working, the review screen and the panel.

const PART_LABELS = {
  base: () => "Starting difficulty",
  level: (part) => `Nobody resists: ${part.level}`,
  attribute: (part, check) => `${check.target}: ${part.name} ${part.value}`,
  helps: (part) => `${part.name} ${part.value} helps`,
  hinders: (part) => `${part.name} ${part.value} gets in the way`,
};

/** One check: a line, and its whole calculation when opened. */
TT.checkCard = (check, changes = [], { open = false, ontoggle } = {}) => {
  const { el, signed } = TT;
  const outcome = check.success ? "success" : "failure";
  const who = check.byPlayer === false ? `${check.actor}: ` : "";
  const sum = check.parts.reduce((total, part) => total + part.amount, 0);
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
        `${who}${check.skill}${check.target ? ` on ${check.target}` : ""}: ${check.total} vs ${check.difficulty}, `,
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
            part.kind === "base" || part.kind === "level" ? part.amount : signed(part.amount),
          ),
        ),
        sum !== check.difficulty &&
          row(`Kept between ${DIFFICULTY_MIN} and ${DIFFICULTY_MAX}`, `${sum} → ${check.difficulty}`),
        row("Difficulty", check.difficulty, "tt-total"),
        row("Die roll (1 to 20)", check.roll),
        row(`${check.actor}: ${check.bonus.attribute} ${check.bonus.value}`, signed(check.bonus.amount)),
        row("Result", check.total, "tt-total"),
      ),
      changes.map((change) => el("p", {}, TT.changeText(change))),
      check.effect &&
        changes.length === 0 &&
        el("p", { class: "tt-muted" }, "No feelings changed: the value was already at its limit."),
    ),
  );
  if (ontoggle) card.addEventListener("toggle", () => ontoggle(card.open));
  return card;
};

TT.changeText = (change) =>
  `${change.event ? `${change.event}: ` : ""}${change.person}'s ${change.relationship} towards ${change.towards} ${change.before} → ${change.after}`;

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

/** `edit({ person, towards, name, value })` is called for every value the player changes. */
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
  const player = state.people.find((person) => person.player);
  const rows = state.people
    .filter((person) => !person.player)
    .flatMap((person) => {
      const known = Object.keys(person.feelings);
      const towards =
        player && !known.some((name) => nameKey(name) === nameKey(player.name)) ? [player.name, ...known] : known;
      return towards.map((name) => ({ person, towards: name, values: feelingsTowards(state.world, person, name) }));
    });
  if (rows.length === 0)
    return TT.el("p", { class: "tt-muted" }, "Nobody has feelings to show yet. People appear here when you meet them.");
  return table(
    ["", ...state.world.relationships.map((item) => TT.el("span", { title: item.description }, item.name))],
    rows.map(({ person, towards, values }) =>
      TT.el(
        "tr",
        {},
        TT.el(
          "th",
          { scope: "row" },
          person.name,
          TT.el(
            "span",
            { class: "tt-muted" },
            ` towards ${player && nameKey(towards) === nameKey(player.name) ? "you" : towards}`,
          ),
        ),
        state.world.relationships.map(({ name }) => {
          const moved = latest.filter(
            (change) =>
              change.person === person.name &&
              nameKey(change.towards) === nameKey(towards) &&
              change.relationship === name,
          );
          return TT.el(
            "td",
            { class: "tt-num" },
            valueInput(
              `${person.name} towards ${towards}: ${name}`,
              values[name],
              FEELING_MIN,
              FEELING_MAX,
              disabled,
              (value) => edit({ person: person.name, towards, name, value }),
            ),
            moved.length > 0 && TT.el("div", { class: "tt-changed" }, `was ${moved[0].before}`),
          );
        }),
      ),
    ),
  );
};

const effectText = (effect) => (effect ? `${effect.relationship} ${TT.signed(effect.change)}` : "no change");

TT.rulesTables = (world) => [
  TT.el(
    "section",
    {},
    TT.el("h3", {}, "Skills"),
    table(
      ["Skill", "Uses", "Resisted by", "Easier with", "Harder with", "Success", "Failure"],
      world.skills.map((skill) =>
        TT.el(
          "tr",
          {},
          TT.el(
            "th",
            { scope: "row" },
            skill.name,
            skill.description && TT.el("div", { class: "tt-muted" }, skill.description),
          ),
          [
            skill.attribute,
            skill.opposedBy ?? "nobody",
            skill.helps ?? "nothing",
            skill.hinders ?? "nothing",
            effectText(skill.success),
            effectText(skill.failure),
          ].map((value) => TT.el("td", { class: "tt-num" }, value)),
        ),
      ),
    ),
  ),
  TT.el(
    "section",
    {},
    TT.el("h3", {}, "Events that change feelings without a check"),
    table(
      ["Event", "Change"],
      world.events.map((event) =>
        TT.el(
          "tr",
          {},
          TT.el(
            "th",
            { scope: "row" },
            event.name,
            event.description && TT.el("div", { class: "tt-muted" }, event.description),
          ),
          TT.el("td", { class: "tt-num" }, effectText(event)),
        ),
      ),
    ),
  ),
];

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
        el("section", {}, el("h3", {}, "Feelings at the start, from 0 to 10"), TT.feelingsTable(draft, tables)),
      TT.rulesTables(draft.world),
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
  ["rules", "Skills and events"],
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
        el("section", {}, el("h3", {}, "Feelings, from 0 to 10"), TT.feelingsTable(state, tables)),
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
            ...changes.filter((change) => change.event).map((change) => el("p", {}, TT.changeText(change))),
          ])
        : el("p", { class: "tt-muted" }, "No checks yet."),
    rules: () => TT.rulesTables(state.world),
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

})();
