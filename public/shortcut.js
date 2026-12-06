// KeyboardEvent.code keeps the physical binding stable when Option changes the typed character.
function relayShortcut(event) {
  const code = event.code;
  if (!code || code === "Unidentified" || /^(Control|Alt|Shift|Meta)(Left|Right)$/.test(code) || event.isComposing) return "";
  return [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift",
    event.metaKey && "Meta", code].filter(Boolean).join("+");
}

function matchesRelayShortcut(event, binding) {
  if (!binding || !event.isTrusted || relayShortcut(event) !== binding) return false;
  const editing = event.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName);
  return !editing || event.ctrlKey || event.altKey || event.metaKey;
}
