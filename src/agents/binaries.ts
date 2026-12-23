import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

// Tools are looked up in these fixed folders only, never through PATH, which a job could change.
export const FIXED_DIRS = ["/usr/bin", "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local", "bin")];

export interface FindOptions {
  dirs?: string[];
  // An absolute path chosen by the person, such as TIRION_BIN.
  override?: string;
}

const runnable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

export function findBinary(name: string, options: FindOptions = {}): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) throw new Error(`"${name}" is not a plain tool name`);
  if (options.override !== undefined && options.override !== "") {
    if (!isAbsolute(options.override)) throw new Error(`The path given for ${name} must be absolute`);
    if (!runnable(options.override)) throw new Error(`The path given for ${name} cannot be run`);
    return options.override;
  }
  const found = (options.dirs ?? FIXED_DIRS).map((dir) => join(dir, name)).find(runnable);
  if (found === undefined) throw new Error(`Cannot find ${name} in ${(options.dirs ?? FIXED_DIRS).join(", ")}`);
  return found;
}
