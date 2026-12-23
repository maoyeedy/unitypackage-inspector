/**
 * Path segments for a package pathname, or undefined when the path would
 * escape the extraction root (".." segments). No path is trusted: the
 * archive is input.
 */
export function safeSegments(pathname: string): string[] | undefined {
  const segments = pathname
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.some((segment) => segment === "..")) {
    return undefined;
  }
  return segments;
}
