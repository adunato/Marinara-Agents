// The check tool and the narrator's instructions. The rules are in rules.mjs, which the build puts above this file.
import { randomInt, randomUUID } from "node:crypto";
import {
  EVENT_VERB,
  PACKAGE_ID,
  TOOL_NAME,
  UNOPPOSED,
  applyCheck,
  decide,
  feelingsTowards,
  loadSession,
  nameKey,
  newPerson,
  readSaved,
  replay,
  resolvePerson,
} from "./rules.mjs";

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
  const skills = world.skills.map((skill) => `  - "${skill.name}"${skill.description ? `: ${skill.description}` : ""}`);
  const events = world.events.map((event) => `  - "${event.name}"${event.description ? `: ${event.description}` : ""}`);
  return [
    `CHECKS: Whenever anyone attempts something whose outcome is uncertain and matters, call the ${TOOL_NAME} tool BEFORE you write how it turns out. This covers social attempts (persuading, flirting, lying) as much as physical ones. Do not check what is certain, trivial or impossible, and never check the same attempt twice.`,
    `- Call the tool first, with no story text before it. It answers success or failure; then write one scene that shows exactly that result. The difficulty, the dice and any change in feelings are handled for you: never invent, mention or hint at numbers, dice or difficulty in the story.`,
    `- skill: one of these, spelled exactly:`,
    ...skills,
    `- target: the person who resists the attempt, or whose feelings it works on. Leave it out when nobody does, and give difficulty instead (${Object.keys(UNOPPOSED).join(", ")}).`,
    `- actor: who attempts it. Leave it out for the player.`,
    `FEELINGS: What people feel for each other changes by fixed rules, never by your own numbers. A check already changes them. When one of these happens in your reply without a check, add one [${EVENT_VERB}: ...] tag naming who feels it (at most one per reply):`,
    ...events,
    `Let how people behave follow the feelings listed under CURRENT FEELINGS.`,
  ].join("\n");
}

/** Everyone's present feelings, in words and numbers the narrator can play. */
export function buildStatus(state) {
  const scale = state.world.relationships
    .map((item) => `${item.name}${item.description ? ` (${item.description})` : ""}`)
    .join("; ");
  const lines = state.people
    .filter((person) => !person.player)
    .slice(0, MAX_STATUS_PEOPLE)
    .flatMap((person) =>
      Object.keys(person.feelings).map((towards) => {
        const values = feelingsTowards(state.world, person, towards);
        return `- ${person.name} towards ${towards}: ${Object.entries(values)
          .map(([name, value]) => `${name} ${value}`)
          .join(", ")}`;
      }),
    );
  const abilities = state.people.slice(0, MAX_STATUS_PEOPLE).map(
    (person) =>
      `- ${person.name}: ${Object.entries(person.attributes)
        .map(([name, value]) => `${name} ${value}`)
        .join(", ")}`,
  );
  return [
    `WHAT PEOPLE ARE GOOD AT, from 1 to 10, 5 being average. Play them accordingly; never state a number in the story.`,
    ...abilities,
    ...(lines.length ? [`CURRENT FEELINGS, from 0 to 10. ${scale}.`, ...lines] : []),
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
    const skill = state.world.skills.find((item) => nameKey(item.name) === nameKey(args.skill));
    if (!skill) {
      return {
        error: `There is no skill "${args.skill}". Use one of: ${list(state.world.skills.map((s) => s.name))}.`,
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

    const replyKey = turn?.replyKey ?? null;
    const earlier = (replyKey && decided.get(replyKey)) || [];
    const question = [skill.name, actor.name, target?.name ?? ""].map(nameKey).join("|");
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
        skill,
        target: fresh(target),
        difficulty: args.difficulty,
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
      skill: details.skill,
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
          skill: { type: "string", maxLength: 80, description: "A skill from the game's list, spelled exactly." },
          target: {
            type: "string",
            maxLength: 80,
            description: "The person who resists, or whose feelings it works on. Leave out when nobody does.",
          },
          actor: { type: "string", maxLength: 80, description: "Who attempts it. Leave out for the player." },
          difficulty: {
            type: "string",
            enum: Object.keys(UNOPPOSED),
            description: "How hard it is. Only used when there is no target.",
          },
          new_person: {
            type: "boolean",
            description: "True when the target or actor has only just appeared in the story.",
          },
        },
        required: ["skill"],
        additionalProperties: false,
      },
      handler: checks.check,
    }),
  ];
  return () => releases.forEach((release) => release?.());
}
