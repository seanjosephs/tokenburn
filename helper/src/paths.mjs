// Where the helper's own files live, decided from where its source is running.
// Pure: index.mjs passes its directory, tests pass whatever they like.
import { homedir } from "node:os";
import { join } from "node:path";

export function helperPaths(here, env = process.env, home = homedir()) {
  const inBundle = here.includes(".app/Contents/");
  const support = join(home, "Library", "Application Support", "Tokenburn");
  const beside = join(here, "..");
  return {
    inBundle,
    stateDir: env.TOKENBURN_HELPER_STATE || (inBundle ? support : beside),
    configPath: env.TOKENBURN_HELPER_CONFIG || join(inBundle ? support : beside, "local-config.json"),
  };
}
