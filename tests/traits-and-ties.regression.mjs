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
  attributes: [
    { name: "Charm", description: "Winning people over" },
    { name: "Courage" },
    { name: "Humour" },
    { name: "Patience" },
  ],
  relationships: [
    { name: "Attraction", neutral: 0 },
    { name: "Trust", neutral: 5 },
    { name: "Jealousy", bad: true },
  ],
  people: [
    { name: "rook", attributes: { charm: 6, Courage: 40 } },
    { name: "Mira Vance", attributes: { Charm: 5, Humour: 7 }, feelings: { attraction: 4, Trust: 5, Jealousy: 3 } },
    { name: "Joan", attributes: { Charm: 3 } },
  ],
});
const game = (extra = {}) => {
  const { world, people, problems } = rules.readWorld(written(), cast);
  assert.deepEqual(problems, []);
  return { version: 2, session: 1, chatId: "c1", world, people, edits: [], ...extra };
};
const detail = (id, effect) => ({ tool: rules.TOOL_NAME, result: { result: "success", details: { id, effect } } });
const warmer = (id) => detail(id, { person: "Mira Vance", relationship: "Attraction", change: 1 });
const message = (id, extra = {}, activeSwipeIndex = 0) => ({ id, createdAt: `t-${id}`, activeSwipeIndex, extra });
const attraction = (saved, messages, options) =>
  rules.replay(saved, messages, options).people.find((p) => p.name === "Mira Vance").feelings.Attraction;

test("the world the AI wrote is checked and completed", () => {
  const { world, people } = game();
  assert.deepEqual(Object.keys(world), ["attributes", "relationships"]);
  assert.deepEqual(
    [people[0].attributes.Charm, people[0].attributes.Courage],
    [6, 10],
    "names match, values are kept in range",
  );
  assert.equal(people[2].attributes.Humour, 5, "a missing value is average");
  assert.deepEqual(people[0].feelings, {}, "the player's own feelings are not tracked");
  assert.deepEqual(people[2].feelings, { Attraction: 0, Trust: 5, Jealousy: 0 }, "missing feelings are neutral");

  const broken = written();
  broken.attributes[0].name = "Social Grace";
  broken.relationships[1].name = "Interconnectedness";
  broken.people.pop();
  const { problems } = rules.readWorld(broken, cast);
  assert.match(problems.join("\n"), /"Social Grace".*not one ordinary word/u);
  assert.match(problems.join("\n"), /"Interconnectedness".*not one ordinary word/u);
  assert.match(problems.join("\n"), /no entry for "Joan"/u);
  const twice = written();
  twice.relationships[1].name = "Charm";
  assert.ok(rules.readWorld(twice, cast).problems.length > 0, "one word cannot be both");
  for (const raw of [null, [], "x", {}, { attributes: [null, 4, {}], people: [null] }])
    assert.ok(rules.readWorld(raw, cast).problems.length > 0);
});

test("a check uses one attribute and one relationship", () => {
  const { world, ...rest } = game();
  const state = rules.replay({ world, ...rest }, []);
  const [rook, mira] = state.people;
  const [charm] = world.attributes;
  const [attractionRule, , jealousy] = world.relationships;
  const at = (roll, relationship = attractionRule) =>
    rules.decide(state, { id: "a", actor: rook, attribute: charm, target: mira, relationship, roll });
  const check = at(9);
  assert.deepEqual(
    check.parts.map((part) => part.amount),
    [12, -2],
  );
  assert.deepEqual([check.difficulty, check.bonus.amount, check.total, check.success], [10, 1, 10, true]);
  assert.equal(check.effect.change, 1);
  assert.deepEqual([at(8).success, at(8).effect.change], [false, -1]);
  assert.deepEqual(
    [at(20, jealousy).difficulty, at(20, jealousy).effect.change],
    [13, -1],
    "a bad feeling works backwards",
  );
  assert.equal(at(1, jealousy).effect.change, 1);
  const alone = rules.decide(state, {
    id: "b",
    actor: rook,
    attribute: charm,
    target: null,
    relationship: null,
    roll: 11,
  });
  assert.deepEqual([alone.difficulty, alone.success, alone.effect], [12, true, null]);
  assert.deepEqual(
    rules.applyCheck(state, check).map(({ before, after }) => [before, after]),
    [[4, 5]],
  );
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
  assert.equal(saved.people[1].feelings.Attraction, 4, "the saved starting values are never changed");
});

