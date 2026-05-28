# DESIGN — Writing Lens MCP UX storyboard

A continuous "screen-capture"-style walkthrough of the Writing Lens MCP App running
inside a Claude-style host. One persistent split-screen window; the story is told by
the chat (left) driving the lens and the viewer (right) reacting to lifecycle events.
A bottom **event bus** names the firing MCP event at each beat — that's the didactic spine.

## Style Prompt

Calm, precise developer-tool demo. A warm-neutral host window floating on cream, like a
clean macOS app capture. Restrained motion: content slides and fades into place, data
recolors in situ rather than cutting. The single brand accent is a Claude-clay terracotta;
the lens data uses the product's real categorical colors (teal / gold / coral / violet).
The whole frame can shift to a warm dark theme on `onhostcontextchanged`.

## Colors

Light (default):
- `#f1ede5` — canvas (warm cream, behind the window)
- `#ffffff` — panel / page card surface
- `#1b2230` — ink (primary text)
- `#6b7682` — muted (secondary text / labels)
- `#dcd9d2` — hairline / divider
- `#c15f3c` — **accent** (Claude clay — host chrome, user bubble, active event pill)

Lens data colors (categorical — real product palette):
- `#7d93a4` blue-gray (short / low) · `#b78524` gold (mid) · `#c2554a` coral · `#a93d35` red (long / high)
- abstractness axis: `#2d8a70` teal (concrete) → `#caa046` gold (mid) → `#5169b4` violet (abstract)

Dark (after onhostcontextchanged):
- `#17140f` window bg · `#211d18` surface · `#ece7df` ink · `#9c958a` muted · `#3a342c` hairline

## Typography

- **Hanken Grotesk** — UI / headings (weights 400 / 700 / 800). Humanist grotesque, reads
  like a real product UI without being Inter.
- **Geist Mono** — event-bus pills, tool-call chips, code-ish labels. The mono voice is the
  "machine / protocol" register against the human grotesque — sans+mono tension, deliberate.

## Motion

- Entrances 0.3–0.6s, eases varied (power3.out, expo.out, back.out for chips, sine for ambient).
- Data changes (re-lens, dark mode) are **in-place color tweens**, never cuts — mirrors the
  real app re-rendering the same runs.
- Cursor glides (power2.inOut); hovered highlight pops with scale + soft glow.
- One continuous take: no scene transitions. Only the final caption fades out.

## What NOT to Do

- No gradient text, no neon, no cyan-on-dark.
- No pure #000/#fff — tint warm.
- Don't cut between states — recolor/animate in place.
- Don't let the event-bus pills all stay lit; exactly one active at a time.
- No Inter / Roboto / Syne.
