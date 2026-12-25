/**
 * Path segments for a package pathname, or undefined when the path would
 * escape the extraction root (".." segments). No path is trusted: the
 * archive is input.
 */
export function safeSegments(pathname: string): string[] | undefined {
  // Leading spaces belong to a name; trailing ones do not survive on Windows.
  const segments = pathname
    .split("/")
    .map((segment) => segment.trimEnd())
    .filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.some((segment) => segment.trim() === "..")) {
    return undefined;
  }
  return segments;
}

/**
 * Key under which two paths name one file: letter case is ignored, as NTFS
 * does. Capital sigma folds first, because toLowerCase turns it into the final
 * form at the end of a word, which NTFS keeps apart.
 */
export function pathKey(pathname: string): string {
  return pathname.replaceAll("\u03a3", "\u03c3").toLowerCase();
}

/** Names Windows reserves for devices, with or without an extension. */
const DEVICE_NAME =
  /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i;

/**
 * True when Windows stores a file under exactly this name. Other names fail
 * to open, or open something else: "a:b" is a stream of "a", "a." is "a",
 * and "NUL" is a device.
 */
export function isWindowsSafeName(name: string): boolean {
  return (
    !/[<>:"|?*]/.test(name) &&
    !Array.from(name).some((char) => char < " ") &&
    !/[. ]$/.test(name) &&
    !DEVICE_NAME.test(name)
  );
}

/** True when the name has the form of an 8.3 alias, like "PROJEC~1". On
 * Windows such a name can open a file that has a different, longer name. */
export function looksLikeShortName(name: string): boolean {
  return /^(?=[^.]{1,8}(?:\.|$))[^.]*~\d+(?:\.[^.]{1,3})?$/.test(name);
}

/** The name Windows opens for this one: no stream suffix, no trailing dots. */
export function windowsTargetName(name: string): string {
  return name
    .replace(/:.*$/, "")
    .replace(/[. ]+$/, "")
    .toLowerCase();
}