test("the player's edits hold their place in the story", () => {
  const one = message("m1", { experienceChecks: [warmer("a")] });
  const change = { person: "Mira Vance", feeling: true, name: "Attraction", value: 9 };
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
  const change = (value) => ({ person: "Mira Vance", feeling: true, name: "Attraction", value });
  const one = message("m1", { experienceChecks: [warmer("a")] });
  const saved = game({ edits: [rules.placeEdit([one], change(4))] });
  assert.equal(attraction(saved, [one]), 4);
  const longer = message("m1", { experienceChecks: [warmer("a"), warmer("b")] });
  assert.equal(attraction(saved, [longer]), 5, "a check added by continuing the reply comes after the edit");
  const second = message("m1", { experienceChecks: [warmer("s2")] }, 1);
  const onSecond = game({ edits: [rules.placeEdit([second], change(4))] });
  assert.equal(attraction(onSecond, [{ ...second, activeSwipeIndex: 0 }]), 4, "deleting the first version renumbers");
  assert.equal(attraction(onSecond, [one]), 5, "another version starts from the edit");
  const next = message("m2", { experienceChecks: [warmer("b")] });
  assert.equal(attraction(saved, [next]), 5, "after a deletion the edit still comes before the next reply");
});

test("a restored checkpoint goes back to the values it was saved with", () => {
  const change = (name, value) => ({ person: "Mira Vance", feeling: true, name, value });
  const one = message("m1", { experienceChecks: [warmer("a")] });
  const two = message("m3", { experienceChecks: [warmer("b")] });
  const restored = message("m4", { gameStateAnchor: "checkpoint_restore", checkpointCreatedAt: "t-m2" });
  const after = message("m5", { experienceChecks: [warmer("c")] });
  const saved = game({
    edits: [
      rules.placeEdit([one], change("Jealousy", 7), "t-m1x"),
      rules.placeEdit([one], change("Jealousy", 1), "t-m3x"),
    ],
  });
  const feelings = (messages) => rules.replay(saved, messages).people[1].feelings;
  assert.deepEqual([feelings([one, two]).Attraction, feelings([one, two]).Jealousy], [6, 1]);
  assert.deepEqual(feelings([one, two, restored]), { Attraction: 5, Trust: 5, Jealousy: 7 });
  assert.equal(feelings([one, two, restored, after]).Attraction, 6, "the story goes on from there");
  assert.equal(rules.replay(saved, [one, two, restored]).history.length, 2, "earlier checks can still be read");
});

test("a new session starts where the last one ended, and a branch works from its own messages", async () => {
  const saved = game({ edits: [{ at: "t-m1", person: "Joan", name: "Charm", value: 8 }] });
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
  assert.equal(second.people[1].feelings.Attraction, 5);
  assert.equal(second.people[2].attributes.Charm, 8);
  const branch = await load(chats.branch);
  assert.equal(branch.people[1].feelings.Attraction, 4, "a branch keeps the start and replays its copies");
  delete chats.c2;
  assert.equal((await load(chats.c3)).people[1].feelings.Attraction, 4, "a deleted session is not an error");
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
  const first = await ask({ attribute: "charm", relationship: "attraction", target: "Mira" });
  assert.equal(first.result, "success");
  assert.deepEqual([first.details.difficulty, first.details.roll], [10, 14]);
  const again = { attribute: "Charm", relationship: "Trust", target: "Mira Vance", actor: "player" };
  assert.deepEqual(await ask(again), first, "another relationship is no way to roll again");
  assert.equal(rolls.length, 3, "nothing was rolled again");
  assert.equal((await ask({ attribute: "Humour", relationship: "Trust", target: "Mira" })).result, "failure");
  const next = await ask(
    { attribute: "Charm", relationship: "Attraction", target: "Mira" },
    { ...turn, replyKey: "r2" },
  );
  assert.notEqual(next.details.id, first.details.id, "the next reply rolls again");
  const { details: _details, ...shown } = first;
  assert.doesNotMatch(JSON.stringify(shown), /\d/u, "the narrator is given no numbers");
});

