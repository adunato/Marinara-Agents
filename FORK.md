# adunato/Marinara-Agents fork

This is a maintained fork of [Pasta-Devs/Marinara-Agents](https://github.com/Pasta-Devs/Marinara-Agents). Its change requests are tracked in the parent `Marinara-Engine-Project` workspace (`change_requests/tracker.md`).

## Branches

- `upstream-main` mirrors Pasta-Devs `main`. It never carries fork commits.
- `main` is `upstream-main` plus the fork's change requests. Marinara installs from it.
- `change/CRXXX-*` branches hold one change request each.

## Installing from the fork

The fork publishes its own catalogue in `fork-catalog/`. It is a copy of the generated `catalog/` with every Marinara-Agents link pointed at this fork, so Marinara downloads the fork's builds. `catalog/` stays exactly as the upstream builders write it.

Point Marinara Engine at it by setting this in the Engine's `.env` and restarting:

```
MARINARA_AGENT_CATALOG_URL=https://raw.githubusercontent.com/adunato/Marinara-Agents/main/fork-catalog/v2/catalog.json
```

Use the `v3` path for a Marinara Engine 3.x. Unset the variable to go back to the official catalogue.

## After a package build or an upstream sync

1. Rebuild the changed packages with the usual builders (see `CONTRIBUTING.md`).
2. Run `node scripts/build-fork-catalog.mjs`.
3. Commit `catalog/` and `fork-catalog/` together.

If `fork-catalog/` is not regenerated, Marinara keeps offering the previous builds.

## Fork changes

| CR | Change |
| --- | --- |
| CR082 | Adds Traits and Ties, an Experience for Game Mode with invented attributes, several relationship values per person and calculated skill checks. Needs the fork Engine (Capability API 1.838). |
| CR079 | Otome Hearth 0.49.6 paints character looks in a softly lit room and uses Marinara's AI background remover for their cut-outs; flat mattes remain for stickers, kittens and figurines. |
| CR077 | A choice placed one past the last line of a scene is read as the last line (shared forge-kit; Otome Hearth 0.49.4, Gacha Forge 1.27.8). Adds this fork catalogue. |
