# Making your own extensions

An extension is a pack that adds a list to the «Examples» of the side panel. Today it carries **circuits**: the chips you built, ready for someone else to place or open. It is a plain `.json` file with no code in it, so installing one cannot run anything on your machine.

New kinds of parts, or another microcontroller, need code and are not possible from a file yet (see the [TODO](../TODO.md)).

## Make one in five steps

1. **Build and save your circuits.** Each circuit you save lands in «My circuits» and can use the others as chips. Put them in folders: **each folder becomes a list** inside your extension. Circuits outside any folder go in a list named like the extension.
2. **Check them.** Place each one in an empty board and try it, because the chips are shared as they are.
3. **Export.** «File → Export my circuits as an extension…», write a name (for example «Memory pack») and save the file, which is called `memory-pack.micro-lab-extension.json`.
4. **Try it as someone else would.** Open «View → Extensions» (Ctrl+Shift+X), then «Add from a file…» and pick the file. It shows up as «From a file», with its lists in «Examples». Turn it off or remove it from the same window.
5. **Share it.** Send the file. Whoever receives it follows step 4.

Every circuit you have saved goes into the file, so before exporting move out of «My circuits» what you do not want to share, or export from a clean browser profile.

## What happens when it is installed

- Its circuits get a name of their own, `ex-x.<extension id>.<original id>`, so they never mix with yours; the circuits inside them that use each other are rewired to the new names.
- Installing a file with the same id again **replaces** the earlier version, so you can send updates.
- Removing the extension takes its circuits out of the panel. A circuit that was already placed in a board of yours stays there but shows as «deleted chip», so keep a copy first (open it, then «Save as…») if you want it.

## The file

```json
{
  "format": "micro-lab-extension",
  "version": 1,
  "id": "memory-pack",
  "name": "Memory pack",
  "description": "Latches and registers.",
  "groups": [
    {
      "title": "Latches",
      "chips": [
        { "id": "latch", "name": "My latch", "circuit": { "parts": [], "wires": [] } }
      ]
    }
  ]
}
```

- `id`: lower case letters, digits and dashes, up to 40.
- `name` and `description`: shown as they are (they are not translated).
- `groups[].title`: the title of a list. `groups[].chips[]`: a chip is the same thing the library exports, with its own `id` inside the file, a `name`, a `circuit` and, if it needs a fixed pin order, `ports`.
- A circuit can use another chip of the same file as `"chip:<its id>"` and any built-in part or example.

You can write one by hand, but exporting is easier: it is the same format.

## Keeping them somewhere

Installed extensions live in the browser, like the rest of what you save (key `micro-lab.user-extensions`). Another browser or another machine needs the file again.