test("a check sees the earlier ones in the same attempt, and a retry keeps only the die", async () => {
  const rolls = [14, 9, 9, 1];
  const { check } = createChecks(persistence(playing()), { rollDie: () => rolls.shift(), newId: ids() });
  const ask = (attribute, attemptId) =>
    check(
      { attribute, relationship: "Attraction", target: "Mira" },
      { chatId: "c1", turn: { replyKey: "r1", attemptId } },
    );
  const seen = (asked) => asked.details.parts[1].value;
  const first = await ask("Charm", "one");
  assert.equal(seen(await ask("Humour", "one")), 5, "the check before it already counts");
  assert.equal(seen(await ask("Patience", "two")), 4, "the retry never asked for the first one");
  const again = await ask("Charm", "two");
  assert.deepEqual([again.details.roll, again.details.id], [14, first.details.id], "asked again, the die is the same");
  assert.equal(rolls.length, 1);
});

test("mistakes are explained, new people are accepted, and other chats are left alone", async () => {
  const { check, context } = createChecks(persistence(playing({ gameNpcs: [{ name: "Captain Holt" }, null] })), {
    rollDie: () => 10,
    newId: ids(),
  });
  const ask = (args) => check({ relationship: "Trust", ...args }, { chatId: "c1" });
  assert.match((await ask({ attribute: "Magic" })).error, /"Charm", "Courage"/u);
  assert.match(
    (await ask({ attribute: "Charm", target: "Mira", relationship: undefined })).error,
    /"Attraction", "Trust"/u,
  );
  assert.match((await ask({ attribute: "Charm", target: "Myra" })).error, /Captain Holt.*new_person/u);
  assert.match((await ask({ attribute: "Charm", target: "Rook" })).error, /own target/u);
  assert.equal((await ask({ attribute: "Charm", target: "Holt" })).target, "Captain Holt");
  assert.equal((await ask({ attribute: "Charm", target: "Myra", new_person: true })).target, "Myra");
  assert.equal((await ask({ attribute: "Patience" })).result, "failure");
  const between = await ask({ attribute: "Charm", actor: "Joan", target: "Mira" });
  assert.deepEqual(
    [between.details.relationship, between.details.effect],
    [null, null],
    "only feelings about the player",
  );
  const elsewhere = createChecks(persistence({ traitsAndTies: game() }));
  assert.match((await elsewhere.check({ attribute: "Charm" }, { chatId: "c1" })).error, /not available/u);
  assert.equal(await elsewhere.context({ chatId: "c1", chatMeta: {} }), null);
  assert.equal(await context({ chatId: "c1", chatMeta: { gameExperienceId: rules.PACKAGE_ID } }), null);
});

test("the narrator's instructions stay the same while the values change", async () => {
  const saved = game();
  const start = rules.replay(saved, []);
  const later = rules.replay(saved, [message("m1", { experienceChecks: [warmer("a")] })]);
  assert.equal(buildInstructions(start.world), buildInstructions(later.world));
  assert.match(buildStatus(later), /HOW PEOPLE FEEL ABOUT Rook[^]*- Mira Vance: Attraction 5, Trust 5, Jealousy 3/u);
  const { context } = createChecks(persistence(playing()));
  const given = await context({ chatId: "c1", chatMeta: playing() });
  assert.equal(given.provides.checks.instructions, buildInstructions(start.world));
  assert.match(given.provides.checks.instructions, /traits_and_ties_check/u);
});

test("a game made with 0.1.0 keeps what is still used", () => {
  const old = {
    version: 1,
    session: 1,
    chatId: "c1",
    world: {
      attributes: [{ name: "Presence" }],
      relationships: [{ name: "Trust", neutral: 5 }],
      skills: [{ name: "Persuasion" }],
      events: [{ name: "Promise broken" }],
    },
    people: [
      { name: "Rook", player: true, attributes: { Presence: 6 }, feelings: {} },
      {
        name: "Mira",
        player: false,
        attributes: { Presence: 5 },
        feelings: { Rook: { Trust: 7 }, Joan: { Trust: 1 } },
      },
    ],
    edits: [
      { at: "t-m1", person: "Mira", towards: "Rook", name: "Trust", value: 8 },
      { at: "t-m1", person: "Mira", towards: "Joan", name: "Trust", value: 2 },
    ],
  };
  const saved = rules.readSaved({ traitsAndTies: old });
  assert.deepEqual(Object.keys(saved.world), ["attributes", "relationships"]);
  assert.deepEqual([saved.people[1].feelings, saved.edits.length], [{ Trust: 7 }, 1]);
  const effect = (id, towards) => detail(id, { person: "Mira", towards, relationship: "Trust", change: 1 });
  const one = message("m1", { experienceChecks: [effect("a", "Rook"), effect("b", "Joan")] });
  assert.equal(rules.replay({ ...saved, edits: [] }, [one]).people[1].feelings.Trust, 8);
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
