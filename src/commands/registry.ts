import type { CommandModule } from "../core/io";
import { command as brief } from "./brief";
import { command as distill } from "./distill";
import { command as fix } from "./fix";
import { command as index } from "./index-cmd";
import { command as lessons } from "./lessons";
import { command as log } from "./log";
import { command as outline } from "./outline";
import { command as run } from "./run";
import { command as search } from "./search";
import { command as sessions } from "./sessions";
import { command as stats } from "./stats";

/** Display order within each group follows this list. */
export const COMMANDS: readonly CommandModule[] = [
  brief,
  fix,
  lessons,
  search,
  sessions,
  stats,
  run,
  log,
  distill,
  outline,
  index,
];
