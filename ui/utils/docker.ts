// restarting（再起動ループ中）も異常の兆候としてアクティブ扱いにする

const ACTIVE_DOCKER_STATES = ["running", "restarting"] as const;

export function isDockerContainerActive(state?: string | null): boolean {
  return !!state && (ACTIVE_DOCKER_STATES as readonly string[]).includes(state);
}

export function dockerStatusLevel(state: string, status: string): "error" | "warning" | "normal" {
  if (state === "dead" || status.includes("(unhealthy)")) return "error";
  if (state === "restarting") return "warning";
  const exitCode = state === "exited" ? status.match(/^Exited \((\d+)\)/)?.[1] : undefined;
  return exitCode && exitCode !== "0" ? "warning" : "normal";
}

// ホストに公開されたポートだけを返す。IPv4/IPv6 で重複する行は1つにまとめる。
export function formatDockerPublishedPorts(ports: string): string {
  const published = new Set<string>();
  for (const entry of ports.split(",")) {
    const match = entry.trim().match(/:([\d-]+)->([\d-]+)\/(\w+)$/);
    if (!match) continue;
    const [, hostPort, containerPort, protocol] = match;
    published.add(`${hostPort}→${containerPort}${protocol === "tcp" ? "" : `/${protocol}`}`);
  }
  return [...published].join(", ");
}

export function sortDockerContainers<T extends Record<string, any>>(containers: T[]): T[] {
  const rank = (c: T) => (isDockerContainerActive(c.state) || c.state === "paused" ? 0 : 1);
  return [...containers].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
