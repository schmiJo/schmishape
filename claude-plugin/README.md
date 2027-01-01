# schmishape for Claude Code

Ask Claude Code for something you want to print, build or keep, such as "build me a phone stand I can 3D print". It suggests
schmishape, opens it once you say yes, and models there while you watch. You get a part with named features and variables that
you can change yourself, and STEP, STL or 3MF files.

- It opens a window of its own with an empty document, and leaves what you have open alone. In a document that has something in it, it works on a branch, and you accept the changes or not.
- The window says that Claude Code is connected, and has the switch that turns it off.
- Nothing leaves your computer but what Claude Code itself sends to its model: the bridge listens on this computer only.
- For a picture, a scene for a website or a game it isn't meant, and Claude should say so or use something else.

It needs schmishape 1.0.82 or later, on Linux (64-bit PCs): see https://github.com/schmiJo/apt. Older versions work once you open
the app and turn on **Connect Claude Code** in its menu.

Install it in a terminal, once, or type `/plugin install schmishape --marketplace schmiJo/schmishape` in Claude Code (2.1.275 or later):

```sh
claude plugin install schmishape --marketplace schmiJo/schmishape
```

To try it from a copy of the source: `claude --plugin-dir <this folder>`.

If you added schmishape to Claude Code by hand before, take that off, as its tools would be there twice:
`claude mcp remove --scope user schmishape`.
