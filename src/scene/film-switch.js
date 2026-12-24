// The film's new content stays behind a switch in the page's address until it is
// approved: ?film=rock shows one part, ?film=rock,tree two, ?film=all every one.
// Without it nothing here loads, and no shader or picture changes.
export function filmPart(name, search = globalThis.location?.search ?? "") {
  const parts = (new URLSearchParams(search).get("film") ?? "").split(",");
  return parts.includes(name) || parts.includes("all");
}
