// Traits and Ties: the rules, the values worked out from a chat, and the check tool.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as rules from "../packages/traits-and-ties/src/rules.mjs";
import { activate, buildInstructions, buildStatus, createChecks } from "../packages/traits-and-ties/src/server.mjs";

const cast = [
  { name: "Rook", player: true },
  { name: "Mira Vance", player: false },
  { name: "Joan", player: false },
];
const written = () => ({
  attributes: [{ name: "Charm", description: "Winning people over" }, { name: "Insight" }, { name: "Nerve" }],
  relationships: [{ name: "Attraction", neutral: 0 }, { name: "Rivalry" }, { name: "Trust", neutral: 5 }],
  skills: [
    {
      name: "Flirtation",
      attribute: "charm",
      opposedBy: "Insight",
      helps: "attraction",
      hinders: "Rivalry",
      success: { relationship: "Attraction", change: 1 },
      failure: { relationship: "Trust", change: -1 },
    },
    { name: "Climbing", attribute: "Nerve" },
    { name: "Bluff", attribute: "Charm", opposedBy: "Insight", hinders: "Trust" },
    { name: "Read people", attribute: "Insight", opposedBy: "Nerve", helps: "Attraction" },
  ],
  events: [
    { name: "Promise broken", relationship: "Trust", change: -2 },
    { name: "Gift given", relationship: "Attraction", change: 1 },
  ],
  people: [
    { name: "rook", attributes: { Charm: 6, Insight: 5, nerve: 40 } },
    {
      name: "Mira Vance",
      attributes: { Charm: 5, Insight: 7, Nerve: 4 },
      feelings: [{ towards: "Rook", values: { Attraction: 4, Rivalry: 2, Trust: 5 } }],
    },
    { name: "Joan", attributes: { Charm: 3 } },
  ],
});
const game = (extra = {}) => {
  const { world, people, problems } = rules.readWorld(written(), cast);
  assert.deepEqual(problems, []);
  return { version: 1, session: 1, chatId: "c1", world, people, edits: [], ...extra };
};
const detail = (id, effect) => ({ tool: rules.TOOL_NAME, result: { result: "success", details: { id, effect } } });
const warmer = (id) => detail(id, { person: "Mira Vance", towards: "Rook", relationship: "Attraction", change: 1 });
const message = (id, extra = {}, activeSwipeIndex = 0) => ({ id, createdAt: `t-${id}`, activeSwipeIndex, extra });
const attraction = (saved, messages, options) =>
  rules.replay(saved, messages, options).people.find((p) => p.name === "Mira Vance").feelings.Rook.Attraction;

test("the world the AI wrote is checked and completed", () => {
  const { world, people } = game();
  assert.equal(world.skills[0].attribute, "Charm", "names are matched whatever their case");
  assert.equal(people[0].attributes.Nerve, 10, "values are kept in range");
  assert.equal(people[2].attributes.Insight, 5, "a missing value is average");
  assert.deepEqual(people[0].feelings, {}, "the player's own feelings are not tracked");
  assert.deepEqual(Object.keys(people[1].feelings), ["Rook", "Joan"]);
  assert.deepEqual(people[1].feelings.Joan, { Attraction: 0, Rivalry: 0, Trust: 5 }, "missing feelings are neutral");

  const broken = written();
  broken.skills[1].attribute = "Magic";
  broken.skills[2].hinders = "Love";
  broken.people.pop();
  const { problems } = rules.readWorld(broken, cast);
  assert.equal(problems.length, 4, problems.join("\n"));
  for (const raw of [null, [], "x", {}, { attributes: [null, 4, {}], people: [null] }])
    assert.ok(rules.readWorld(raw, cast).problems.length > 0);
});

test("the example in the design comes out as written", () => {
  const saved = game();
  const state = rules.replay(saved, []);
  const [rook, mira] = state.people;
  const check = rules.decide(state, { id: "a", actor: rook, skill: saved.world.skills[0], target: mira, roll: 14 });
  assert.equal(check.difficulty, 11);
  assert.deepEqual(
    check.parts.map((part) => part.amount),
    [10, 2, -2, 1],
  );
  assert.deepEqual([check.bonus.amount, check.total, check.success], [1, 15, true]);
  assert.deepEqual(
    rules.applyCheck(state, check).map(({ before, after }) => [before, after]),
    [[4, 5]],
  );
  const missed = rules.decide(state, { id: "b", actor: rook, skill: saved.world.skills[0], target: mira, roll: 1 });
  assert.equal(missed.effect.relationship, "Trust");
});

