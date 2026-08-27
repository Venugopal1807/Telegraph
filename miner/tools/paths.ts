import { fileURLToPath } from "node:url";
import { dirname, isAbsolute, join } from "node:path";

/** Repository root, resolved from this file's location (miner/tools). */
export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

export const DEFAULT_YAML_PATH = "miner/miner.yaml";

export function resolveFromRepo(target: string): string {
  return isAbsolute(target) ? target : join(REPO_ROOT, target);
}