test("difficulty has limits and fixed levels", () => {
  const saved = game();
  const state = rules.replay(saved, []);
  const [rook, mira] = state.people;
  const [flirtation, climbing] = saved.world.skills;
  mira.feelings.Rook.Attraction = 10;
  mira.feelings.Rook.Rivalry = 0;
  mira.attributes.Insight = 1;
  assert.equal(rules.measure(state, { actor: rook, skill: flirtation, target: mira }).difficulty, 5);
  mira.feelings.Rook = { Attraction: 0, Rivalry: 10, Trust: 5 };
  mira.attributes.Insight = 10;
  assert.equal(rules.measure(state, { actor: rook, skill: flirtation, target: mira }).difficulty, 20);
  for (const [difficulty, value] of [
    ["easy", 8],
    ["normal", 12],
    ["hard", 16],
    ["toString", 12],
    [undefined, 12],
  ])
    assert.equal(rules.measure(state, { actor: rook, skill: climbing, target: null, difficulty }).difficulty, value);
});

test("values follow the replies on screen", () => {
  const saved = game();
  const one = message("m1", { experienceChecks: [warmer("a"), warmer("a")] });
  const two = message("m2", { experienceChecks: [warmer("b")] });
  assert.equal(attraction(saved, [one, two]), 6, "a check saved twice counts once");
  assert.equal(attraction(saved, [one, message("m2", {}, 1)]), 5, "another version of a reply brings its own changes");
  assert.equal(attraction(saved, [one, two], { before: "m2" }), 5, "a reply being written again does not count");
  assert.equal(attraction(saved, [{ ...one, extra: JSON.stringify(one.extra) }]), 5, "extras may be stored as text");
  const other = message("m1", { experienceChecks: [{ ...warmer("a"), tool: "another_check" }] });
  assert.equal(attraction(saved, [other]), 4);
  assert.equal(saved.people[1].feelings.Rook.Attraction, 4, "the saved starting values are never changed");
});

test("an event tag changes a feeling once, by the game's own rule", () => {
  const saved = game();
  const event = (args) => message("m1", { [`gmVerb:${rules.EVENT_VERB}`]: { verb: rules.EVENT_VERB, args } });
  const trust = (args) => rules.replay(saved, [event(args)]).people[1].feelings.Rook.Trust;
  assert.equal(trust({ who: "Mira", event: "promise broken" }), 3, "part of a name is enough");
  assert.equal(trust({ who: "Mira", event: "Something else" }), 5);
  for (const towards of ["Rook", "player", "the player", "You"])
    assert.equal(trust({ who: "Mira", towards, event: "Promise broken" }), 3, `towards ${towards}`);
  assert.equal(trust({ who: "Rook", event: "Promise broken" }), 5);
  const stranger = rules.replay(saved, [event({ who: "Old Tom", event: "Gift given" })]).people.at(-1);
  assert.deepEqual([stranger.name, stranger.feelings.Rook.Attraction], ["Old Tom", 1], "someone new starts neutral");
});

test("the player's edits hold their place in the story", () => {
  const one = message("m1", { experienceChecks: [warmer("a")] });
  const change = { person: "Mira Vance", towards: "Rook", name: "Attraction", value: 9 };
  const saved = game({ edits: [rules.placeEdit([one], change)] });
  assert.equal(attraction(saved, [one]), 9, "an edit replaces the value it was made on");
  assert.equal(attraction(saved, [one, message("m2", { experienceChecks: [warmer("b")] })]), 10);
  assert.equal(
    attraction(saved, [message("m1", { experienceChecks: [warmer("z")] }, 1)]),
    10,
    "a new version starts from the edit",
  );
  assert.equal(attraction(saved, [one], { before: "m1" }), 9);
  assert.equal(attraction(saved, []), 9, "an edit stays when its reply is deleted");
  const strength = game({ edits: [{ person: "Joan", name: "Charm", value: 99 }] });
  assert.equal(rules.replay(strength, []).people[2].attributes.Charm, 10);
});

test("an edit knows what its reply had changed when it was made", () => {
  const change = (value) => ({ person: "Mira Vance", towards: "Rook", name: "Attraction", value });
  const one = message("m1", { experienceChecks: [warmer("a")] });
  const saved = game({ edits: [rules.placeEdit([one], change(4))] });
  assert.equal(attraction(saved, [one]), 4);
  const longer = message("m1", { experienceChecks: [warmer("a"), warmer("b")] });
  assert.equal(attraction(saved, [longer]), 5, "a check added by continuing the reply comes after the edit");
  const second = message("m1", { experienceChecks: [warmer("s2")] }, 1);
  const onSecond = game({ edits: [rules.placeEdit([second], change(4))] });
  assert.equal(attraction(onSecond, [{ ...second, activeSwipeIndex: 0 }]), 4, "deleting the first version renumbers");
  assert.equal(attraction(onSecond, [one]), 5, "another version starts from the edit");

  const extra = { [`gmVerb:${rules.EVENT_VERB}`]: { args: { who: "Mira", event: "Gift given" } } };
  const gift = message("m1", extra);
  const afterGift = game({ edits: [rules.placeEdit([gift], change(2))] });
  assert.equal(attraction(afterGift, [gift]), 2);
  assert.equal(attraction(afterGift, [message("m1", { ...extra, experienceChecks: [warmer("a")] })]), 3);
  const next = message("m2", { experienceChecks: [warmer("b")] });
  assert.equal(attraction(saved, [next]), 5, "after a deletion the edit still comes before the next reply");
});

test("a restored checkpoint goes back to the values it was saved with", () => {
  const change = (name, value) => ({ person: "Mira Vance", towards: "Rook", name, value });
  const one = message("m1", { experienceChecks: [warmer("a")] });
  const two = message("m3", { experienceChecks: [warmer("b")] });
  const restored = message("m4", { gameStateAnchor: "checkpoint_restore", checkpointCreatedAt: "t-m2" });
  const after = message("m5", { experienceChecks: [warmer("c")] });
  const saved = game({
    edits: [
      rules.placeEdit([one], change("Rivalry", 7), "t-m1x"),
      rules.placeEdit([one], change("Rivalry", 1), "t-m3x"),
    ],
  });
  const feelings = (messages) => rules.replay(saved, messages).people[1].feelings.Rook;
  assert.deepEqual([feelings([one, two]).Attraction, feelings([one, two]).Rivalry], [6, 1]);
  assert.deepEqual(feelings([one, two, restored]), { Attraction: 5, Rivalry: 7, Trust: 5 });
  assert.equal(feelings([one, two, restored, after]).Attraction, 6, "the story goes on from there");
  assert.equal(rules.replay(saved, [one, two, restored]).history.length, 2, "earlier checks can still be read");
});

test("a new session starts where the last one ended, and a branch works from its own messages", async () => {
  const saved = game({ edits: [{ at: "t-m1", swipe: 0, person: "Joan", name: "Charm", value: 8 }] });
  const chats = {
    c1: { id: "c1", metadata: JSON.stringify({ gameSessionNumber: 1, traitsAndTies: saved }) },
    c2: { id: "c2", metadata: { gameSessionNumber: 2, traitsAndTies: saved } },
    c3: { id: "c3", metadata: { gameSessionNumber: 3, traitsAndTies: { ...saved, session: 2, chatId: "c2" } } },
    branch: { id: "branch", metadata: { gameSessionNumber: 1, traitsAndTies: saved } },
  };
  const messages = { c1: [message("m1", { experienceChecks: [warmer("a")] })] };
  const load = (chat) =>
    rules.loadSession(
      chat,
      async (id) => chats[id] ?? null,
      async (id) => messages[id] ?? [],
    );
  const second = await load(chats.c2);
  assert.deepEqual([second.session, second.chatId, second.edits.length], [2, "c2", 0]);
  assert.equal(second.people[1].feelings.Rook.Attraction, 5);
  assert.equal(second.people[2].attributes.Charm, 8);
  const branch = await load(chats.branch);
  assert.equal(branch.people[1].feelings.Rook.Attraction, 4, "a branch keeps the start and replays its copies");
  delete chats.c2;
  assert.equal((await load(chats.c3)).people[1].feelings.Rook.Attraction, 4, "a deleted session is not an error");
  assert.equal(await load({ id: "x", metadata: "{}" }), null);
  const offline = () => Promise.reject(new Error("offline"));
  await assert.rejects(rules.loadSession(chats.branch && { ...chats.c3, id: "c9" }, offline, offline), /offline/u);
});

const persistence = (metadata, messages = []) => ({
  getChat: async (id) => ({ id, metadata: JSON.stringify(metadata) }),
  listMessages: async () => messages,
});
const playing = (extra = {}) => ({ gameExperienceId: rules.PACKAGE_ID, traitsAndTies: game(), ...extra });
const ids = () => {
  let next = 0;
  return () => `id-${++next}`;
};

test("the tool decides a check and gives the same answer to the same question", async () => {
  const rolls = [14, 2, 20, 20];
  const { check } = createChecks(persistence(playing()), { rollDie: () => rolls.shift(), newId: ids() });
  const turn = { replyKey: "r1", regenerateMessageId: null, continueMessageId: null };
  const ask = (args, at = turn) => check(args, { chatId: "c1", turn: at });
  const first = await ask({ skill: "flirtation", target: "Mira" });
  assert.equal(first.result, "success");
  assert.deepEqual([first.details.difficulty, first.details.roll], [11, 14]);
  assert.deepEqual(await ask({ skill: "Flirtation", target: "Mira Vance", actor: "player" }), first);
  assert.equal(rolls.length, 3, "nothing was rolled again");
  const second = await ask({ skill: "Bluff", target: "Mira" });
  assert.equal(second.result, "failure");
  const next = await ask({ skill: "Flirtation", target: "Mira" }, { ...turn, replyKey: "r2" });
  assert.notEqual(next.details.id, first.details.id, "the next reply rolls again");
  const { details: _details, ...shown } = first;
  assert.doesNotMatch(JSON.stringify(shown), /\d/u, "the narrator is given no numbers");
});

test("a check sees the earlier ones in the same reply", async () => {
  const { check } = createChecks(persistence(playing()), { rollDie: () => 20, newId: ids() });
  const attractionSeen = async (replyKey) => {
    const asked = await check({ skill: "Read people", target: "Mira" }, { chatId: "c1", turn: { replyKey } });
    return asked.details.parts.find((part) => part.kind === "helps").value;
  };
  await check({ skill: "Flirtation", target: "Mira" }, { chatId: "c1", turn: { replyKey: "r1" } });
  assert.equal(await attractionSeen("r1"), 5, "the flirtation before it already counts");
  assert.equal(await attractionSeen("r2"), 4, "a reply that was never saved does not");
});

test("a retry keeps the die but not what the failed attempt changed", async () => {
  const rolls = [14, 9, 1];
  const { check } = createChecks(persistence(playing()), { rollDie: () => rolls.shift(), newId: ids() });
  const ask = (skill, attemptId) =>
    check({ skill, target: "Mira" }, { chatId: "c1", turn: { replyKey: "r1", attemptId } });
  const helps = (asked) => asked.details.parts.find((part) => part.kind === "helps").value;
  const first = await ask("Flirtation", "one");
  assert.equal(helps(await ask("Read people", "two")), 4, "the retry never asked for the flirtation");
  const again = await ask("Flirtation", "two");
  assert.deepEqual([again.details.roll, again.details.id], [14, first.details.id], "asked again, the die is the same");
  assert.equal(rolls.length, 1);
});

test("mistakes are explained, new people are accepted, and other chats are left alone", async () => {
  const { check, context } = createChecks(persistence(playing({ gameNpcs: [{ name: "Captain Holt" }, null] })), {
    rollDie: () => 10,
    newId: ids(),
  });
  const ask = (args) => check(args, { chatId: "c1" });
  assert.match((await ask({ skill: "Magic" })).error, /"Flirtation", "Climbing"/u);
  assert.match((await ask({ skill: "Bluff", target: "Myra" })).error, /Captain Holt.*new_person/u);
  assert.match((await ask({ skill: "Bluff", target: "Rook" })).error, /own target/u);
  assert.equal((await ask({ skill: "Bluff", target: "Holt" })).target, "Captain Holt");
  assert.equal((await ask({ skill: "Bluff", target: "Myra", new_person: true })).target, "Myra");
  assert.equal((await ask({ skill: "Climbing", difficulty: "hard" })).result, "failure");
  const elsewhere = createChecks(persistence({ traitsAndTies: game() }));
  assert.match((await elsewhere.check({ skill: "Bluff" }, { chatId: "c1" })).error, /not available/u);
  assert.equal(await elsewhere.context({ chatId: "c1", chatMeta: {} }), null);
  assert.equal(await context({ chatId: "c1", chatMeta: { gameExperienceId: rules.PACKAGE_ID } }), null);
});

test("the narrator's instructions stay the same while the values change", async () => {
  const saved = game();
  const start = rules.replay(saved, []);
  const later = rules.replay(saved, [message("m1", { experienceChecks: [warmer("a")] })]);
  assert.equal(buildInstructions(start.world), buildInstructions(later.world));
  assert.notEqual(buildStatus(start), buildStatus(later));
  assert.match(buildStatus(later), /Mira Vance towards Rook: Attraction 5, Rivalry 2, Trust 5/u);
  const { context } = createChecks(persistence(playing()));
  const given = await context({ chatId: "c1", chatMeta: playing() });
  assert.equal(given.provides.checks.instructions, buildInstructions(start.world));
  assert.match(given.provides.checks.instructions, /traits_and_ties_check/u);
});

test("the add-on registers one tool within the Engine's limits and lets go of it", async () => {
  let tool;
  let released = 0;
  const release = await activate({
    api: {
      runtime: { persistence: persistence(playing()) },
      registerPromptContext: () => () => released++,
      registerTool: (value) => ((tool = value), () => released++),
    },
  });
  assert.equal(`${rules.PACKAGE_ID.replaceAll("-", "_")}_${tool.name}`, rules.TOOL_NAME);
  assert.ok(tool.description.length <= 512);
  release();
  assert.equal(released, 2);
});
